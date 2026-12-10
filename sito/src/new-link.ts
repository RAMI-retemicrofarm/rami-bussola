// Il conto di «Mandami un nuovo link» per browser (T9): fino a 3 richieste nei 10 minuti dalla prima, poi si aspetta.
// Non è una difesa: il cookie non è firmato, e chi lo toglie riparte da zero. La difesa vera sta nella porta di
// servizio, che conta per mail. Questo serve a chi ritocca il tasto perché il link non arriva subito: gli si dice che
// è già partito, invece di mandarne altri.
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { BussolaEnv } from './env.ts'
import { cookieOptions } from './session.ts'

/** Con gli attributi del cookie della sessione (session.ts): sugli indirizzi dei soci ha il prefisso `__Host-`. */
export const LINK_COOKIE = 'bussola-link'
export const LINK_LIMIT = 3
export const LINK_WINDOW_MS = 10 * 60_000

export type LinkTally = {
  /** Le richieste passate nella finestra, da 1 a LINK_LIMIT. */
  count: number
  /** L'ora della prima, in millisecondi: la finestra parte da lì. */
  firstAt: number
}

export type TallyOutcome = { allowed: true; tally: LinkTally; maxAge: number } | { allowed: false }

/** Il valore del cookie: «conto.ora», senza niente da codificare. */
export const tallyValue = ({ count, firstAt }: LinkTally) => `${count}.${firstAt}`

/** Il conto di un cookie con la forma giusta; null per tutto il resto, che vale come non averlo. */
function parseTally(value: string | undefined, now: number): LinkTally | null {
  const match = /^([1-9])\.(\d{1,15})$/.exec(value ?? '')
  if (!match) return null
  const count = Number(match[1])
  const firstAt = Number(match[2])
  return count <= LINK_LIMIT && firstAt <= now ? { count, firstAt } : null
}

/**
 * La regola, con l'ora come parametro: dentro la finestra della prima richiesta il conto sale fino al tetto, e oltre
 * no; finita la finestra si riparte da uno. `maxAge` sono i secondi che restano alla finestra.
 */
export function nextTally(cookie: string | undefined, now: number): TallyOutcome {
  const previous = parseTally(cookie, now)
  const open = previous !== null && now - previous.firstAt < LINK_WINDOW_MS
  if (open && previous.count >= LINK_LIMIT) return { allowed: false }
  const tally = open ? { count: previous.count + 1, firstAt: previous.firstAt } : { count: 1, firstAt: now }
  return { allowed: true, tally, maxAge: Math.ceil((tally.firstAt + LINK_WINDOW_MS - now) / 1000) }
}

/** Il conto di questo browser, dopo questa richiesta. */
export const tallyOf = (c: Context<BussolaEnv>, now: number) =>
  nextTally(getCookie(c, LINK_COOKIE, cookieOptions(c).prefix), now)

/** Il conto nuovo nel cookie, fino alla fine della finestra. */
export function saveTally(c: Context<BussolaEnv>, outcome: Extract<TallyOutcome, { allowed: true }>) {
  setCookie(c, LINK_COOKIE, tallyValue(outcome.tally), { ...cookieOptions(c), maxAge: outcome.maxAge })
}
