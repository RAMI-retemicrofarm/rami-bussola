// Il conto delle mail del giorno (T9; lo userà T5 per gli invii a lotti): ogni mail che parte dal motore aggiunge i
// suoi destinatari a una proprietà dello script, col giorno. «Salute» dice quante ne sono partite (cycle.ts), e
// «Manda il link» non parte se a Google ne restano poche (office.ts). Nella proprietà non c'è nessun indirizzo.
import type { CalendarDate } from '@bussola/condiviso'
import type { ToCalendarDate } from './content.ts'
import { DISPATCH_KIND_WORDS, DOOR_SENDER, type DispatchRow } from './members.ts'
import type { PublishState } from './publish.ts'
import type { Mail } from './receipt.ts'

export const MAIL_COUNT_KEY = 'mail:giorno'

/** Sotto queste mail rimaste a Google per oggi, «Manda il link» non parte: restano per le ricevute. */
export const LINK_MAIL_MIN_QUOTA = 20

/** Quante mail sono partite oggi; zero se la proprietà è di un altro giorno, manca o non si legge. */
export function readMailCount(state: Pick<PublishState, 'get'>, today: CalendarDate): number {
  try {
    const saved = JSON.parse(state.get(MAIL_COUNT_KEY) ?? 'null') as { day?: unknown; sent?: unknown } | null
    return saved?.day === today && typeof saved.sent === 'number' && saved.sent >= 0 ? saved.sent : 0
  } catch {
    return 0
  }
}

/**
 * I destinatari di una mail, separati da virgole: quelli in copia contano come gli altri, perché Google li toglie
 * tutti dalla scorta del giorno (da T10, la segreteria in copia alle candidature).
 */
export const mailRecipients = (mail: Pick<Mail, 'to' | 'cc'>): number =>
  [mail.to, mail.cc ?? ''].flatMap((list) => list.split(',')).filter((address) => address.trim()).length

/** Dopo una mail partita: i suoi destinatari, anche in copia, si aggiungono al conto di oggi. */
export function countMail(state: PublishState, today: CalendarDate, mail: Pick<Mail, 'to' | 'cc'>): void {
  state.set(MAIL_COUNT_KEY, JSON.stringify({ day: today, sent: readMailCount(state, today) + mailRecipients(mail) }))
}

/** La porta dei soci non manda più di 200 link al giorno in tutto: il resto delle mail di Google è del motore. */
export const DOOR_DAILY_MAILS = 200
/** A metà del tetto «Salute» comincia a guardare: tante richieste in un giorno vogliono dire qualcosa. */
export const DOOR_DAILY_WATCH = 100

/** Le righe di link scritte dalla porta (`da` sito). */
export const isDoorLink = (row: DispatchRow): boolean =>
  row.kind === DISPATCH_KIND_WORDS.link && row.sender === DOOR_SENDER && row.sentAt !== null

/**
 * Le mail di link mandate oggi dalla porta, da «Invii»: la porta e il motore sono due progetti, e le loro proprietà non
 * si vedono, quindi il conto sta nel Foglio. Una mail a più soci con la stessa mail scrive una riga per socio, tutte
 * con la stessa ora: si contano gli istanti distinti.
 */
export function doorMailCount(
  rows: readonly DispatchRow[],
  today: CalendarDate,
  toCalendarDate: ToCalendarDate,
): number {
  const instants = new Set<number>()
  for (const row of rows)
    if (isDoorLink(row) && row.sentAt && toCalendarDate(row.sentAt) === today) instants.add(row.sentAt.getTime())
  return instants.size
}

/**
 * Per quanto il giro del motore riscrive `v1/link.json` dopo una riga della porta in «Invii», anche se per lui non è
 * cambiato niente: un'ora. La porta legge «Link personali» e poi scrive le impronte; se in mezzo il motore ne pubblica
 * di nuove (la segreteria manda un link), la porta scrive sopra quelle vecchie, e il motore, che ricorda solo ciò che
 * ha scritto lui, non se ne accorgerebbe: quel link direbbe «Questo link non funziona più» finché non cambia
 * qualcos'altro. Un link ritirato invece non riapre nemmeno con le impronte vecchie: lo ferma la versione dei link
 * nell'elenco degli ingressi (checkLink, nella vetrina), che la porta non scrive mai. Un'esecuzione di Apps Script dura
 * al più 6 minuti e il giro passa ogni 10: un'ora dà sei giri di margine, e costa al più sei scritture su KV per ogni
 * ora in cui la porta ha lavorato.
 */
export const DOOR_REWRITE_MS = 60 * 60_000

/**
 * Vero se la porta ha scritto una riga in «Invii» a meno di un'ora da adesso, prima o dopo: un orologio un po' avanti
 * non salta la riscrittura, e un'ora scritta male, lontana nel futuro, non la tiene accesa fino a quel giorno.
 */
export function doorWroteLately(rows: readonly DispatchRow[], now: Date): boolean {
  return rows.some(
    (row) => isDoorLink(row) && row.sentAt !== null && Math.abs(now.getTime() - row.sentAt.getTime()) < DOOR_REWRITE_MS,
  )
}
