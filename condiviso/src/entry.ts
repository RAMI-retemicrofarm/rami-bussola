// L'entrata dei soci (ADR 0003, T9): ciò che Google pubblica perché la vetrina riconosca un socio senza averne
// l'anagrafica. Due istantanee: l'elenco degli ingressi (`v1/ingressi.json`: per ogni numero socio, fino a quando
// entra e la versione dei suoi link) e le impronte dei link (`v1/link.json`: l'impronta SHA-256 di ogni chiave attiva,
// col numero socio e la scadenza). Nessun nome e nessuna mail. Qui stanno anche le regole scritte una volta sola: fino
// a quando entra un socio, e la forma della chiave. Il motore le scrive, la vetrina le rilegge: ciò che arriva da KV
// non è fidato finché non ha la forma giusta, e una riga rovinata si scarta, così quel socio non entra. Solo ES2020.
import { countsTowardsDues, type DuesPayment } from './dues.ts'
import { isFingerprint } from './fingerprint.ts'
import { isCalendarDate, type CalendarDate } from './projects.ts'

export const ENTRY_KEY = 'v1/ingressi.json'
export const LINKS_KEY = 'v1/link.json'

/** La chiave del link personale: 128 bit casuali, in 32 cifre esadecimali minuscole. */
const LINK_KEY = /^[0-9a-f]{32}$/
export const isLinkKey = (value: unknown): value is string => typeof value === 'string' && LINK_KEY.test(value)

/** Il link da dare al socio. La chiave sta dopo il `#`: non arriva a chi apre il link al posto della persona. */
export const memberLinkUrl = (origin: string, key: string) => `${origin}/entra#t=${key}`

/**
 * Il telefono si ricorda al più 12 mesi, e la vetrina lo ricontrolla sulla data: quanto resta nel Foglio la riga di un
 * link ritirato, che è ciò che tiene fuori un telefono perso (scelta del titolare del 25/11/2026; prima 400 giorni). La
 * pulizia non toglie quella riga finché un cookie di quel giorno può valere: i due numeri li tiene insieme una prova
 * (motore/src/cleanup.test.ts).
 */
export const SESSION_DAYS = 365

export type EntryMember = {
  memberNumber: string
  /** L'ultimo giorno in cui entra (`entryUntil`). */
  until: CalendarDate
  /** Cambia a ogni «Ritira i link»: un telefono che ricorda una versione di prima non entra più. */
  linkVersion: number
}

export type EntrySnapshot = { version: 1; publishedAt: string; members: EntryMember[] }

export type MemberLink = {
  fingerprint: string
  memberNumber: string
  expiresOn: CalendarDate
  /**
   * La versione dei link del socio quando l'impronta è stata pubblicata: la stessa dell'elenco degli ingressi. Le due
   * istantanee stanno in due chiavi di KV, che un punto di Cloudflare può avere di momenti diversi: la vetrina fa
   * entrare solo se le due versioni coincidono, così un'impronta rimasta da prima di «Ritira i link» non apre.
   */
  linkVersion: number
}

export type LinksSnapshot = { version: 1; publishedAt: string; links: MemberLink[] }

const DAY = 86_400_000
const dayBefore = (date: CalendarDate): CalendarDate => new Date(Date.parse(date) - DAY).toISOString().slice(0, 10)

/**
 * L'ultimo giorno in cui un socio entra nella Bussola; null se non entra. Entra chi è in regola, chi lo è già per
 * l'anno dopo e chi è da rinnovare, fino alla fine della grazia (di partenza il 31/3): cioè fino alla fine della grazia
 * dell'anno dopo l'ultima quota che conta. Chi è receduto non entra; con un recesso futuro, fino al giorno prima.
 * `graceUntil` è «MM-GG», dalle Impostazioni della segreteria.
 */
export function entryUntil(
  leftOn: CalendarDate | '',
  payments: readonly DuesPayment[],
  today: CalendarDate,
  graceUntil: string,
): CalendarDate | null {
  if (leftOn && leftOn <= today) return null
  const year = Number(today.slice(0, 4))
  const years = payments
    .filter(countsTowardsDues)
    .map((payment) => payment.validYear)
    .filter((validYear) => validYear >= year - 1)
  if (!years.length) return null
  const until = `${Math.max(...years) + 1}-${graceUntil}`
  if (!isCalendarDate(until) || until < today) return null
  return leftOn && leftOn <= until ? dayBefore(leftOn) : until
}

type Fields = Record<string, unknown>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isInstant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))

/** Le righe con la forma giusta, coi soli campi ammessi; null se non è un elenco. */
function parseRows<T>(value: unknown, parse: (row: Fields) => T | null): T[] | null {
  if (!Array.isArray(value)) return null
  const rows: T[] = []
  for (const item of value) {
    const row = isObject(item) ? parse(item) : null
    if (row) rows.push(row)
  }
  return rows
}

export function parseEntrySnapshot(value: unknown): EntrySnapshot | null {
  if (!isObject(value) || value.version !== 1 || !isInstant(value.publishedAt)) return null
  const members = parseRows<EntryMember>(value.members, ({ memberNumber, until, linkVersion }) =>
    isId(memberNumber) && isCalendarDate(until) && isVersion(linkVersion) ? { memberNumber, until, linkVersion } : null,
  )
  return members && { version: 1, publishedAt: value.publishedAt, members }
}

export function parseLinksSnapshot(value: unknown): LinksSnapshot | null {
  if (!isObject(value) || value.version !== 1 || !isInstant(value.publishedAt)) return null
  const links = parseRows<MemberLink>(value.links, ({ fingerprint, memberNumber, expiresOn, linkVersion }) =>
    isFingerprint(fingerprint) && isId(memberNumber) && isCalendarDate(expiresOn) && isVersion(linkVersion)
      ? { fingerprint, memberNumber, expiresOn, linkVersion }
      : null,
  )
  return links && { version: 1, publishedAt: value.publishedAt, links }
}
