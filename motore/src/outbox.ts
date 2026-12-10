// «Scrivi ai soci» (T5), il cuore: a chi si scrive per tipo, i testi di ogni mail e del messaggio per WhatsApp, il
// lavoro salvato nelle proprietà dello script e il lotto, che manda al più 100 mail dentro il lucchetto. Il primo lotto
// parte alla conferma (office.ts), gli altri dal giro dei 10 minuti (google.ts). Ciò che è partito non si ricorda nelle
// proprietà ma si legge da «Invii»: un lotto fermato a metà riprende da chi non ha ancora la riga. Le parole stanno in
// outbox-texts.ts; tutto entra come parametro, così si prova in Node.
import {
  duesReason,
  entryUntil,
  memberStatus,
  validYearFor,
  type CalendarDate,
  type DuesPayment,
  type DuesSettings,
  type SiteDues,
} from '@bussola/condiviso'
import { markDeadlineDone } from './agenda.ts'
import { readTable, rowValues, type Table, type ToCalendarDate, type Workbook } from './content.ts'
import { PRIVACY_URL } from './form.ts'
import type { KvStore } from './kv.ts'
import { escapeHtml, mailButton, mailHtml, memberLink } from './link-messages.ts'
import { newLinkCells, newLinkKey, publishEntrance, publishLinks, readLinks, type LinkRow } from './member-links.ts'
import {
  DISPATCH_CHANNEL_WORDS,
  DISPATCH_KIND_WORDS,
  memberCell,
  OFFICE_ADDRESS,
  readDispatch,
  readMembers,
  readOfficeSettings,
  readPayments,
  siteDues,
  SOCI_SHEETS,
  type DispatchRow,
  type MemberRow,
} from './members.ts'
import type { SendKind } from './office-api.ts'
import { MAIL_TEXTS, WHATSAPP_TEXTS } from './outbox-texts.ts'
import type { PublishState } from './publish.ts'
import type { Mail } from './receipt.ts'

export const SEND_KINDS = ['reminder', 'notice', 'message', 'opening'] as const satisfies readonly SendKind[]
/** Al più 100 mail per lotto. */
export const LOT_SIZE = 100
/** Con 100 mail o meno rimaste a Google per oggi l'invio va in pausa: quelle servono a ricevute e link. */
export const MIN_MAIL_QUOTA = 100
/** Il primo lotto, alla conferma: la pagina aspetta la risposta. */
export const FIRST_LOT_MS = 90_000
/** I lotti del giro dei 10 minuti: un'esecuzione di Apps Script dura al più 6 minuti, e il giro ne usa un poco. */
export const CYCLE_LOT_MS = 4 * 60_000
/** Un invio dello stesso tipo in questi giorni chiede la conferma in più. */
export const RECENT_DAYS = 7
/** Lo statuto, art. 7: l'Assemblea si convoca almeno 15 giorni prima. */
export const NOTICE_DAYS = 15
export const SUBJECT_MAX = 150
export const BODY_MAX = 4000
/** La cella «anno o assemblea» delle righe «link» dell'apertura. */
export const OPENING_REF = 'apertura'
/** Il Foglio può perdere i millisecondi di «mandato il»: una riga di un secondo prima del via conta ancora. */
const ROW_TOLERANCE_MS = 1000

/**
 * Il lavoro di un invio, nelle proprietà dello script: solo numeri soci, niente mail né nomi. Si tiene l'ultimo, anche
 * finito, perché la pagina mostri com'è andata e l'elenco di «Da sentire su WhatsApp».
 */
