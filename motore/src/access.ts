// La lista di Access: chi entra nella Riservata. La tiene a mano chi cura la Bussola, in Cloudflare Access; il motore
// non tocca Access, la ricava da «Persone della Riservata» e la dice in «Salute», con chi entra e chi esce da ciò che
// la persona ha detto di avere messo in Cloudflare. Chi esce va tolto da Access a mano, e le sue sessioni revocate. Il
// motore non vede Cloudflare: la base del confronto è ciò che la persona dichiara, scrivendo «fatto» nella casella
// «nota» della riga. Finché non lo scrive la nota resta, e una mail sbagliata corretta prima di arrivarci non lascia
// niente da togliere.
import { normalizeEmail, type CalendarDate } from '@bussola/condiviso'
import type { PersonRow } from './content.ts'
import { ACCESS_SEATS, nearLimit, percentOf } from './limits.ts'
import { italianDate } from './receipt.ts'

/** Le mail normalizzate delle persone con almeno un ruolo, senza doppioni, nell'ordine del Foglio. */
export function accessList(people: readonly PersonRow[]): string[] {
  const list: string[] = []
  for (const person of people) {
    if (!person.roles.length) continue
    const email = normalizeEmail(person.email)
    if (list.indexOf(email) < 0) list.push(email)
  }
  return list
}

/** Ciò che si sa dal giro prima, e ciò che una persona ha scritto nella casella «nota» della riga. */
export type AccessSeen = {
  /** La lista che la riga di «Salute» mostrava; null prima del primo giro. */
  shown: readonly string[] | null
  /** La lista che chi cura la Bussola ha detto di avere in Cloudflare; null finché non l'ha detto. */
  aligned: readonly string[] | null
  alignedOn: CalendarDate | null
  /** La casella «nota» com'è adesso nel Foglio. */
  written: string
}

export type AccessHealth = {
  status: 'a posto' | 'da guardare'
  note: string
  /** La lista è cambiata da quella mostrata: «ultimo aggiornamento» dice da quando. */
  changed: boolean
  aligned: readonly string[] | null
  alignedOn: CalendarDate | null
}

/** «fatto», con tutto ciò che una persona ci scrive accanto: «Fatto!», «fatto il 12/12». */
const isDone = (written: string): boolean => /^fatto(?:$|[^\p{L}\p{N}])/iu.test(written.trim())

/** Gli stessi indirizzi, in qualunque ordine. */
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((email) => b.indexOf(email) >= 0)

const people = (count: number) => (count === 1 ? '1 persona' : `${count} persone`)

/** «al posto di»: la casella vale solo se comincia con «fatto», e un «fatto» scritto in coda alla nota non conta. */
const DONE_HINT = 'Poi scrivi «fatto» al posto di tutto questo testo.'

/** Con la lista allineata e i posti quasi finiti: il giallo avvisa, e non chiede niente. */
const NOTHING_TO_DO = 'Niente da fare adesso.'

/** La prima volta: cosa copiare, detto prima dell'elenco, che sta in fondo. */
const copyText = (count: number): string =>
  count === 0
    ? 'nessuna mail, la lista è vuota'
    : count === 1
      ? 'la mail dell’elenco in fondo'
      : `le ${count} mail dell’elenco in fondo`

/** Dall'80% dei posti: quanti ne restano, senza dire «finiti» quando non lo sono. */
function seatsText(count: number): string {
  if (count > ACCESS_SEATS) return `Sono più di ${ACCESS_SEATS}: Access gratis ne tiene ${ACCESS_SEATS}.`
  if (count === ACCESS_SEATS)
    return `I ${ACCESS_SEATS} posti gratuiti di Access sono tutti presi: chi è nuovo non entra.`
  const left = ACCESS_SEATS - count
  return left === 1
    ? 'Resta 1 posto gratuito di Access: finito quello, chi è nuovo non entra.'
    : `Restano ${left} posti gratuiti di Access: finiti quelli, chi è nuovo non entra.`
}

/**
 * La riga di «Salute», scritta come una richiesta a chi cura la Bussola: l'azione prima, poi i numeri, e l'elenco in
 * fondo. La prima volta la lista intera da copiare in Cloudflare Access; poi, dopo il primo «fatto», chi aggiungere e
 * chi togliere rispetto alla lista dichiarata, con la revoca della sessione. «fatto» chiude ciò che la nota mostrava in
 * quel momento: se nel frattempo la lista è cambiata ancora, ciò che è nuovo resta da fare. Da guardare anche dall'80%
 * dei posti gratuiti; allineata e fino a 50, la nota dice che non c'è niente da fare.
 */
export function accessHealth(list: readonly string[], seen: AccessSeen, today: CalendarDate): AccessHealth {
  const done = isDone(seen.written)
  const aligned = done ? (seen.shown ?? list) : seen.aligned
  const alignedOn = done ? today : seen.alignedOn
  const entering = aligned ? list.filter((email) => aligned.indexOf(email) < 0) : [...list]
  const leaving = aligned ? aligned.filter((email) => list.indexOf(email) < 0) : []
  const todo = !aligned || entering.length > 0 || leaving.length > 0
  const full = nearLimit(list.length, ACCESS_SEATS)

  const parts: string[] = []
  if (entering.length) parts.push(`aggiungi ${entering.join(', ')}`)
  if (leaving.length)
    parts.push(`togli ${leaving.join(', ')} e revoca ${leaving.length === 1 ? 'la sua sessione' : 'le loro sessioni'}`)
  const head = !aligned
    ? `Da copiare in Cloudflare Access, nella regola della Bussola: ${copyText(list.length)}.`
    : parts.length
      ? `Da fare in Cloudflare Access: ${parts.join('; ')}.`
      : alignedOn
        ? `Allineata il ${italianDate(alignedOn)}.`
        : 'Allineata.'
  const total = `In tutto ${people(list.length)} su ${ACCESS_SEATS}${full ? ` (${percentOf(list.length, ACCESS_SEATS)}%)` : ''}.`
  const seats = full ? seatsText(list.length) : ''
  const calm = !todo && full && list.length <= ACCESS_SEATS ? NOTHING_TO_DO : ''
  const tail = !aligned && list.length ? `Elenco: ${list.join(', ')}.` : ''
  return {
    status: todo || full ? 'da guardare' : 'a posto',
    note: [head, todo ? DONE_HINT : '', total, seats, calm, tail].filter(Boolean).join(' '),
    changed: seen.shown === null || !sameList(list, seen.shown),
    aligned,
    alignedOn,
  }
}
