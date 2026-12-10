// Le mail tornate indietro (T11a). Una volta all'ora, dal giro dei 10 minuti, il motore cerca in Gmail i rimbalzi
// degli ultimi 7 giorni (scelta del titolare del 23/11: la segreteria non lavora tutti i giorni) e ne legge i
// messaggi, non le conversazioni: una conversazione ne può tenere più d'uno (sviluppo.md, prova 12). Il socio si
// riconosce dall'indirizzo in «Soci» una volta sola, la prima che la si legge: «Invii» tiene solo il numero. Nelle
// proprietà dello script resta un riassunto: per ogni mail tornata il numero che Gmail dà al messaggio, per non
// contarla due volte, il giorno, il codice di stato, i numeri dei soci e un'impronta corta del loro indirizzo, che in
// «Oggi» dice se la mail del socio è cambiata dopo. Né gli indirizzi né il testo delle mail. Gmail entra come
// parametro (google.ts), con i soli metodi che servono, così tutto si prova in Node.
import { daysBetween, normalizeEmail, type CalendarDate } from '@bussola/condiviso'
import { utf8Length } from './access-log.ts'
import { readTable, type ToCalendarDate, type Workbook } from './content.ts'
import { readMembers, SOCI_SHEETS } from './members.ts'
import type { OfficeBounces } from './office-api.ts'
import type { PublishState } from './publish.ts'

export const BOUNCE_STATE_KEY = 'segreteria:rimbalzi'
/** «Oggi» mostra oggi e i 6 giorni prima. */
export const BOUNCE_DAYS = 7
/** Fra un tentativo e l'altro. */
export const BOUNCE_EVERY_MS = 60 * 60_000
/** Oltre questo tempo dall'inizio del giro la ricerca aspetta il giro dopo: il resto va al lotto degli invii. */
export const BOUNCE_LATE_MS = 2 * 60_000
/** Senza tentativi da così tanto, «Oggi» dice che il controllo è fermo. */
export const BOUNCE_STALE_MS = 3 * 60 * 60_000
/** Le conversazioni di una ricerca: se Gmail le dà tutte, l'elenco può non essere intero. */
export const BOUNCE_THREADS = 100
/** I messaggi che una ricerca guarda, e le mail tornate che il riassunto tiene. */
const BOUNCE_MESSAGES = 300
const BOUNCE_KEPT = 100
const BOUNCE_BYTES = 8000
/** Del testo di un rimbalzo si legge l'inizio: le righe che servono stanno lì. */
const BOUNCE_TEXT = 20_000
/** L'intestazione dei rimbalzi di Gmail con l'indirizzo che non ha funzionato. */
export const FAILED_HEADER = 'X-Failed-Recipients'

/** Un messaggio di Gmail coi soli metodi che servono: numero, data e mittente sempre, intestazione e testo dei rimbalzi. */
export type BounceMessage = {
  getId(): string
  getDate(): Date
  getFrom(): string
  getHeader(name: string): string
  getPlainBody(): string
}

/** Gmail per i rimbalzi: i messaggi delle conversazioni trovate, una lista per conversazione, in ordine di data. */
export type BounceMail = { search(query: string, maxThreads: number): BounceMessage[][] }

export type Bounce = {
  /** Il numero del messaggio in Gmail: un messaggio già contato non si rilegge, e il socio resta quello di allora. */
  id: string
  /** Il giorno del rimbalzo, a Roma. */
  day: CalendarDate
  /** «5.1.1»; vuoto se il rimbalzo non lo dice. */
  status: string
  /** I numeri dei soci con quell'indirizzo quando è tornata; vuoto se non era di nessun socio. */
  members: string[]
  /** I primi 16 caratteri dello SHA-256 dell'indirizzo, solo se era di un socio; altrimenti vuoto. */
  print: string
  /** Il rimbalzo non dice a quale indirizzo era: non si sa se era di un socio. Solo se è così. */
  noAddress?: true
}

export type BounceReport = {
  /** L'ultimo controllo riuscito, in ISO; vuoto se nessuno è riuscito. */
  checkedAt: string
  /** L'ultimo tentativo, in ISO. */
  triedAt: string
  /** L'ultimo tentativo non è riuscito: le mail tornate sono quelle dell'ultimo controllo riuscito. */
  failed: boolean
  capped: boolean
  /** Dalla più recente. */
  bounces: Bounce[]
}