export type SendJob = {
  /** La chiave dell'anteprima: la stessa conferma ripetuta vale una. */
  key: string
  /** L'impronta dell'anteprima: la stessa chiave con un'impronta diversa non vale come la stessa conferma. */
  check: string
  sendKind: SendKind
  /** La cella «anno o assemblea». */
  ref: string
  subject: string
  body: string
  /** ISO, coi millisecondi. */
  startedAt: string
  /** Chi ha confermato: il «da» delle righe di «Invii». */
  sender: string
  /** I soci con la mail, nell'ordine di Soci. */
  recipients: string[]
  /** Le mail che non sono partite con la scorta ancora buona: non si riprovano. */
  failed: string[]
  /**
   * Chi è uscito dall'elenco dopo la conferma (un recesso, una quota pagata): un lotto lo toglie prima di mandare, e non
   * riceve né mail né link. Non conta fra i non partiti.
   */
  skipped: string[]
  /**
   * Le mail partite la cui riga in «Invii» non si è scritta, con l'ora vera della mail: valgono come mandate, e il lotto
   * dopo riscrive la riga prima di mandare altro.
   */
  unrecorded: { number: string; sentAt: string }[]
  /** Da sentire su WhatsApp, ancora da segnare. */
  whatsApp: string[]
  /** «Ferma l'invio». */
  stopped: boolean
  /** Nessuna mail resta da mandare: il giro non lo riprende più. */
  done: boolean
  pausedBecause: '' | 'mailQuota' | 'publication'
  /** Convocazione: la scadenza da segnare fatta alla fine delle mail; vuoto se non c'è. */
  deadlineId: string
  deadlineDone: boolean
}

export const SEND_JOB_KEY = 'segreteria:invio'
/** Un valore delle proprietà dello script sta sotto i 9 KB: il lavoro si spezza in pezzi da 8.000 byte al più. */
const PART_BYTES = 8000

const utf8Bytes = (char: string) => {
  const code = char.codePointAt(0) ?? 0
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
}

/** Il testo in pezzi di al più PART_BYTES byte in UTF-8, senza spezzare un carattere. */
function splitBytes(text: string): string[] {
  const parts: string[] = []
  let part = ''
  let bytes = 0
  for (const char of text) {
    const size = utf8Bytes(char)
    if (bytes + size > PART_BYTES) {
      parts.push(part)
      part = ''
      bytes = 0
    }
    part += char
    bytes += size
  }
  parts.push(part)
  return parts
}

