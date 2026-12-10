// La porta dei soci (ADR 0003): il link personale e il telefono che si ricorda. Il link porta una chiave, e la vetrina
// ne conosce solo l'impronta (`v1/link.json`); il telefono si ricorda con un cookie firmato (HMAC-SHA256, con gli aiuti
// di Hono) che dice numero socio, versione dei link e quando è stato messo. Né l'uno né l'altro bastano da soli: a ogni
// richiesta si riguarda l'elenco degli ingressi (`v1/ingressi.json`), così una quota scaduta, un recesso o un «Ritira i
// link» valgono appena il motore pubblica. Il segreto della firma è SESSION_SECRET, un segreto di Pages: senza, non
// entra nessuno.
import {
  isLinkKey,
  romeDate,
  SESSION_DAYS,
  type CalendarDate,
  type EntryMember,
  type EntrySnapshot,
  type LinksSnapshot,
} from '@bussola/condiviso'
import type { Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import type { CookieOptions } from 'hono/utils/cookie'
import type { BussolaEnv } from './env.ts'
import { sha256Hex } from './identity.ts'
import { LOCAL_HOSTS } from './security.ts'

/** Sugli indirizzi dei soci il nome ha il prefisso `__Host-`: il cookie vale solo per quell'host, solo in HTTPS. */
export const SESSION_COOKIE = 'bussola'

const DAY_MS = 86_400_000
export const SESSION_MAX_AGE = SESSION_DAYS * 86_400

export type Session = {
  memberNumber: string
  /** La versione dei link di quando è entrato: «Ritira i link» la cambia, e il telefono non si ricorda più. */
  linkVersion: number
  /** Quando è stato messo, in millisecondi. */
  issuedAt: number
}

/** Ciò che si firma: numero socio, versione dei link e ora. Nessun nome e nessuna mail. */
export const sessionValue = (session: Session) =>
  JSON.stringify([session.memberNumber, session.linkVersion, session.issuedAt])

/** Il valore di un cookie dalla firma buona; null se non c'è, se la firma non torna o se non ha la forma giusta. */
export function parseSession(value: unknown): Session | null {
  if (typeof value !== 'string') return null
  let fields: unknown
  try {
    fields = JSON.parse(value)
  } catch {
    return null
  }
  if (!Array.isArray(fields) || fields.length !== 3) return null
  const [memberNumber, linkVersion, issuedAt] = fields as unknown[]
  if (typeof memberNumber !== 'string' || !memberNumber) return null
  if (typeof linkVersion !== 'number' || !Number.isSafeInteger(linkVersion) || linkVersion < 0) return null
  if (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt)) return null
  return { memberNumber, linkVersion, issuedAt }
}

/** Il socio nell'elenco degli ingressi, se oggi entra ancora; null se non c'è, o se il suo ultimo giorno è passato. */
export function entryMember(
  entry: EntrySnapshot | null,
  memberNumber: string,
  today: CalendarDate,
): EntryMember | null {
  const member = entry?.members.find((candidate) => candidate.memberNumber === memberNumber)
  return member && member.until >= today ? member : null
}

/**
 * Il socio di una sessione che vale: non ha più di 12 mesi, il socio entra ancora oggi (a Roma) e i suoi link non si
 * sono ritirati dopo che è entrato, cioè la versione del cookie non è più bassa di quella dell'elenco. Può essere più
 * alta: la pulizia toglie la riga di un ritiro dopo 12 mesi (T8), e la versione torna quella di prima; chi era
 * rientrato dopo quel ritiro resta riconosciuto. Altrimenti null: è come non averla.
 */
export function sessionMember(session: Session | null, entry: EntrySnapshot | null, now: Date): EntryMember | null {
  if (!session || now.getTime() - session.issuedAt > SESSION_DAYS * DAY_MS) return null
  const member = entryMember(entry, session.memberNumber, romeDate(now))
  return member && member.linkVersion <= session.linkVersion ? member : null
}

export type LinkOutcome =
  | { kind: 'enter'; member: EntryMember }
  /** Il link è giusto, ma il socio oggi non entra: «La tua quota non risulta». */
  | { kind: 'dues'; memberNumber: string }
  /** Ogni altro caso, senza distinguere: «Questo link non funziona più». */
  | { kind: 'gone' }

/**
 * Cosa apre una chiave: si cerca la sua impronta fra quelle dei link, non scaduta, e poi il socio nell'elenco degli
 * ingressi. Sbagliata, sconosciuta, scaduta, ritirata o tolta perché era la quarta: per la vetrina è lo stesso caso,
 * l'impronta non c'è. Lo stesso se l'impronta c'è ma con una versione dei link diversa da quella dell'elenco degli
 * ingressi: le due istantanee stanno in due chiavi di KV, e per un minuto un punto di Cloudflare può avere ancora le
 * impronte di prima di «Ritira i link» con l'elenco già nuovo. Senza il confronto quel link darebbe un ingresso con
 * la versione nuova, buono per 12 mesi.
 */
export async function checkLink(
  key: unknown,
  links: LinksSnapshot,
  entry: EntrySnapshot,
  today: CalendarDate,
): Promise<LinkOutcome> {
  if (!isLinkKey(key)) return { kind: 'gone' }
  const fingerprint = await sha256Hex(key)
  const link = links.links.find((candidate) => candidate.fingerprint === fingerprint && candidate.expiresOn >= today)
  if (!link) return { kind: 'gone' }
  const member = entryMember(entry, link.memberNumber, today)
  if (!member) return { kind: 'dues', memberNumber: link.memberNumber }
  return member.linkVersion === link.linkVersion ? { kind: 'enter', member } : { kind: 'gone' }
}

/**
 * Gli attributi del cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, col prefisso `__Host-`. In locale no: il WebKit di
 * Playwright rifiuta i cookie `Secure` su `http://localhost`, quindi lì, e solo lì, non ha `Secure` né prefisso.
 */
export function cookieOptions(c: Context<BussolaEnv>): CookieOptions {
  const base = { path: '/', httpOnly: true, sameSite: 'Lax' } as const
  return LOCAL_HOSTS.has(new URL(c.req.url).hostname) ? base : { ...base, secure: true, prefix: 'host' }
}

/** Il segreto della firma; null se manca, e allora non entra nessuno. */
export const sessionSecret = (c: Context<BussolaEnv>) => c.env.SESSION_SECRET?.trim() || null

/** La sessione del cookie, se la firma torna e il valore ha la forma giusta. Se vale ancora lo dice `sessionMember`. */
export async function readSession(c: Context<BussolaEnv>, secret: string): Promise<Session | null> {
  return parseSession(await getSignedCookie(c, secret, SESSION_COOKIE, cookieOptions(c).prefix))
}

/** Il telefono si ricorda: il cookie firmato, per 12 mesi. */
export async function startSession(c: Context<BussolaEnv>, secret: string, member: EntryMember, now: Date) {
  const session = { memberNumber: member.memberNumber, linkVersion: member.linkVersion, issuedAt: now.getTime() }
  await setSignedCookie(c, SESSION_COOKIE, sessionValue(session), secret, {
    ...cookieOptions(c),
    maxAge: SESSION_MAX_AGE,
  })
}

/** «Esci»: il cookie si toglie con gli stessi attributi con cui è stato messo. */
export function endSession(c: Context<BussolaEnv>) {
  deleteCookie(c, SESSION_COOKIE, cookieOptions(c))
}