export type BounceCheckDeps = {
  mail: BounceMail
  /** Il Foglio soci, aperto solo quando la ricerca parte. */
  soci: () => Workbook
  state: PublishState
  now: Date
  toCalendarDate: ToCalendarDate
  sha256Hex: (text: string) => string
  /** Quando è partito il giro dei 10 minuti. Senza, non si guarda. */
  cycleStartedAt?: Date
  /** Dall'editor (`checkBounces`): cerca anche entro l'ora e a giro lungo, e rilegge tutti e 7 i giorni. */
  force?: boolean
}

/** Da dove è venuto l'indirizzo delle mail tornate di un controllo: per la prova dal vero, non si salva. */
export type BounceSources = Record<BounceSource | 'none', number>

export type BounceCheckOutcome =
  | { kind: 'late' }
  | { kind: 'notDue' }
  | { kind: 'done'; report: BounceReport; sources: BounceSources }
  | { kind: 'failed'; error: string }

/** I rimbalzi di Gmail, e quelli dei server degli altri. Non serve altro: si riconoscono dopo, uno per uno. */
export const bounceQuery = (days: number) => `from:(mailer-daemon OR postmaster) newer_than:${days}d`

export const isBounceSender = (from: string) => /\b(mailer-daemon|postmaster)@/i.test(from)

const DAY_MS = 86_400_000
const shiftDay = (day: CalendarDate, days: number): CalendarDate =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10)

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi
const addressesIn = (text: string) => [...new Set([...text.matchAll(EMAIL)].map((match) => normalizeEmail(match[0])))]

/** L'intestazione X-Failed-Recipients, la riga «Final-Recipient», l'unico indirizzo di un socio nel testo. */
export type BounceSource = 'header' | 'finalRecipient' | 'text'

export type RecognizedBounce = { address: string; status: string; members: string[]; source: BounceSource | '' }

/**
 * Una mail tornata indietro, o null se il messaggio non lo è (un avviso di ritardo, un altro avviso). La parte a
 * macchina del rimbalzo («Action: failed», «Status: 5.1.1») vale in ogni lingua; senza, conta il codice della
 * risposta del server. L'indirizzo: dall'intestazione, poi da «Final-Recipient», poi l'unico indirizzo di un socio
 * nel testo. Con due o più non si sceglie: la mail tornata resta senza socio, piuttosto che col socio sbagliato.
 */
export function recognizeBounce(
  message: { failedRecipients: string; text: string },
  members: ReadonlyMap<string, readonly string[]>,
): RecognizedBounce[] | null {
  const { text } = message
  const header = message.failedRecipients.trim()
  const action = /^\s*Action:\s*([a-z]+)/im.exec(text)?.[1]?.toLowerCase() ?? ''
  const status =
    /^\s*Status:\s*([245]\.\d{1,3}\.\d{1,3})\b/im.exec(text)?.[1] ??
    /\b[245]\d\d[ -]([245]\.\d{1,3}\.\d{1,3})\b/.exec(text)?.[1] ??
    ''
  const failed = action ? action === 'failed' : !status.startsWith('4') && (header !== '' || status.startsWith('5'))
  if (!failed) return null
  let source: BounceSource = 'header'
  let addresses = addressesIn(header)
  if (!addresses.length) {
    source = 'finalRecipient'
    addresses = addressesIn(
      [...text.matchAll(/^\s*Final-Recipient:\s*rfc822;\s*(\S+)/gim)].map((match) => match[1] ?? '').join(' '),
    )
  }
  if (!addresses.length) {
    source = 'text'
    const known = addressesIn(text).filter((address) => members.has(address))
    if (known.length === 1) addresses = known
  }
  if (!addresses.length) return [{ address: '', status, members: [], source: '' }]
  return addresses.map((address) => ({ address, status, members: [...(members.get(address) ?? [])], source }))
}

const isText = (value: unknown): value is string => typeof value === 'string'
const instant = (value: unknown) => (isText(value) && Number.isFinite(Date.parse(value)) ? value : '')
const isBounce = (value: unknown): value is Bounce => {
  if (!value || typeof value !== 'object') return false
  const { id, day, status, members, print, noAddress } = value as Record<string, unknown>
  return (
    isText(id) &&
    isText(day) &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    isText(status) &&
    Array.isArray(members) &&
    members.every(isText) &&
    isText(print) &&
    (noAddress === undefined || noAddress === true)
  )
}
// Solo i campi del riassunto, senza quello che una versione rovinata ci avesse messo in più.
const cleanBounce = ({ id, day, status, members, print, noAddress }: Bounce): Bounce => ({
  id,
  day,
  status,
  members,
  print,
  ...(noAddress ? { noAddress } : {}),
})