/** Prima i pezzi, poi quanti sono: chi legge con il numero vecchio è già dentro il lucchetto, e non succede. */
export function saveJob(state: PublishState, job: SendJob): void {
  const parts = splitBytes(JSON.stringify(job))
  parts.forEach((part, i) => state.set(`${SEND_JOB_KEY}:${i}`, part))
  state.set(SEND_JOB_KEY, String(parts.length))
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/** Il lavoro salvato; null se non c'è o non si legge. */
export function readJob(state: Pick<PublishState, 'get'>): SendJob | null {
  try {
    const count = Number(state.get(SEND_JOB_KEY))
    if (!Number.isInteger(count) || count < 1) return null
    let json = ''
    for (let i = 0; i < count; i++) json += state.get(`${SEND_JOB_KEY}:${i}`) ?? ''
    const saved = JSON.parse(json) as SendJob
    // Un lavoro salvato prima di queste due voci le ha vuote.
    const job: SendJob = { ...saved, skipped: saved.skipped ?? [], unrecorded: saved.unrecorded ?? [] }
    const fine =
      SEND_KINDS.includes(job.sendKind) &&
      typeof job.key === 'string' &&
      typeof job.startedAt === 'string' &&
      isStrings(job.recipients) &&
      isStrings(job.failed) &&
      isStrings(job.whatsApp) &&
      isStrings(job.skipped) &&
      Array.isArray(job.unrecorded)
    return fine ? job : null
  } catch {
    return null
  }
}

/** C'è un invio con mail ancora da mandare: il giro dei 10 minuti lo riprende. */
export function hasPendingJob(state: Pick<PublishState, 'get'>): boolean {
  const job = readJob(state)
  return job !== null && !job.stopped && !job.done
}

/** Le parole di «Invii» per il tipo: l'apertura è una riga «link». */
export const dispatchKind = (kind: SendKind): string =>
  kind === 'opening' ? DISPATCH_KIND_WORDS.link : DISPATCH_KIND_WORDS[kind]

/** «17/1/2027»: la data corta, senza zeri davanti, come sul sito. */
const shortDate = (date: CalendarDate) => {
  const [year, month, day] = date.split('-').map(Number)
  return `${day}/${month}/${year}`
}

/**
 * La cella «anno o assemblea»: per il sollecito l'anno della quota da pagare oggi (un rinnovo, quindi senza la regola
 * di ottobre dei nuovi soci), per la convocazione «Assemblea del 17/1/2027», per la comunicazione l'anno di oggi.
 */
export function dispatchRef(kind: SendKind, today: CalendarDate, assemblyDate: string, dues: DuesSettings): string {
  if (kind === 'reminder') return String(validYearFor(today, false, dues))
  if (kind === 'notice') return `Assemblea del ${shortDate(assemblyDate)}`
  if (kind === 'opening') return OPENING_REF
  return today.slice(0, 4)
}

const lower = (value: string) => value.trim().toLowerCase()

/** Una riga di «Invii» dello stesso invio: tipo, «anno o assemblea»; per l'apertura solo le righe «apertura». */
const sameSend = (row: DispatchRow, kind: SendKind, ref?: string) =>
  row.kind === dispatchKind(kind) &&
  (kind === 'opening' ? lower(row.ref) === OPENING_REF : ref === undefined || lower(row.ref) === lower(ref))

/** L'invio dello stesso tipo negli ultimi 7 giorni, su ogni canale: il giorno dell'ultima riga e quante righe. */
export function recentSends(
  rows: readonly DispatchRow[],
  kind: SendKind,
  now: Date,
  toCalendarDate: ToCalendarDate,
): { date: CalendarDate; count: number } | null {
  const since = now.getTime() - RECENT_DAYS * 24 * 60 * 60_000
  const recent = rows.filter((row) => sameSend(row, kind) && row.sentAt && row.sentAt.getTime() >= since)
  const last = Math.max(...recent.map((row) => row.sentAt?.getTime() ?? 0))
  return recent.length ? { date: toCalendarDate(new Date(last)), count: recent.length } : null
}

/** I soci del lavoro che hanno già la riga per mail, dal via (con un secondo di tolleranza). */
export function sentOf(job: SendJob, rows: readonly DispatchRow[]): Set<string> {
  const since = new Date(job.startedAt).getTime() - ROW_TOLERANCE_MS
  return new Set(
    rows
      .filter(
        (row) =>
          sameSend(row, job.sendKind, job.ref) &&
          row.channel === lower(DISPATCH_CHANNEL_WORDS.mail) &&
          row.sentAt !== null &&
          row.sentAt.getTime() >= since,
      )
      .map((row) => row.memberNumber),
  )
}

/** Il socio ha già la riga per WhatsApp di questo invio: il secondo tocco di «Segna come scritto» non ne fa un'altra. */
export function markedOnWhatsApp(job: SendJob, rows: readonly DispatchRow[], memberNumber: string): boolean {
  const since = new Date(job.startedAt).getTime() - ROW_TOLERANCE_MS
  return rows.some(
    (row) =>
      row.memberNumber === memberNumber &&
      sameSend(row, job.sendKind, job.ref) &&
      row.channel === lower(DISPATCH_CHANNEL_WORDS.whatsapp) &&
      row.sentAt !== null &&
      row.sentAt.getTime() >= since,
  )
}

/** Le mail ancora da mandare: i soci del lavoro, meno chi ha la riga, meno i non partiti. */
export function remainingOf(job: SendJob, rows: readonly DispatchRow[]): string[] {
  const sent = sentNumbers(job, rows)
  return job.recipients.filter(
    (number) => !sent.has(number) && !job.failed.includes(number) && !job.skipped.includes(number),
  )
}

/** Chi ha avuto la mail: la riga in «Invii», o la mail partita con la riga ancora da scrivere. */
export function sentNumbers(job: SendJob, rows: readonly DispatchRow[]): Set<string> {
  const sent = sentOf(job, rows)
  for (const { number } of job.unrecorded) sent.add(number)
  return sent
}

/** Per cognome e nome, come in Soci. */
export const bySurname = (a: MemberRow, b: MemberRow): number =>
  a.lastName.localeCompare(b.lastName, 'it') || a.firstName.localeCompare(b.firstName, 'it')

/**
 * A chi si scrive, mai ai receduti. Sollecito: chi è da rinnovare. Convocazione e comunicazione: chi è in regola e chi
 * lo è già per l'anno dopo. Apertura: chi può entrare nella Bussola, come nell'elenco degli ingressi (T9). Con la mail
 * per mail, gli altri su WhatsApp; per cognome e nome.
 */
export function audienceOf(
  kind: SendKind,
  sheets: { members: readonly MemberRow[]; payments: readonly DuesPayment[]; graceUntil: string },
  today: CalendarDate,
): { mail: MemberRow[]; whatsApp: MemberRow[] } {
  const reached = sheets.members
    .filter((member) => {
      const own = sheets.payments.filter((payment) => payment.memberNumber === member.number)
      if (kind === 'opening') return entryUntil(member.leftOn, own, today, sheets.graceUntil) !== null
      const status = memberStatus(member.leftOn, own, today)
      return kind === 'reminder' ? status === 'dueForRenewal' : status === 'inGoodStanding' || status === 'paidAhead'
    })
    .sort(bySurname)
  return { mail: reached.filter((member) => member.email), whatsApp: reached.filter((member) => !member.email) }
}

/** Ciò che il motore aggiunge: come si paga (per il sollecito, con l'IBAN), il link (per l'apertura). */
export type MailExtras = { dues: SiteDues | null; url?: string }

/** «IT60 X054 2811 …»: a gruppi di quattro, come si legge su un estratto conto. */
const groupedIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ')

const payLines = (job: Pick<SendJob, 'sendKind' | 'ref'>, member: MemberRow, dues: SiteDues | null): string[] =>
  job.sendKind === 'reminder' && dues
    ? MAIL_TEXTS.payLines({
        amount: String(dues.amount).replace('.', ','),
        year: job.ref,
        iban: groupedIban(dues.iban),
        reason: duesReason(job.ref, member.number),
      })
    : []

const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

/**
 * La mail a un socio: «Ciao <nome>,», il testo della segreteria, «Come pagare» per il sollecito, il link per
 * l'apertura, la firma e l'informativa. Solo l'apertura ha l'HTML, per il tasto, come le mail dei link.
 */
export function mailFor(
  job: Pick<SendJob, 'sendKind' | 'ref' | 'subject' | 'body'>,
  member: MemberRow,
  extras: MailExtras,
): Mail {
  const pay = payLines(job, member, extras.dues)
  const link = job.sendKind === 'opening' ? (extras.url ?? MAIL_TEXTS.linkPlaceholder) : ''
  const body = [
    MAIL_TEXTS.greeting(member.firstName),
    '',
    job.body.trim(),
    '',
    ...(pay.length ? [...pay, ''] : []),
    ...(link ? [`${MAIL_TEXTS.linkButton}:`, link, ''] : []),
    ...MAIL_TEXTS.signature,
    '',
    MAIL_TEXTS.privacy(PRIVACY_URL),
  ].join('\n')
  const mail: Mail = {
    to: member.email,
    name: 'Segreteria RAMI',
    replyTo: OFFICE_ADDRESS,
    subject: job.subject.trim(),
    body,
  }
  if (!link) return mail
  const htmlBody = mailHtml([
    `<p>${escapeHtml(MAIL_TEXTS.greeting(member.firstName))}</p>`,
    ...paragraphs(job.body).map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`),
    mailButton(link, MAIL_TEXTS.linkButton),
    `<p>${MAIL_TEXTS.signature.map(escapeHtml).join('<br>')}</p>`,
  ])
  return { ...mail, htmlBody }
}

/**
 * Il messaggio da copiare per WhatsApp: la presentazione, il testo del modulo uguale, come pagare per il sollecito, la
 * firma. L'apertura ha il suo messaggio col link.
 */
export function whatsAppText(
  job: Pick<SendJob, 'sendKind' | 'ref' | 'body'>,
  member: MemberRow,
  extras: MailExtras,
): string {
  if (job.sendKind === 'opening') return WHATSAPP_TEXTS.opening(member.firstName, extras.url ?? '')
  const pay = payLines(job, member, extras.dues)
  return [
    WHATSAPP_TEXTS.greeting(member.firstName),
    '',
    job.body.trim(),
    ...(pay.length ? ['', ...pay] : []),
    '',
    WHATSAPP_TEXTS.signature,
  ].join('\n')
}

/**
 * Il segnaposto dei testi di partenza ancora nell'oggetto o nel testo: una convocazione col luogo in bianco, a tutti i
 * soci, non si richiama. Null se non c'è.
 */
export function placeholderProblem(
  subject: string,
  body: string,
): { field: 'subject' | 'body'; message: string } | null {
  const marker = /\[da scrivere/gi
  if (/\[da scrivere/i.test(subject))
    return { field: 'subject', message: "Nell'oggetto c'è ancora [DA SCRIVERE]: scrivilo tu." }
  const count = body.match(marker)?.length ?? 0
  if (!count) return null
  return {
    field: 'body',
    message:
      count === 1
        ? 'Nel testo resta una parte [DA SCRIVERE]: sostituiscila, poi riprova.'
        : `Nel testo restano ${count} parti [DA SCRIVERE]: sostituiscile, poi riprova.`,
  }
}

// --- Il lotto: dentro il lucchetto, lo prende chi chiama (la conferma in office.ts, il giro in google.ts).

/** Ciò che serve a un lotto. `send` manda e conta la mail fra quelle del giorno (office.ts). */
export type LotDeps = {
  workbook: Workbook
  /** Il Foglio contenuti, per segnare fatta la scadenza della convocazione; null se non è collegato. */
  content: (() => Workbook) | null
  state: PublishState
  toCalendarDate: ToCalendarDate
  /** L'ora vera, letta a ogni mail: per «mandato il» e per il tempo del lotto. */
  clock: () => Date
  send: (mail: Mail) => void
  /** Le mail che Google lascia ancora mandare oggi; Infinity se non lo dice. */
  remainingMailQuota: () => number
  kv: KvStore | null
  scope: string
  sha256Hex: (text: string) => string
  randomKey?: () => string
  /** L'interruttore dell'apertura (OPENING_ENABLED): spento a invio iniziato, l'apertura si ferma. */
  openingEnabled: boolean
  /** Il registro delle esecuzioni, per ciò che va guardato; senza, non si scrive. */
  log?: (line: string) => void
}

const quotaRoom = (deps: LotDeps) => deps.remainingMailQuota() - MIN_MAIL_QUOTA

/** Le righe di «Invii» in fondo, una per socio: tipo, «anno o assemblea», canale, ora e chi ha confermato. */
export function dispatchCells(
  job: Pick<SendJob, 'sendKind' | 'ref' | 'sender'>,
  memberNumber: string,
  channel: keyof typeof DISPATCH_CHANNEL_WORDS,
  at: Date,
  sender: string = job.sender,
): Record<string, unknown> {
  return {
    'numero socio': memberCell(memberNumber),
    tipo: dispatchKind(job.sendKind),
    'anno o assemblea': job.ref,
    canale: DISPATCH_CHANNEL_WORDS[channel],
    'mandato il': at,
    da: sender,
  }
}

/**
 * I link dell'apertura per un lotto, uno per socio (ADR 0003): le impronte prima su KV, una scrittura per tutto il
 * lotto, coi link nuovi accanto a quelli del Foglio; solo se la scrittura riesce, le righe in «Link personali» e i link
 * per le mail. Così, se Cloudflare non risponde, non resta nessun link senza la sua mail, e i link di prima non
 * scivolano fuori dai tre attivi a ogni giro che riprova. Null se KV manca o non risponde.
 */
export function openingLinks(
  deps: LotDeps,
  lot: readonly MemberRow[],
  members: readonly MemberRow[],
): Map<string, string> | null {
  const { kv, randomKey } = deps
  if (!kv || !randomKey || !lot.length) return null
  const now = deps.clock()
  const today = deps.toCalendarDate(now)
  const table = readTable(deps.workbook, SOCI_SHEETS.links)
  const fresh = lot.map((member) => {
    const key = newLinkKey(randomKey, deps.sha256Hex)
    const cells = newLinkCells({ key, memberNumber: member.number, now, today, sha256Hex: deps.sha256Hex })
    const row: LinkRow = {
      index: -1,
      fingerprint: String(cells.impronta),
      memberNumber: member.number,
      createdAt: now,
      expiresOn: cells['scade il'] as CalendarDate,
      retired: false,
      retiredAt: null,
    }
    return { member, key, cells, row }
  })
  const outcome = publishLinks(
    { kv, state: deps.state, sha256Hex: deps.sha256Hex, now, scope: deps.scope },
    { members, links: [...readLinks(table, deps.toCalendarDate), ...fresh.map(({ row }) => row)] },
    today,
  )
  if (outcome.violations.length || !outcome.result || outcome.result.status === 'failed') return null
  for (const { cells } of fresh) deps.workbook.appendRow(table.spec.name, rowValues(table, cells))
  return new Map(fresh.map(({ member, key }) => [member.number, memberLink(key)]))
}

/** La riga in «Invii» dopo una mail; se il Foglio non risponde riprova una volta. False se non si è scritta. */
function appendDispatch(deps: LotDeps, dispatch: Table, job: SendJob, number: string, at: Date): boolean {
  for (let attempt = 0; attempt < 2; attempt++)
    try {
      deps.workbook.appendRow(dispatch.spec.name, rowValues(dispatch, dispatchCells(job, number, 'mail', at)))
      return true
    } catch {
      // Una seconda volta, poi il lotto si ferma.
    }
  return false
}

/**
 * Alla fine di un lotto dell'apertura, le impronte riscritte dal Foglio, anche se per il motore sono uguali: se la
 * porta dei soci ha scritto `v1/link.json` fra la nostra scrittura e le righe nuove in «Link personali», con un Foglio
 * letto prima, i link del lotto sarebbero fuori da KV fino al giro dopo, e chi apre la mail leggerebbe «Questo link
 * non funziona più». Una scrittura in più per lotto; se non riesce, ci pensa il giro dopo.
 */
function rewriteOpeningLinks(deps: LotDeps, members: readonly MemberRow[], graceUntil: string): void {
  if (!deps.kv) return
  try {
    const now = deps.clock()
    publishEntrance(
      {
        kv: deps.kv,
        state: deps.state,
        sha256Hex: deps.sha256Hex,
        now,
        scope: deps.scope,
        today: deps.toCalendarDate(now),
      },
      {
        members,
        payments: readPayments(readTable(deps.workbook, SOCI_SHEETS.payments), deps.toCalendarDate),
        graceUntil,
        links: readLinks(readTable(deps.workbook, SOCI_SHEETS.links), deps.toCalendarDate),
      },
      { rewriteLinks: true },
    )
  } catch {
    // Il giro dei 10 minuti rifà la pubblicazione.
  }
}

/**
 * Nessuna mail resta da mandare: per la convocazione, se ne è partita almeno una, la scadenza scelta all'anteprima si
 * segna fatta con la data di oggi. Se il Foglio contenuti non risponde, il giro dopo riprova.
 */
function finish(deps: LotDeps, job: SendJob, anySent: boolean): void {
  job.done = true
  job.pausedBecause = ''
  if (job.sendKind !== 'notice' || !job.deadlineId || job.deadlineDone) return
  if (!anySent || !deps.content) {
    job.deadlineDone = true
    return
  }
  try {
    markDeadlineDone(deps.content(), {
      id: job.deadlineId,
      today: deps.toCalendarDate(deps.clock()),
      toCalendarDate: deps.toCalendarDate,
    })
    job.deadlineDone = true
  } catch {
    // La scadenza la segna il giro dopo, che trova il lavoro ancora da chiudere.
    job.done = false
  }
}

/**
 * Un lotto: al più 100 mail, finché c'è tempo e finché a Google restano più di 100 mail per oggi. Dopo ogni mail la
 * sua riga in «Invii»; una mail che non parte con la scorta ancora buona va fra i non partiti, e non si riprova.
 * Restituisce una riga per il registro delle esecuzioni, senza nomi né indirizzi.
 */
export function runLot(deps: LotDeps, budgetMs: number): string {
  const job = readJob(deps.state)
  if (!job || job.stopped || job.done) return 'Nessun invio in corso.'
  const started = deps.clock().getTime()
  let sent = 0
  try {
    if (job.sendKind === 'opening' && !deps.openingEnabled) {
      job.stopped = true
      const line =
        'L’apertura è spenta (OPENING_ENABLED non è «sì»): l’invio dei link è fermato, come con «Ferma l’invio».'
      deps.log?.(line)
      return line
    }
    const members = readMembers(readTable(deps.workbook, SOCI_SHEETS.members), deps.toCalendarDate)
    const payments = readPayments(readTable(deps.workbook, SOCI_SHEETS.payments), deps.toCalendarDate)
    const settings = readOfficeSettings(readTable(deps.workbook, SOCI_SHEETS.settings), deps.toCalendarDate)
    let dispatch = readTable(deps.workbook, SOCI_SHEETS.dispatch)
    // Prima le righe rimaste da scrivere, con l'ora vera della mail: finché una non si scrive, non parte altro.
    for (let first = job.unrecorded[0]; first; first = job.unrecorded[0]) {
      if (!appendDispatch(deps, dispatch, job, first.number, new Date(first.sentAt))) {
        const line = `«Invii» non risponde: la riga del socio n. ${first.number} non si scrive ancora, e il lotto si ferma senza mandare altro.`
        deps.log?.(line)
        return line
      }
      job.unrecorded.shift()
      dispatch = readTable(deps.workbook, SOCI_SHEETS.dispatch)
    }
    const rows = readDispatch(dispatch)
    // L'elenco si rifà a ogni lotto, come alla conferma: chi è receduto o ha pagato nel frattempo non riceve niente.
    const today = deps.toCalendarDate(new Date(started))
    const audience = audienceOf(job.sendKind, { members, payments, graceUntil: settings.dues.graceUntil }, today)
    const listed = new Set([...audience.mail, ...audience.whatsApp].map((member) => member.number))
    for (const number of remainingOf(job, rows)) if (!listed.has(number)) job.skipped.push(number)
    const remaining = remainingOf(job, rows)
    const anySentBefore = sentNumbers(job, rows).size > 0
    if (!remaining.length) {
      finish(deps, job, anySentBefore)
      return 'Nessuna mail da mandare: l’invio è chiuso.'
    }
    const room = quotaRoom(deps)
    if (room <= 0) {
      job.pausedBecause = 'mailQuota'
      return 'Le mail di oggi sono finite: l’invio riprende domani.'
    }
    const byNumber = new Map(members.map((member) => [member.number, member]))
    const lot = remaining.slice(0, Math.min(LOT_SIZE, room))
    const lotMembers = lot.flatMap((number) => {
      const member = byNumber.get(number)
      return member?.email ? [member] : []
    })
    let urls = new Map<string, string>()
    // Un lotto in cui nessuno ha più la mail non crea link: i soci vanno fra i non partiti, qui sotto.
    if (job.sendKind === 'opening' && lotMembers.length) {
      const created = openingLinks(deps, lotMembers, members)
      if (!created) {
        job.pausedBecause = 'publication'
        return 'Cloudflare non risponde: nessun link e nessuna mail, si riprova al giro dopo.'
      }
      urls = created
    }
    job.pausedBecause = ''
    const dues = siteDues(settings)
    let handled = 0
    for (const number of lot) {
      if (deps.clock().getTime() - started >= budgetMs) break
      if (quotaRoom(deps) <= 0) {
        job.pausedBecause = 'mailQuota'
        break
      }
      handled++
      const member = byNumber.get(number)
      // Un socio tolto, o senza più la mail, dopo la conferma: fra i non partiti, perché la segreteria lo veda.
      if (!member?.email) {
        job.failed.push(number)
        continue
      }
      try {
        deps.send(mailFor(job, member, { dues, url: urls.get(number) }))
      } catch {
        if (quotaRoom(deps) <= 0) {
          handled--
          job.pausedBecause = 'mailQuota'
          break
        }
        job.failed.push(number)
        continue
      }
      sent++
      const at = deps.clock()
      if (!appendDispatch(deps, dispatch, job, number, at)) {
        // La mail è partita: vale come mandata, e la riga la riscrive il lotto dopo, con quest'ora.
        job.unrecorded.push({ number, sentAt: at.toISOString() })
        deps.log?.(
          `«Invii» non risponde: la mail al socio n. ${number} è partita ma la riga non si è scritta. Il lotto si ferma; la riga si riscrive al giro dopo.`,
        )
        break
      }
    }
    if (job.sendKind === 'opening' && sent) rewriteOpeningLinks(deps, members, settings.dues.graceUntil)
    // Con una riga ancora da scrivere l'invio non si chiude: il giro dopo la riscrive.
    if (handled === remaining.length && !job.unrecorded.length) finish(deps, job, anySentBefore || sent > 0)
    // Il lotto è finito perché la scorta di oggi è finita: le altre mail aspettano domani.
    else if (!job.pausedBecause && quotaRoom(deps) <= 0) job.pausedBecause = 'mailQuota'
    return `Invio ai soci: ${sent} mail mandate in questo lotto, ${remaining.length - handled} da mandare.`
  } finally {
    saveJob(deps.state, job)
  }
}