/**
 * L'ultimo riassunto salvato; null se il controllo non è mai girato, o se non si legge. Delle voci tiene solo quelle di
 * forma giusta, e un'ora che non è un'ora diventa vuota: un riassunto rovinato non ferma né «Oggi» né il controllo, che
 * lo riscrive giusto al giro dopo.
 */
export function readBounceReport(state: Pick<PublishState, 'get'>): BounceReport | null {
  const saved = state.get(BOUNCE_STATE_KEY)
  if (!saved) return null
  try {
    const report: unknown = JSON.parse(saved)
    if (!report || typeof report !== 'object') return null
    const { checkedAt, triedAt, failed, capped, bounces } = report as Record<string, unknown>
    if (!Array.isArray(bounces)) return null
    return {
      checkedAt: instant(checkedAt),
      triedAt: instant(triedAt),
      failed: failed === true,
      capped: capped === true,
      bounces: bounces.filter(isBounce).map(cleanBounce),
    }
  } catch {
    return null
  }
}

/**
 * Un valore delle proprietà dello script sta sotto i 9 KB: se il riassunto passa gli 8.000 byte, via le mail tornate più
 * vecchie, e l'elenco dice che può non essere intero.
 */
export function fitBounceReport(report: BounceReport): BounceReport {
  let fitted = report
  while (fitted.bounces.length > 0 && utf8Length(JSON.stringify(fitted)) > BOUNCE_BYTES)
    fitted = { ...fitted, capped: true, bounces: fitted.bounces.slice(0, -1) }
  return fitted
}

/**
 * Il controllo, al più una volta all'ora. Cerca dal giorno dell'ultimo controllo riuscito (o da 7 giorni fa), così un
 * rimbalzo arrivato fra l'ultimo controllo e mezzanotte non si perde, e di quei giorni aggiunge solo i messaggi che non
 * ha già contato: quelli contati non si rileggono, e restano col socio di allora anche se dopo il suo indirizzo cambia
 * in «Soci». Dall'editor (`force`) rilegge tutti e 7 i giorni, anche i messaggi già contati, per sapere da dove viene
 * l'indirizzo, senza contarli due volte. Se Gmail o «Soci» non rispondono lo segna, e restano le mail tornate di prima.
 */
export function runBounceCheck(deps: BounceCheckDeps): BounceCheckOutcome {
  const now = deps.now.getTime()
  if (!deps.force && deps.cycleStartedAt && now - deps.cycleStartedAt.getTime() > BOUNCE_LATE_MS)
    return { kind: 'late' }
  const before = readBounceReport(deps.state)
  if (!deps.force && before) {
    const since = now - Date.parse(before.triedAt)
    if (since >= 0 && since < BOUNCE_EVERY_MS) return { kind: 'notDue' }
  }
  const today = deps.toCalendarDate(deps.now)
  const first = shiftDay(today, 1 - BOUNCE_DAYS)
  const kept = (before?.bounces ?? []).filter((bounce) => bounce.day >= first)
  const lastDay = before?.checkedAt ? deps.toCalendarDate(new Date(before.checkedAt)) : ''
  let from = lastDay > first && !deps.force ? lastDay : first
  if (from > today) from = today
  const save = (report: BounceReport) => {
    const fitted = fitBounceReport(report)
    deps.state.set(BOUNCE_STATE_KEY, JSON.stringify(fitted))
    return fitted
  }
  try {
    // `newer_than` conta all'indietro da adesso: un giorno in più copre ogni ora di `from`; il resto lo toglie la data.
    const threads = deps.mail.search(bounceQuery(daysBetween(from, today) + 2), BOUNCE_THREADS)
    const byEmail = new Map<string, string[]>()
    for (const { number, email } of readMembers(readTable(deps.soci(), SOCI_SHEETS.members), deps.toCalendarDate))
      if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), number])
    let capped = threads.length >= BOUNCE_THREADS
    let seen = 0
    const known = new Set(kept.map((bounce) => bounce.id))
    const fresh: Bounce[] = []
    const sources: BounceSources = { header: 0, finalRecipient: 0, text: 0, none: 0 }
    // Dal più recente di ogni conversazione: ci si ferma al primo messaggio prima di `from`, senza leggerlo.
    reading: for (const thread of threads)
      for (let i = thread.length - 1; i >= 0; i--) {
        const message = thread[i]
        if (!message) continue
        const day = deps.toCalendarDate(message.getDate())
        if (day < from) break
        if (++seen > BOUNCE_MESSAGES) {
          capped = true
          break reading
        }
        const id = message.getId()
        if (!deps.force && known.has(id)) continue
        if (!isBounceSender(message.getFrom())) continue
        const found = recognizeBounce(
          { failedRecipients: message.getHeader(FAILED_HEADER), text: message.getPlainBody().slice(0, BOUNCE_TEXT) },
          byEmail,
        )
        for (const { address, status, members, source } of found ?? []) {
          sources[source || 'none']++
          if (!known.has(id))
            fresh.push({
              id,
              day,
              status,
              members,
              print: members.length ? deps.sha256Hex(address).slice(0, 16) : '',
              ...(address ? {} : { noAddress: true as const }),
            })
        }
      }
    const older = kept.filter((bounce) => bounce.day < from)
    // Dal giorno più recente; nello stesso giorno, le nuove prima.
    const all = [...fresh, ...kept].sort((a, b) => b.day.localeCompare(a.day))
    const report: BounceReport = {
      checkedAt: deps.now.toISOString(),
      triedAt: deps.now.toISOString(),
      failed: false,
      capped: capped || all.length > BOUNCE_KEPT || (Boolean(before?.capped) && older.length > 0),
      bounces: all.slice(0, BOUNCE_KEPT),
    }
    return { kind: 'done', report: save(report), sources }
  } catch (error) {
    save({
      checkedAt: before?.checkedAt ?? '',
      triedAt: deps.now.toISOString(),
      failed: true,
      capped: before?.capped ?? false,
      bounces: kept,
    })
    return { kind: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}

export type BounceViewDeps = {
  now: Date
  toCalendarDate: ToCalendarDate
  /** «dd/MM/yyyy HH:mm» a Roma. */
  formatInstant: (instant: Date) => string
  sha256Hex: (text: string) => string
}

/**
 * Ciò che «Oggi» mostra del riassunto, coi soci di adesso: un socio la cui mail in «Soci» non è più quella tornata
 * indietro (o che non c'è più) è «corretto». Le mail di più di 7 giorni fa non si mostrano, anche a controllo fermo.
 */
export function bounceView(
  report: BounceReport | null,
  members: readonly { number: string; email: string }[],
  deps: BounceViewDeps,
): OfficeBounces | null {
  if (!report) return null
  const first = shiftDay(deps.toCalendarDate(deps.now), 1 - BOUNCE_DAYS)
  const emails = new Map(members.map((member) => [member.number, member.email]))
  const tried = Date.parse(report.triedAt)
  return {
    checkedAt: report.checkedAt ? deps.formatInstant(new Date(report.checkedAt)) : '',
    failedAt: report.failed && tried ? deps.formatInstant(new Date(tried)) : '',
    stale: !(deps.now.getTime() - tried <= BOUNCE_STALE_MS),
    capped: report.capped,
    mails: report.bounces
      .filter((bounce) => bounce.day >= first)
      .map(({ day, status, members: numbers, print, noAddress }) => ({
        day,
        status,
        // Un socio tolto da «Soci», o con la cella della mail vuota, non ha più quell'indirizzo, ma nemmeno un altro.
        members: numbers.map((number) => {
          const email = normalizeEmail(emails.get(number) ?? '')
          return {
            number,
            corrected: !email || deps.sha256Hex(email).slice(0, 16) !== print,
            noEmail: !email,
          }
        }),
        noAddress: noAddress === true,
      })),
  }
}

/** La riga del registro delle esecuzioni: quante, da dove è venuto l'indirizzo, la scorta delle mail. Niente indirizzi. */
export function bounceSummary(outcome: BounceCheckOutcome, quota?: { before: number; after: number }): string {
  if (outcome.kind === 'late') return 'Mail tornate indietro: il giro ha già usato due minuti, si cercano al giro dopo.'
  if (outcome.kind === 'notDue') return 'Mail tornate indietro: cercate meno di un’ora fa, si cercano al prossimo giro.'
  if (outcome.kind === 'failed') return `Le mail tornate indietro non si sono cercate: ${outcome.error}`
  const { bounces, capped } = outcome.report
  const ofMembers = bounces.filter((bounce) => bounce.members.length).length
  const { header, finalRecipient, text, none } = outcome.sources
  return [
    `Mail tornate indietro negli ultimi ${BOUNCE_DAYS} giorni: ${bounces.length}, di cui ${ofMembers} di un socio.`,
    `In questo controllo l’indirizzo è venuto dall’intestazione: ${header}; da «Final-Recipient»: ${finalRecipient}; dal testo: ${text}; senza indirizzo: ${none}.`,
    capped ? 'L’elenco può non essere intero.' : '',
    quota ? `Mail che Google lascia mandare oggi: ${quota.before} prima, ${quota.after} dopo.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}
