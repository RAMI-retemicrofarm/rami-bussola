// La pagina della segreteria, lato motore (ADR 0002, flusso D): chi entra, la vista di Soci, «Oggi» e Pagamenti,
// l'anteprima, la registrazione di un pagamento, l'annullamento, il cambio d'anno, la conferma del tesoriere, i
// contanti ricevuti, l'abbinamento a un socio, l'estratto conto e «Non è una quota», «Fatta» sulle scadenze e il libro
// soci nel Drive. Da T9 anche i link personali dalla scheda del socio: «Manda il link», «Copia il messaggio per
// WhatsApp» e «Ritira i link». Le regole delle quote stanno in `dues` (condiviso). Tutto entra come parametro, così si
// prova in Node; in Apps Script le giunture le fa google.ts. KV c'è per i numeri dei soci della Riservata, dopo ogni
// registrazione, e da T9 per chi entra (l'elenco degli ingressi e le impronte dei link), dopo ogni azione che lo
// cambia: se non risponde, la registrazione resta, «Oggi» lo dice per i numeri e il giro dei 10 minuti riprova.
import {
  countsTowardsDues,
  findPossibleDuplicate,
  firstFreeYear,
  isCalendarDate,
  isFirstQuota,
  memberCounts,
  memberStatus,
  nextPaymentId,
  normalizeEmail,
  renewalsLabel,
  validYearFor,
  daysBetween,
  entryUntil,
  type CalendarDate,
  type PaymentStatus,
} from '@bussola/condiviso'
import { recentAccessChanges } from './access-log.ts'
import { markDeadlineDone, readOfficeDeadlines, type OfficeDeadline } from './agenda.ts'
import { parseBankText } from './bank.ts'
import { bounceView, readBounceReport } from './bounces.ts'
import { cleanupView, readCleanupState } from './cleanup.ts'
import { countToWrite, readCommitments } from './commitments.ts'
import {
  columnOf,
  ContentError,
  readAmount,
  readDeadlines,
  readTable,
  rowValues,
  SHEETS,
  text,
  type SheetSpec,
  type Table,
  type ToCalendarDate,
  type Workbook,
} from './content.ts'
import type { KvStore } from './kv.ts'
import { linkMail, whatsAppLinkText } from './link-messages.ts'
import { countMail, LINK_MAIL_MIN_QUOTA } from './mail-count.ts'
import { createLinks, publishEntrance, readLinks, retireLinks } from './member-links.ts'
import {
  ANSWER_BUTTONS,
  DISPATCH_CHANNEL_WORDS,
  memberCell,
  paymentMethodCell,
  paymentStatusCell,
  readAccess,
  readAnswers,
  readBankLines,
  readChannels,
  readDispatch,
  readMembers,
  readOfficeSettings,
  readPayments,
  siteDues,
  SOCI_SHEETS,
  type DispatchRow,
  type AccessRow,
  type MemberRow,
  type OfficeSettings,
  type PaymentRow,
} from './members.ts'
import {
  buildMembersSnapshot,
  LAST_RECORDING_DAYS,
  publishMembersSnapshot,
  readMembersPublication,
} from './members-snapshot.ts'
import type {
  AssignMemberInput,
  CancelInput,
  CommitmentPerson,
  ChangeResult,
  ChangeYearInput,
  DeadlineDoneInput,
  HealthLine,
  IgnoreBankLineInput,
  ImportBankInput,
  ImportResult,
  InvalidField,
  MailOutcome,
  MemberLinkInput,
  NoAccess,
  OfficeDashboard,
  OfficeMember,
  OfficeMessages,
  OfficeSending,
  OfficeWrite,
  OfficeOpenResult,
  OfficePayment,
  OfficeView,
  PaymentActionInput,
  PaymentInput,
  PaymentWithMember,
  PreviewResult,
  RecordResult,
  SaveRegisterInput,
  SetAsideLine,
  TakenCommitment,
  WhatsAppLinkResult,
  WriteDraft,
  WritePreviewResult,
  WriteRecipient,
  WriteSendInput,
  WriteSendResult,
} from './office-api.ts'
import { DRAFTS } from './outbox-texts.ts'
import {
  audienceOf,
  BODY_MAX,
  CYCLE_LOT_MS,
  dispatchCells,
  dispatchRef,
  FIRST_LOT_MS,
  mailFor,
  markedOnWhatsApp,
  MIN_MAIL_QUOTA,
  NOTICE_DAYS,
  placeholderProblem,
  readJob,
  recentSends,
  remainingOf,
  runLot,
  saveJob,
  SEND_KINDS,
  sentNumbers,
  openingLinks,
  SUBJECT_MAX,
  whatsAppText,
  type LotDeps,
  type SendJob,
} from './outbox.ts'
import type { PublishState } from './publish.ts'
import { euro, italianDate, receiptMail, type Mail } from './receipt.ts'
import {
  bankLineKey,
  isAutoReason,
  MATCH_WINDOW_DAYS,
  memberNumberInReason,
  notDuesWhy,
  reconcile,
  splitPasted,
  type BankLine,
  type IgnoredKind,
} from './reconcile.ts'
import { readRegisterState, saveMemberRegister, type RegisterStore } from './register.ts'
import { readSharingReport } from './sharing.ts'

export type OfficeDeps = {
  /** Il Foglio «Bussola · soci». */
  workbook: Workbook
  /** Il Foglio «Bussola · contenuti», per le scadenze e «Salute»; null se non è collegato. */
  content: (() => Workbook) | null
  /** L'account di chi usa la pagina (`Session.getActiveUser()`): vuoto se Google non lo dà. */
  email: string
  now: Date
  toCalendarDate: ToCalendarDate
  /** Data e ora nel fuso di Roma, per il «Registro di Accessi» e «Salute». */
  formatInstant: (instant: Date) => string
  /** Esegue dentro il lucchetto dello script; se non lo prende, lancia un `ContentError` da riprovare. */
  withLock: <T>(run: () => T) => T
  sendMail: (mail: Mail) => void
  /** Le proprietà dello script: le condivisioni, il libro soci, la pubblicazione dei numeri. */
  state: PublishState
  /** KV, per i numeri dei soci nella Riservata; null se non è configurato. Una scrittura caduta non ferma niente. */
  kv: KvStore | null
  scope: string
  sha256Hex: (text: string) => string
  /** Il Drive, per «Salva nel Drive»; null se non c'è. */
  registerStore: RegisterStore | null
  /**
   * Da T9: un'estrazione casuale per la chiave di un link personale, un UUID senza trattini (122 bit). Senza, i link
   * non si creano.
   */
  randomKey?: () => string
  /** Da T9: le mail che Google lascia ancora mandare oggi. Senza, «Manda il link» non lo controlla. */
  remainingMailQuota?: () => number
  /** Da T5: l'apertura si sceglie in «Scrivi ai soci» solo se il titolare l'ha accesa (T11a). Senza, no. */
  openingEnabled?: boolean
  /** Da T8: la pulizia toglie davvero solo se il titolare l'ha accesa. Senza, conta e basta. */
  cleanupEnabled?: boolean
  /** Da T5: l'ora vera, letta a ogni mail di un lotto. Senza, vale `now`. */
  clock?: () => Date
  /** Da T5: il registro delle esecuzioni, per ciò che il lotto deve far guardare. Senza, non si scrive. */
  log?: (line: string) => void
}

type Sheet = {
  access: AccessRow[]
  settings: OfficeSettings
  members: MemberRow[]
  payments: PaymentRow[]
}

export { LAST_RECORDING_DAYS }

const readAccessRows = (deps: OfficeDeps) => readAccess(readTable(deps.workbook, SOCI_SHEETS.access))

/** Il resto del Foglio si legge dopo il controllo di «Accessi»: i suoi errori possono citare dei dati. */
function load(deps: OfficeDeps, access: AccessRow[] = readAccessRows(deps)): Sheet {
  const { workbook, toCalendarDate } = deps
  return {
    access,
    settings: readOfficeSettings(readTable(workbook, SOCI_SHEETS.settings), toCalendarDate),
    members: readMembers(readTable(workbook, SOCI_SHEETS.members), toCalendarDate),
    payments: readPayments(readTable(workbook, SOCI_SHEETS.payments), toCalendarDate),
  }
}

type Who = { kind: 'none' } | { kind: 'ask'; names: string[] } | { kind: 'ok'; row: AccessRow; names: string[] }

/**
 * Chi sta usando la pagina: le righe di «Accessi» con «entra» sì, uno dei tre ruoli e la stessa mail. Senza ruolo non
 * si entra, anche con «entra» sì: un refuso darebbe tutta l'anagrafica. Con più di una (un account
 * condiviso) conta la persona scelta nel «Chi sei?», se è fra quelle. La pagina non è mai una prova: si rifà sempre.
 */
function who(access: readonly AccessRow[], email: string, person: unknown): Who {
  const account = normalizeEmail(email)
  if (!account) return { kind: 'none' }
  const candidates = access.filter((row) => row.enters && row.role !== '' && row.email === account)
  const names = candidates.map((row) => row.person)
  const [only] = candidates
  if (!only) return { kind: 'none' }
  if (candidates.length === 1) return { kind: 'ok', row: only, names }
  const chosen = typeof person === 'string' ? person.trim() : ''
  const row = candidates.find((candidate) => candidate.person === chosen)
  return row ? { kind: 'ok', row, names } : { kind: 'ask', names }
}

/** Solo la mail di chi guarda: la pagina gli dice con quale account è entrato. Nessun altro dato. */
const noAccess = (deps: OfficeDeps) => ({ kind: 'noAccess' as const, email: normalizeEmail(deps.email) })

/** Un `ContentError` diventa un errore in italiano per la pagina; gli altri errori vanno al failure handler. */
function guard<T>(run: () => T): T | { kind: 'error'; message: string } {
  try {
    return run()
  } catch (error) {
    if (error instanceof ContentError) return { kind: 'error', message: error.message }
    throw error
  }
}

const todayOf = (deps: OfficeDeps): CalendarDate => deps.toCalendarDate(deps.now)
const yearOf = (date: CalendarDate) => Number(date.slice(0, 4))
const fullName = (member: MemberRow | undefined) => (member ? `${member.firstName} ${member.lastName}`.trim() : '')
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Solo i campi del contratto: la vista passa da `google.script.run`, che vuole JSON semplice. */
const officePayment = (payment: Omit<PaymentRow, 'index'>): OfficePayment => ({
  id: payment.id,
  memberNumber: payment.memberNumber,
  validYear: payment.validYear,
  amount: payment.amount,
  date: payment.date,
  method: payment.method,
  reference: payment.reference,
  collectedBy: payment.collectedBy,
  recordedBy: payment.recordedBy,
  recordedOn: payment.recordedOn,
  cashReceivedOn: payment.cashReceivedOn,
  status: payment.status,
  note: payment.note,
})

/** Dal più recente: l'anno di validità, poi la data, poi l'id. */
const newestFirst = (a: PaymentRow, b: PaymentRow) =>
  b.validYear - a.validYear || b.date.localeCompare(a.date) || b.id.localeCompare(a.id)

/** La scheda «Estratto conto»: può mancare in un Foglio di prima di T4, e allora «Da controllare» lo dice. */
function readBank(deps: OfficeDeps, toCheck: string[]): BankLine[] {
  if (!deps.workbook.values(SOCI_SHEETS.bank.name)) {
    toCheck.push(`Manca la scheda «${SOCI_SHEETS.bank.name}»: la crea setupSoci, dall’editor.`)
    return []
  }
  return readBankLines(readTable(deps.workbook, SOCI_SHEETS.bank), deps.toCalendarDate)
}

/** Una cella di «Salute» a parole: le date e le ore del Foglio nel fuso di Roma. */
const healthCell = (deps: OfficeDeps, value: unknown) =>
  value instanceof Date ? deps.formatInstant(value) : text(value)

function readHealth(deps: OfficeDeps, content: Workbook): HealthLine[] {
  if (!content.values(SHEETS.health.name)) return []
  return readTable(content, SHEETS.health).rows.map((row) => ({
    piece: text(row.get('pezzo')),
    status: text(row.get('stato')),
    checkedOn: healthCell(deps, row.get('ultimo controllo')),
    updatedOn: healthCell(deps, row.get('ultimo aggiornamento')),
    note: text(row.get('nota')),
  }))
}

/** Il Foglio che legge ogni scheda una volta sola: il conto e gli impegni presi leggono la stessa «Impegni». */
function readingOnce(workbook: Workbook): Workbook {
  const read = new Map<string, unknown[][] | null>()
  return {
    ...workbook,
    values: (sheet) => {
      if (!read.has(sheet)) read.set(sheet, workbook.values(sheet))
      return read.get(sheet) ?? null
    },
  }
}

/** Gli stati di un impegno che ha un incaricato: preso, in corso, consegnato. */
const TAKEN_STATUSES: readonly string[] = ['taken', 'ongoing', 'delivered']

/**
 * «Impegni presi» di «Oggi» (T10): i ratificati presi, in corso o consegnati, con nome e cognome dell'incaricato e del
 * sostituto da «Soci», perché la segreteria veda se ha scritto il numero giusto. Il nome sta solo qui: le istantanee
 * portano il GdL o il ruolo. Senza la scheda, o se non si legge, vuoto: lo dice già «Impegni da scrivere».
 */
function readTakenCommitments(
  content: Workbook,
  members: readonly MemberRow[],
  toCalendarDate: ToCalendarDate,
  today: CalendarDate,
): TakenCommitment[] {
  if (!content.values(SHEETS.commitments.name)) return []
  let table: Table
  try {
    table = readTable(content, SHEETS.commitments)
  } catch (error) {
    if (error instanceof ContentError) return []
    throw error
  }
  // Gli avvisi della scheda li dà la Riservata; qui servono solo gli stati e i numeri.
  const rows = readCommitments(table, {
    toCalendarDate,
    warnings: [],
    groups: [],
    projects: [],
    memberNumbers: [],
    feeVisibleDefault: false,
    today,
  })
  const cells = new Map(table.rows.map((row) => [row.index, row]))
  // La cella piena senza un numero (un nome, di solito) non è vuota: si dice diversamente.
  const person = (number: string | null, index: number, column: string): CommitmentPerson | null => {
    if (!number) return text(cells.get(index)?.get(column)) ? { number: '', name: '', leftOn: '' } : null
    const member = members.find((candidate) => candidate.number === number)
    return { number, name: fullName(member), leftOn: member?.leftOn ?? '' }
  }
  return rows
    .filter((commitment) => TAKEN_STATUSES.includes(commitment.status) && commitment.ratifiedOn)
    .map((commitment) => ({
      id: commitment.id,
      title: commitment.title,
      assignee: person(commitment.assigneeNumber, commitment.index, 'incaricato (numero socio)'),
      substitute: person(commitment.substituteNumber, commitment.index, 'sostituto (numero socio)'),
    }))
}

/**
 * Le scadenze, «Salute» e, da T6, gli impegni da scrivere dal Foglio contenuti, da T10 anche gli impegni presi; se non
 * c'è o non si legge, `contentProblem` lo dice.
 */
function readContent(
  deps: OfficeDeps,
  members: readonly MemberRow[],
  today: CalendarDate,
): {
  deadlines: OfficeDeadline[]
  health: HealthLine[]
  warnings: string[]
  contentProblem: string
  commitmentsToWrite: number | null
  commitmentsTaken: TakenCommitment[]
} {
  const none = { deadlines: [], health: [], warnings: [], commitmentsToWrite: null, commitmentsTaken: [] }
  if (!deps.content) return { ...none, contentProblem: 'Il Foglio contenuti non è collegato.' }
  try {
    const content = readingOnce(deps.content())
    const { deadlines, warnings } = readOfficeDeadlines(content, deps.toCalendarDate, today)
    const toWrite = countToWrite(content, deps.toCalendarDate, today)
    if (toWrite.problem) warnings.push(toWrite.problem)
    return {
      deadlines,
      health: readHealth(deps, content),
      warnings,
      contentProblem: '',
      commitmentsToWrite: toWrite.count,
      commitmentsTaken: readTakenCommitments(content, members, deps.toCalendarDate, today),
    }
  } catch (error) {
    return { ...none, contentProblem: `Il Foglio contenuti non si legge: ${errorText(error)}` }
  }
}

const cents = (amount: number) => Math.round(amount * 100) / 100

const countWord = (count: number) => (count === 2 ? 'Due' : count === 3 ? 'Tre' : String(count))

/** «5 e 7», «5, 7 e 9»: le righe del Foglio, con l'intestazione nella riga 1. */
function listRows(lines: readonly BankLine[]): string {
  const rows = lines.map((line) => String(line.index + 1))
  return rows.length > 1 ? `${rows.slice(0, -1).join(', ')} e ${rows[rows.length - 1]}` : (rows[0] ?? '')
}

function buildDashboard(deps: OfficeDeps, sheet: Sheet, row: AccessRow, today: CalendarDate): OfficeDashboard {
  const toCheck: string[] = []
  const bankLines = readBank(deps, toCheck)
  const payments = sheet.payments.map(officePayment)
  const outcome = reconcile(bankLines, payments, { today })
  // Solo ciò che si può chiudere: una cella che non si legge si corregge. Le uscite e gli importi a zero non sono
  // quote di soci: si contano a parte, altrimenti la prima commissione terrebbe «Da controllare» piena per sempre. Le
  // iscrizioni al Raduno e le righe «Non è una quota» hanno un conteggio loro, con l'elenco e il perché.
  const aside = (kind: IgnoredKind): SetAsideLine[] =>
    outcome.ignored.filter((item) => item.kind === kind).map(({ line, why }) => ({ line, why }))
  const outflows = aside('outflow').length
  for (const { line, why } of aside('unreadable'))
    toCheck.push(`«${SOCI_SHEETS.bank.name}», riga ${line.index + 1}: ${why}.`)
  for (const group of outcome.sameLines)
    toCheck.push(
      `${countWord(group.length)} righe uguali il ${italianDate(group[0]?.date as CalendarDate)} («${SOCI_SHEETS.bank.name}», righe ${listRows(group)}): controlla che non sia la stessa incollata due volte.`,
    )
  for (const { line, paymentIds, registered, how } of outcome.amountMismatch) {
    const same =
      how === 'reference'
        ? 'Riferimento uguale'
        : `Socio n. ${memberNumberInReason(line.reason) ?? ''} nei ${MATCH_WINDOW_DAYS} giorni`
    // Per socio, spesso è un socio che dona o compra le magliette e scrive il suo numero: il motivo a mano la toglie.
    const notDues =
      how === 'member'
        ? ' Se non è una quota (una donazione, le magliette), scrivi il motivo nella colonna «ignorato perché» della stessa riga.'
        : ''
    toCheck.push(
      `${same}, importo diverso: «${SOCI_SHEETS.bank.name}», riga ${line.index + 1} (${euro(line.amount ?? 0)} €) e ${paymentIds.join(', ')} (${euro(registered)} €).${notDues}`,
    )
  }
  const { deadlines, health, warnings, contentProblem, commitmentsToWrite, commitmentsTaken } = readContent(
    deps,
    sheet.members,
    today,
  )
  toCheck.push(...warnings)
  for (const deadline of deadlines)
    if (!deadline.ownerRole.trim()) toCheck.push(`La scadenza «${deadline.what}» non ha nessuno che la segua.`)
  // Le righe che la pulizia del mese ha lasciato perché la data manca o non torna (T8).
  const cleanup = readCleanupState(deps.state)
  toCheck.push(...(cleanup?.kept ?? []))
  // Un account condiviso è voluto, ma «Conferma» confronta solo i nomi: chi non registra (e quindi manda i suoi
  // pagamenti in attesa) può cambiare «Chi sei?» in chi conferma. Lo dice al segretario, che cura «Accessi», e
  // sparisce quando la configurazione cambia.
  if (row.role === 'segretario') {
    const byAccount = new Map<string, AccessRow[]>()
    for (const access of sheet.access)
      if (access.email && access.enters && access.role)
        byAccount.set(access.email, [...(byAccount.get(access.email) ?? []), access])
    for (const [email, rows] of byAccount)
      if (
        rows.some(
          (pending) => !pending.canRecord && rows.some((other) => other.canConfirm && other.person !== pending.person),
        )
      )
        toCheck.push(
          `L’account ${email} ha ${rows.length === 2 ? 'due' : rows.length} righe in «Accessi», e una può confermare: così si può confermare un proprio pagamento.`,
        )
  }

  const named = (payment: OfficePayment): PaymentWithMember => ({
    ...payment,
    memberName: fullName(sheet.members.find((member) => member.number === payment.memberNumber)),
  })
  const byRecording = (a: OfficePayment, b: OfficePayment) =>
    (a.recordedOn || a.date).localeCompare(b.recordedOn || b.date) || a.id.localeCompare(b.id)
  const cash = payments
    .filter((payment) => payment.method === 'cash' && payment.status !== 'cancelled' && !payment.cashReceivedOn)
    .sort(byRecording)
  const recorded = sheet.payments
    .filter((payment) => payment.method !== 'register' && payment.recordedOn)
    .sort((a, b) => a.recordedOn.localeCompare(b.recordedOn) || a.id.localeCompare(b.id))
  const last = recorded[recorded.length - 1]
  const renewals = buildMembersSnapshot(sheet.members, sheet.payments, sheet.settings.dues, today).renewals
  const sharing = row.role === 'segretario' ? readSharingReport(deps.state) : null
  const dates = bankLines
    .map((line) => line.date)
    .filter(Boolean)
    .sort()

  return {
    renewals,
    renewalsLabel: renewals ? renewalsLabel(renewals) : '',
    toMatch: outcome.toMatch,
    matchedLines: outcome.matched.length,
    bank: {
      lines: bankLines.length,
      outflows,
      lastDate: dates[dates.length - 1] ?? '',
      raduno: aside('raduno'),
      notDues: aside('notDues'),
    },
    pendingTreasurer: payments
      .filter((payment) => payment.status === 'pendingTreasurer')
      .sort(byRecording)
      .map(named),
    cashToDeliver: { payments: cash.map(named), total: cents(cash.reduce((sum, payment) => sum + payment.amount, 0)) },
    lastRecording: last ? { id: last.id, on: last.recordedOn, daysAgo: daysBetween(last.recordedOn, today) } : null,
    deadlines,
    toCheck,
    health,
    register: readRegisterState(deps.state),
    cleanup: cleanupView(cleanup, deps.cleanupEnabled ?? false),
    publication: readMembersPublication(deps.state),
    contentProblem,
    commitmentsToWrite,
    commitmentsTaken,
    access: sharing
      ? {
          accessChanges: recentAccessChanges(
            readTable(deps.workbook, SOCI_SHEETS.accessLog),
            today,
            deps.toCalendarDate,
            deps.formatInstant,
          ),
          sharingCheckedOn: sharing.checkedOn,
          sharing: sharing.findings,
        }
      : null,
    // Il riassunto del controllo di ogni ora, coi soci di adesso: senza aprire Gmail (bounces.ts).
    bounced: bounceView(readBounceReport(deps.state), sheet.members, deps),
  }
}

function buildView(deps: OfficeDeps, sheet: Sheet, row: AccessRow, names: string[]): OfficeView {
  const today = todayOf(deps)
  const members: OfficeMember[] = [...sheet.members]
    .sort((a, b) => a.lastName.localeCompare(b.lastName, 'it') || a.firstName.localeCompare(b.firstName, 'it'))
    .map((member) => {
      const own = sheet.payments.filter((payment) => payment.memberNumber === member.number)
      return {
        number: member.number,
        lastName: member.lastName,
        firstName: member.firstName,
        email: member.email,
        phone: member.phone,
        type: member.type,
        admittedOn: member.admittedOn,
        leftOn: member.leftOn,
        status: memberStatus(member.leftOn, own, today),
        payments: own.sort(newestFirst).map(officePayment),
      }
    })
  return {
    today,
    year: yearOf(today),
    person: row.person,
    names,
    canRecord: row.canRecord,
    canConfirm: row.canConfirm,
    isSecretary: row.role === 'segretario',
    amount: sheet.settings.dues.amount,
    instructionsUrl: sheet.settings.instructionsUrl,
    counts: memberCounts(members.map((member) => member.status)),
    members,
    dashboard: buildDashboard(deps, sheet, row, today),
    write: writeView(deps, sheet, today),
    sending: sendingView(deps, sheet),
    messages: messagesView(deps),
  }
}

/**
 * I numeri dei soci su KV, dopo ogni cambio del registro. Non ferma mai la pagina: se KV non risponde, o non è
 * configurato, lo stato lo ricorda e il giro dei 10 minuti riprova.
 */
function publishNumbers(deps: OfficeDeps, sheet: Sheet): void {
  if (!deps.kv) return
  try {
    publishMembersSnapshot(
      {
        kv: deps.kv,
        state: deps.state,
        sha256Hex: deps.sha256Hex,
        now: deps.now,
        scope: deps.scope,
        today: todayOf(deps),
      },
      buildMembersSnapshot(sheet.members, sheet.payments, sheet.settings.dues, todayOf(deps)),
    )
  } catch {
    // Lo stato della pubblicazione l'ha già scritto publishMembersSnapshot, quando poteva.
  }
}

/** Una scheda nata con T9: in un Foglio di prima manca finché non si rilancia setupSoci. */
function laterTable(deps: OfficeDeps, spec: SheetSpec): Table {
  if (!deps.workbook.values(spec.name))
    throw new ContentError(`Manca la scheda «${spec.name}»: la crea setupSoci, dall’editor.`)
  return readTable(deps.workbook, spec)
}

/**
 * Chi entra, su KV, subito dopo ogni azione che lo cambia (T9): un pagamento registrato, annullato o cambiato, un
 * link creato, i link ritirati. Come i numeri, non ferma mai la pagina: se KV non risponde, non è configurato o la
 * scheda dei link manca, ci pensa il giro dei 10 minuti, che scrive com'è andata in «Salute».
 */
function publishEntranceNow(deps: OfficeDeps, sheet: Sheet): void {
  if (!deps.kv || !deps.workbook.values(SOCI_SHEETS.links.name)) return
  try {
    publishEntrance(
      {
        kv: deps.kv,
        state: deps.state,
        sha256Hex: deps.sha256Hex,
        now: deps.now,
        scope: deps.scope,
        today: todayOf(deps),
      },
      {
        members: sheet.members,
        payments: sheet.payments,
        graceUntil: sheet.settings.dues.graceUntil,
        links: readLinks(readTable(deps.workbook, SOCI_SHEETS.links), deps.toCalendarDate),
      },
    )
  } catch {
    // Il giro dei 10 minuti rifà la stessa pubblicazione.
  }
}

/** Manda una mail e la conta fra quelle del giorno (mail-count.ts). Se non parte lancia, e non la conta. */
function send(deps: OfficeDeps, mail: Mail): void {
  deps.sendMail(mail)
  try {
    countMail(deps.state, todayOf(deps), mail)
  } catch {
    // Il conto è un di più: la mail è partita.
  }
}

/** All'apertura della pagina. `person` è il nome scelto nel «Chi sei?», o vuoto. */
export function openOffice(deps: OfficeDeps, person: unknown): OfficeOpenResult {
  return guard((): OfficeOpenResult => {
    const access = readAccessRows(deps)
    const found = who(access, deps.email, person)
    if (found.kind === 'none') return noAccess(deps)
    if (found.kind === 'ask') return { kind: 'whoAreYou', names: found.names }
    return { kind: 'ok', view: buildView(deps, load(deps, access), found.row, found.names) }
  })
}

const invalid = (field: InvalidField['field'], message: string): InvalidField => ({ kind: 'invalid', field, message })
const written = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** L'importo come l'ha scritto la persona: «30», «30,00», «30.50», «30 €». Null se non è un numero sopra lo zero. */
function readAmountInput(value: unknown): number | null {
  const plain = written(value).replace(/[€\s]/g, '')
  const amount = /^\d+\.\d{1,2}$/.test(plain) ? Number(plain) : readAmount(plain)
  return typeof amount === 'number' && amount > 0 ? amount : null
}

type Checked = {
  member: MemberRow | undefined
  amount: number
  date: CalendarDate
  method: 'transfer' | 'cash'
  reference: string
  collectedBy: string
  note: string
}

/** I controlli dei campi, nell'ordine dello schermo, coi messaggi del flusso D. */
function checkFields(input: PaymentInput, sheet: Sheet, today: CalendarDate): Checked | InvalidField {
  const memberNumber = written(input.memberNumber)
  const member = sheet.members.find((candidate) => candidate.number === memberNumber)
  if (memberNumber && !member)
    return invalid(
      'member',
      `Nessun socio con il numero ${memberNumber}. Prova col numero socio o solo col cognome. Se non è un socio, registra senza socio.`,
    )
  const amount = readAmountInput(input.amount)
  if (amount === null) return invalid('amount', "Scrivi l'importo in euro, per esempio 30.")
  const date = written(input.date)
  if (!isCalendarDate(date)) return invalid('date', 'Scrivi la data della contabile.')
  if (date > today) return invalid('date', 'La data non può essere nel futuro.')
  const method = input.method === 'cash' ? 'cash' : 'transfer'
  const reference = method === 'transfer' ? written(input.reference) : ''
  if (method === 'transfer' && !reference)
    return invalid('reference', 'Manca il riferimento del bonifico: lo trovi sulla contabile.')
  const collectedBy = method === 'cash' ? written(input.collectedBy) : ''
  if (method === 'cash' && !collectedBy) return invalid('collectedBy', 'Scrivi chi ha incassato.')
  const note = written(input.note)
  if (input.notADuplicate === true && !note) return invalid('note', 'Scrivi una nota, per esempio «quota di due anni».')
  return { member, amount, date, method, reference, collectedBy, note }
}

/** L'anno di validità; con «È un altro pagamento», il primo anno libero del socio da lì in avanti. */
function validYear(checked: Checked, input: PaymentInput, sheet: Sheet): number {
  const number = checked.member?.number ?? ''
  const member = { memberNumber: number, admittedOn: checked.member?.admittedOn ?? '' }
  const year = validYearFor(checked.date, isFirstQuota(member, checked.date, sheet.payments), sheet.settings.dues)
  return number && input.notADuplicate === true ? firstFreeYear(number, year, sheet.payments) : year
}

const ROLE_TEXT: Record<string, string> = {
  segretario: 'dal segretario',
  'segreteria part-time': 'dalla segreteria part-time',
  tesoriere: 'dal tesoriere',
}

/** «dal tesoriere», «dal libro soci», «da [nome]»: per il messaggio del possibile doppione. */
function recordedByText(payment: PaymentRow, access: readonly AccessRow[]): string {
  if (payment.method === 'register') return 'dal libro soci'
  const role = access.find((row) => row.person === payment.recordedBy)?.role
  if (role) return ROLE_TEXT[role] ?? `da ${payment.recordedBy}`
  return payment.recordedBy ? `da ${payment.recordedBy}` : 'senza il nome di chi l’ha registrato'
}

export function previewPayment(deps: OfficeDeps, input: PaymentInput): PreviewResult {
  return guard((): PreviewResult => {
    const access = readAccessRows(deps)
    const found = who(access, deps.email, input.person)
    if (found.kind !== 'ok') return noAccess(deps)
    const sheet = load(deps, access)
    const checked = checkFields(input, sheet, todayOf(deps))
    if ('kind' in checked) return checked
    return {
      kind: 'preview',
      validYear: validYear(checked, input, sheet),
      memberName: fullName(checked.member),
      hasEmail: Boolean(checked.member?.email),
      pending: !found.row.canRecord,
      leftOn: checked.member?.leftOn ?? '',
    }
  })
}

/** La riga entrata con la stessa chiave ha i dati di questa registrazione? «chi incassa» e la nota non contano. */
const sameData = (payment: PaymentRow, checked: Checked) =>
  payment.memberNumber === (checked.member?.number ?? '') &&
  payment.amount === checked.amount &&
  payment.date === checked.date &&
  payment.method === checked.method &&
  payment.reference === checked.reference

/** Lo stato di un pagamento nuovo: chi non ha «può registrare pagamenti» lo manda in attesa del tesoriere. */
const statusFor = (row: AccessRow): PaymentStatus => (row.canRecord ? 'recorded' : 'pendingTreasurer')

/**
 * La ricevuta al socio, se il pagamento conta e il socio ha la mail. `inGoodStanding` dice lo stato dopo il
 * pagamento: una quota di un anno passato non mette in regola. `after` è il Foglio riletto dopo il pagamento.
 */
function sendReceipt(
  deps: OfficeDeps,
  member: MemberRow | undefined,
  payment: Omit<PaymentRow, 'index'>,
  settings: OfficeSettings,
  view: OfficeView,
  after: Sheet,
): MailOutcome {
  if (!member || !countsTowardsDues(payment)) return 'none'
  if (!member.email) return 'noEmail'
  const status = view.members.find((candidate) => candidate.number === member.number)?.status ?? null
  const email = member.email
  let outcome: MailOutcome | null = null
  const deliver = (url?: string): boolean => {
    try {
      send(
        deps,
        receiptMail({
          firstName: member.firstName,
          email,
          payment,
          cashReceipt: settings.cashReceipt,
          inGoodStanding: status === 'inGoodStanding' || status === 'paidAhead',
          ...(url ? { url } : {}),
        }),
      )
      outcome = 'sent'
      return true
    } catch {
      // Il pagamento resta registrato: la pagina dice che la mail non è partita.
      outcome = 'failed'
      return false
    }
  }
  if (receiptLinkAllowed(deps, member, after)) {
    try {
      if (receiptLink(deps, member, deliver)) publishEntranceNow(deps, after)
    } catch {
      // Il link non si è creato: la ricevuta conta di più, e parte senza (qui sotto), se non è già partita.
    }
  }
  if (outcome === null) deliver()
  return outcome ?? 'failed'
}

/**
 * Da T9 la ricevuta porta un link personale nuovo, quando dopo il pagamento il socio può entrare (`entryUntil`, la
 * regola dell'elenco degli ingressi), c'è la scheda «Link personali» e c'è KV, che porta l'impronta alla vetrina.
 */
function receiptLinkAllowed(deps: OfficeDeps, member: MemberRow, after: Sheet): boolean {
  if (!deps.kv || !deps.randomKey || !deps.workbook.values(SOCI_SHEETS.links.name)) return false
  const own = after.payments.filter((candidate) => candidate.memberNumber === member.number)
  return entryUntil(member.leftOn, own, todayOf(deps), after.settings.dues.graceUntil) !== null
}

/**
 * Il link della ricevuta, col cuore comune: si scrive solo la riga in «Link personali». In «Invii» niente: non è un
 * invio di tipo link, e il conto delle mail conta già la ricevuta. Restituisce vero se la ricevuta è partita col link.
 */
function receiptLink(deps: OfficeDeps, member: MemberRow, deliver: (url: string) => boolean): boolean {
  const { randomKey } = deps
  if (!randomKey) return false
  return deps.withLock(() => {
    const links = laterTable(deps, SOCI_SHEETS.links)
    const urls = createLinks(
      { workbook: deps.workbook, now: deps.now, today: todayOf(deps), sha256Hex: deps.sha256Hex, randomKey },
      links,
      [member.number],
      null,
      ([url]) => deliver(url ?? ''),
    )
    return urls !== null
  })
}

export function recordPayment(deps: OfficeDeps, input: PaymentInput): RecordResult {
  return guard((): RecordResult => {
    const today = todayOf(deps)
    const access = readAccessRows(deps)
    const found = who(access, deps.email, input.person)
    if (found.kind !== 'ok') return noAccess(deps)
    const before = load(deps, access)
    const checked = checkFields(input, before, today)
    if ('kind' in checked) return checked
    const requestKey = written(input.requestKey)

    // Dentro il lucchetto si rilegge il registro: un'altra registrazione può essere entrata nel frattempo.
    const outcome = deps.withLock(() => {
      const sheet = load(deps)
      const again = requestKey ? sheet.payments.find((payment) => payment.requestKey === requestKey) : undefined
      // Con la stessa chiave e altri dati «registrato» mentirebbe: la pagina mostrerebbe un pagamento mai scritto.
      if (again && !sameData(again, checked)) {
        const name = fullName(sheet.members.find((member) => member.number === again.memberNumber)) || 'nessun socio'
        const message = `Questa registrazione è già entrata con altri dati: ${again.id}, ${euro(again.amount)} € per ${name}. Se era sbagliata, annullala dalla scheda del socio, poi registra di nuovo.`
        return { kind: 'error' as const, result: { kind: 'error' as const, message } }
      }
      if (again) return { kind: 'again' as const, payment: again }

      const year = validYear(checked, input, sheet)
      const number = checked.member?.number ?? ''
      if (number && input.notADuplicate !== true) {
        const candidate = { memberNumber: number, validYear: year, reference: checked.reference }
        const existing = findPossibleDuplicate(candidate, sheet.payments)
        const row = sheet.payments.find((payment) => payment === existing)
        if (row)
          return {
            kind: 'duplicate' as const,
            result: {
              kind: 'duplicate' as const,
              existing: officePayment(row),
              memberName: fullName(checked.member),
              recordedByText: recordedByText(row, sheet.access),
              yearIfAnother: firstFreeYear(number, year, sheet.payments),
            },
          }
      }

      const status = statusFor(found.row)
      const table = readTable(deps.workbook, SOCI_SHEETS.payments)
      const id = nextPaymentId(
        yearOf(today),
        sheet.payments.map((payment) => payment.id),
      )
      const payment: Omit<PaymentRow, 'index'> = {
        id,
        memberNumber: number,
        validYear: year,
        amount: checked.amount,
        date: checked.date,
        method: checked.method,
        reference: checked.reference,
        collectedBy: checked.collectedBy,
        recordedBy: found.row.person,
        account: normalizeEmail(deps.email),
        recordedOn: today,
        // Chi può confermare registra solo i contanti che ha in mano: nascono già ricevuti.
        cashReceivedOn: checked.method === 'cash' && found.row.canConfirm ? today : '',
        status,
        note: checked.note,
        requestKey,
      }
      deps.workbook.appendRow(
        table.spec.name,
        rowValues(table, {
          id,
          'numero socio': memberCell(number),
          "vale per l'anno": year,
          importo: payment.amount,
          data: payment.date,
          modo: paymentMethodCell(payment.method),
          riferimento: payment.reference,
          'chi incassa': payment.collectedBy,
          'registrato da': payment.recordedBy,
          account: payment.account,
          'registrato il': today,
          'contanti ricevuti il': payment.cashReceivedOn,
          stato: paymentStatusCell(status),
          'motivo o nota': payment.note,
          'chiave della registrazione': requestKey,
        }),
      )
      return { kind: 'new' as const, payment, settings: sheet.settings }
    })
    if (outcome.kind === 'duplicate' || outcome.kind === 'error') return outcome.result

    const { payment } = outcome
    const member = before.members.find((candidate) => candidate.number === payment.memberNumber)
    const after = load(deps)
    // I numeri su KV prima della vista, che dice se la pubblicazione è riuscita.
    if (outcome.kind === 'new') {
      publishNumbers(deps, after)
      publishEntranceNow(deps, after)
    }
    const view = buildView(deps, after, found.row, found.names)
    const status = view.members.find((candidate) => candidate.number === payment.memberNumber)?.status ?? null
    const mail = outcome.kind === 'new' ? sendReceipt(deps, member, payment, outcome.settings, view, after) : 'none'
    return {
      kind: 'recorded',
      payment: officePayment(payment),
      memberName: fullName(member),
      pending: payment.status === 'pendingTreasurer',
      status,
      mail,
      view,
    }
  })
}

type Change = { person: string; paymentId: string; reason?: string }

type Applied = {
  cells: Record<string, unknown>
  /** La ricevuta parte se, dopo il cambio, il pagamento conta e il socio ha la mail. */
  receipt?: boolean
}

type Rules = {
  /** Vuoto se la persona può fare il cambio; se no, il messaggio che dice a chi spetta. */
  allowed: (row: AccessRow) => string
  /** Il cambio vuole il motivo, che va nella nota. */
  needsReason: boolean
}

const RECORD_RULE: Rules = {
  allowed: (row) =>
    row.canRecord
      ? ''
      : 'Annullare un pagamento o cambiarne l’anno spetta a chi ha «può registrare pagamenti» in «Accessi».',
  needsReason: true,
}

const CONFIRM_RULE: Rules = {
  allowed: (row) =>
    row.canConfirm
      ? ''
      : 'Confermare un pagamento e segnare i contanti ricevuti spetta a chi ha «può confermare pagamenti» in «Accessi».',
  needsReason: false,
}

const ANYONE: Rules = { allowed: () => '', needsReason: false }

/**
 * Un cambio su un pagamento che c'è e non è annullato: i controlli di chi può, il lucchetto, le celle, la vista rifatta,
 * la ricevuta se il cambio la vuole, i numeri e chi entra su KV. `line` scrive una riga per la nota: «Annullato il … da
 * …: motivo».
 */
function changePayment(
  deps: OfficeDeps,
  input: Change,
  rules: Rules,
  apply: (payment: PaymentRow, line: (what: string) => string, sheet: Sheet, row: AccessRow) => Applied | InvalidField,
): ChangeResult {
  return guard((): ChangeResult => {
    const today = todayOf(deps)
    const access = readAccessRows(deps)
    const found = who(access, deps.email, input.person)
    if (found.kind !== 'ok') return noAccess(deps)
    const refused = rules.allowed(found.row)
    if (refused) return { kind: 'error', message: refused }
    const reason = written(input.reason)
    if (rules.needsReason && !reason) return invalid('reason', 'Scrivi il motivo.')
    const paymentId = written(input.paymentId)

    const outcome = deps.withLock(() => {
      const sheet = load(deps)
      const payment = sheet.payments.find((candidate) => candidate.id === paymentId)
      if (!payment) return invalid('payment', `Non trovo il pagamento ${paymentId}.`)
      if (payment.status === 'cancelled') return invalid('payment', `Il pagamento ${paymentId} è annullato.`)
      const line = (what: string) =>
        `${what} il ${italianDate(today)} da ${found.row.person}${reason ? `: ${reason}` : ''}`
      const change = apply(payment, line, sheet, found.row)
      if ('kind' in change) return change
      const table = readTable(deps.workbook, SOCI_SHEETS.payments)
      for (const [column, value] of Object.entries(change.cells))
        deps.workbook.setCell(table.spec.name, payment.index, columnOf(table, column), value)
      return { payment, receipt: change.receipt === true, settings: sheet.settings }
    })
    if ('kind' in outcome) return outcome
    const after = load(deps)
    publishNumbers(deps, after)
    publishEntranceNow(deps, after)
    const view = buildView(deps, after, found.row, found.names)
    const changed = after.payments.find((candidate) => candidate.id === outcome.payment.id)
    const member = after.members.find((candidate) => candidate.number === changed?.memberNumber)
    const mail = outcome.receipt && changed ? sendReceipt(deps, member, changed, outcome.settings, view, after) : 'none'
    return { kind: 'done', view, mail }
  })
}

const withLine = (note: string, line: string) => (note ? `${note}\n${line}` : line)

export function cancelPayment(deps: OfficeDeps, input: CancelInput): ChangeResult {
  return changePayment(deps, input, RECORD_RULE, (payment, line) => ({
    cells: { stato: paymentStatusCell('cancelled'), 'motivo o nota': withLine(payment.note, line('Annullato')) },
  }))
}

export function changePaymentYear(deps: OfficeDeps, input: ChangeYearInput): ChangeResult {
  const latest = yearOf(todayOf(deps)) + 5
  return changePayment(deps, input, RECORD_RULE, (payment, line, sheet) => {
    const year = input.validYear
    if (!(Number.isInteger(year) && year >= 2000 && year <= latest))
      return invalid('validYear', `Scegli un anno fra 2000 e ${latest}.`)
    if (year === payment.validYear) return invalid('validYear', `Il pagamento vale già per il ${year}.`)
    // Due pagamenti nello stesso anno lascerebbero scoperto, senza una parola, l'anno da cui si parte.
    const taken = payment.memberNumber
      ? sheet.payments.find(
          (other) =>
            other !== payment &&
            other.memberNumber === payment.memberNumber &&
            other.validYear === year &&
            other.status !== 'cancelled',
        )
      : undefined
    if (taken)
      return invalid(
        'validYear',
        `Il socio ha già un pagamento per il ${year} (${taken.id}): annullalo, o scegli un altro anno.`,
      )
    return {
      cells: {
        "vale per l'anno": year,
        'motivo o nota': withLine(payment.note, line(`Anno cambiato da ${payment.validYear} a ${year}`)),
      },
    }
  })
}

/**
 * «Conferma», sui pagamenti in attesa del tesoriere: da chi ha «può confermare pagamenti», mai su un pagamento
 * registrato da sé. Il pagamento conta da ora, e al socio parte la ricevuta.
 */
export function confirmPayment(deps: OfficeDeps, input: PaymentActionInput): ChangeResult {
  return changePayment(deps, input, CONFIRM_RULE, (payment, line, _sheet, row) => {
    if (payment.status !== 'pendingTreasurer')
      return invalid('payment', `Il pagamento ${payment.id} non è in attesa del tesoriere.`)
    if (payment.recordedBy === row.person)
      return invalid('payment', 'Un pagamento lo conferma una persona diversa da chi l’ha registrato.')
    return {
      cells: { stato: paymentStatusCell('recorded'), 'motivo o nota': withLine(payment.note, line('Confermato')) },
      receipt: true,
    }
  })
}

/** «Ricevuti», sui contanti da consegnare: da chi ha «può confermare pagamenti», anche su un pagamento suo. */
export function cashReceived(deps: OfficeDeps, input: PaymentActionInput): ChangeResult {
  return changePayment(deps, input, CONFIRM_RULE, (payment, line) => {
    if (payment.method !== 'cash') return invalid('payment', `Il pagamento ${payment.id} non è in contanti.`)
    if (payment.cashReceivedOn)
      return invalid(
        'payment',
        `I contanti di ${payment.id} sono già segnati ricevuti il ${italianDate(payment.cashReceivedOn)}.`,
      )
    return {
      cells: {
        'contanti ricevuti il': todayOf(deps),
        'motivo o nota': withLine(payment.note, line('Contanti ricevuti')),
      },
    }
  })
}

/**
 * «Abbina a un socio» un pagamento registrato senza socio. Conta subito solo se chi l'ha registrato e chi lo abbina
 * hanno «può registrare pagamenti»; se no va in attesa del tesoriere. L'anno di validità si rifà col socio.
 */
export function assignMember(deps: OfficeDeps, input: AssignMemberInput): ChangeResult {
  const memberNumber = written(input.memberNumber)
  return changePayment(deps, input, ANYONE, (payment, line, sheet, row) => {
    if (payment.memberNumber)
      return invalid('payment', `Il pagamento ${payment.id} ha già il socio n. ${payment.memberNumber}.`)
    const member = sheet.members.find((candidate) => candidate.number === memberNumber)
    if (!member) return invalid('member', `Nessun socio con il numero ${memberNumber}.`)
    const date = payment.date || todayOf(deps)
    const first = isFirstQuota({ memberNumber: member.number, admittedOn: member.admittedOn }, date, sheet.payments)
    const year = validYearFor(date, first, sheet.settings.dues)
    const duplicate = findPossibleDuplicate(
      { memberNumber, validYear: year, reference: payment.reference },
      sheet.payments,
    )
    if (duplicate)
      return invalid(
        'member',
        `${fullName(member)} ha già un pagamento per il ${year} (${duplicate.id}): annullalo, oppure scegli un altro socio.`,
      )
    const status: PaymentStatus = payment.status === 'recorded' && row.canRecord ? 'recorded' : 'pendingTreasurer'
    return {
      cells: {
        'numero socio': memberCell(memberNumber),
        "vale per l'anno": year,
        stato: paymentStatusCell(status),
        'motivo o nota': withLine(payment.note, line(`Abbinato al socio n. ${memberNumber}`)),
      },
      receipt: true,
    }
  })
}

/** La vista rifatta dopo un cambio fuori dal registro dei pagamenti (scadenze, libro soci). */
function viewAfter(
  deps: OfficeDeps,
  person: string,
  run: (row: AccessRow) => InvalidField | { kind: 'error'; message: string } | null,
): ChangeResult {
  return guard((): ChangeResult => {
    const access = readAccessRows(deps)
    const found = who(access, deps.email, person)
    if (found.kind !== 'ok') return noAccess(deps)
    const problem = run(found.row)
    if (problem) return problem
    return { kind: 'done', view: buildView(deps, load(deps, access), found.row, found.names), mail: 'none' }
  })
}

/** «Fatta» su una scadenza; per la misura del mese anche il numero in «Misure». */
export function deadlineDone(deps: OfficeDeps, input: DeadlineDoneInput): ChangeResult {
  return viewAfter(deps, input.person, () => {
    if (!deps.content)
      return { kind: 'error', message: 'Il Foglio contenuti non è collegato: le scadenze non si segnano da qui.' }
    const content = deps.content()
    const done = deps.withLock(() =>
      markDeadlineDone(content, {
        id: written(input.deadlineId),
        today: todayOf(deps),
        toCalendarDate: deps.toCalendarDate,
        measure: input.measure,
      }),
    )
    if (done.kind === 'invalid')
      return invalid(done.message.startsWith('Scrivi') ? 'measure' : 'deadline', done.message)
    return null
  })
}

/** «Salva nel Drive»: il libro soci di oggi. Se il Drive non risponde, «Oggi» lo dice. */
export function saveRegister(deps: OfficeDeps, input: SaveRegisterInput): ChangeResult {
  return viewAfter(deps, input.person, () => {
    if (!deps.registerStore)
      return { kind: 'error', message: 'Il Drive non è collegato: il libro soci non si salva da qui.' }
    const store = deps.registerStore
    const result = deps.withLock(() =>
      saveMemberRegister({
        workbook: deps.workbook,
        toCalendarDate: deps.toCalendarDate,
        today: todayOf(deps),
        store,
        state: deps.state,
      }),
    )
    return result.failedOn === todayOf(deps) && result.error
      ? { kind: 'error', message: `Il libro soci non è stato salvato: ${result.error}` }
      : null
  })
}

/**
 * L'estratto conto: le righe incollate o il CSV della banca vanno in «Estratto conto», tranne quelle che ci sono già;
 * poi l'abbinamento scrive «abbinato a» e «ignorato perché» su tutte le righe. Il motivo di «Non è una quota» resta
 * nella cella anche quando una cella rotta o la causale mettono la riga da parte per un altro perché: corretta la
 * cella, la riga torna fra quelle che non sono quote col suo motivo. Spetta a chi registra i pagamenti.
 */
export function importBank(deps: OfficeDeps, input: ImportBankInput): ImportResult {
  return guard((): ImportResult => {
    const access = readAccessRows(deps)
    const found = who(access, deps.email, input.person)
    if (found.kind !== 'ok') return noAccess(deps)
    if (!found.row.canRecord)
      return {
        kind: 'error',
        message: 'Importare l’estratto conto spetta a chi ha «può registrare pagamenti» in «Accessi».',
      }
    const parsed = parseBankText(typeof input.text === 'string' ? input.text : '')
    if (!parsed.length) return invalid('bank', 'Incolla le righe della banca, o il suo CSV.')
    const today = todayOf(deps)

    const counts = deps.withLock(() => {
      if (!deps.workbook.values(SOCI_SHEETS.bank.name))
        throw new ContentError(`Manca la scheda «${SOCI_SHEETS.bank.name}»: la crea setupSoci, dall’editor.`)
      const table = readTable(deps.workbook, SOCI_SHEETS.bank)
      const existing = readBankLines(table, deps.toCalendarDate)
      const sheet = load(deps)
      // `splitPasted`: reincollare lo stesso estratto non aggiunge niente, anche senza riferimento; una riga col
      // riferimento entra una volta sola, e due bonifici veri uguali senza riferimento nello stesso estratto entrano
      // tutti e due.
      const first = Math.max(0, ...existing.map((line) => line.index)) + 1
      const { fresh, alreadyPasted } = splitPasted(
        existing,
        parsed.map((line) => ({ ...line, index: 0, matchedTo: '', ignoredWhy: '' })),
      )
      const added = fresh.map((line, offset) => ({ ...line, index: first + offset }))
      const all = [...existing, ...added]
      const outcome = reconcile(all, sheet.payments.map(officePayment), { today })
      const matchedTo = new Map(outcome.matched.map((match) => [match.line.index, match.paymentIds.join(', ')]))
      const ignored = new Map(outcome.ignored.map(({ line, why }) => [line.index, why]))
      // Il motivo a mano vince sul perché dell'abbinamento solo nella cella: la pagina segue l'abbinamento.
      const cells = (line: BankLine) => ({
        matchedTo: matchedTo.get(line.index) ?? '',
        ignoredWhy: notDuesWhy(line) || (ignored.get(line.index) ?? ''),
      })
      for (const line of added) {
        const { matchedTo: to, ignoredWhy: why } = cells(line)
        deps.workbook.appendRow(
          table.spec.name,
          rowValues(table, {
            data: line.date,
            importo: line.amount ?? '',
            causale: line.reason,
            riferimento: line.reference,
            'abbinato a': to,
            'ignorato perché': why,
          }),
        )
      }
      for (const line of existing) {
        const { matchedTo: to, ignoredWhy: why } = cells(line)
        if (to !== line.matchedTo) deps.workbook.setCell(table.spec.name, line.index, columnOf(table, 'abbinato a'), to)
        if (why !== line.ignoredWhy)
          deps.workbook.setCell(table.spec.name, line.index, columnOf(table, 'ignorato perché'), why)
      }
      return {
        added: added.length,
        alreadyPasted: alreadyPasted.length,
        ignored: added.filter((line) => ignored.has(line.index)).length,
        matched: added.filter((line) => matchedTo.has(line.index)).length,
      }
    })
    return { kind: 'imported', ...counts, view: buildView(deps, load(deps, access), found.row, found.names) }
  })
}

/** Il motivo di «Non è una quota» sta in una cella, e la pagina lo mostra in un elenco: poche parole. */
export const NOT_DUES_REASON_MAX = 100

/**
 * «Non è una quota» su una riga della banca in «Da abbinare» (Raduno pagato insieme ad altro, donazioni, magliette,
 * bandi): il motivo va in «ignorato perché», e l'abbinamento la lascia da parte finché nessuno lo cancella dalla scheda.
 * La riga deve essere ancora quella mostrata dalla pagina, e ancora da abbinare: il motivo che un altro ha già scritto
 * non si sovrascrive, e lo stesso motivo una seconda volta non cambia niente. Spetta a chi registra i pagamenti.
 */
export function ignoreBankLine(deps: OfficeDeps, input: IgnoreBankLineInput): ChangeResult {
  return viewAfter(deps, input.person, (row) => {
    if (!row.canRecord)
      return {
        kind: 'error',
        message: 'Segnare le righe dell’estratto conto spetta a chi ha «può registrare pagamenti» in «Accessi».',
      }
    const reason = written(input.reason)
    if (!reason) return invalid('reason', 'Scrivi il motivo, per esempio «donazione» o «magliette».')
    if (reason.length > NOT_DUES_REASON_MAX)
      return invalid('reason', `Bastano poche parole: al massimo ${NOT_DUES_REASON_MAX} segni.`)
    if (isAutoReason(reason))
      return invalid(
        'reason',
        'Queste parole le scrive la Bussola da sola, e le ricalcola a ogni importazione: scrivi il motivo con parole tue, per esempio «Raduno».',
      )
    const shown = input.line
    return deps.withLock(() => {
      if (!deps.workbook.values(SOCI_SHEETS.bank.name))
        throw new ContentError(`Manca la scheda «${SOCI_SHEETS.bank.name}»: la crea setupSoci, dall’editor.`)
      const table = readTable(deps.workbook, SOCI_SHEETS.bank)
      const lines = readBankLines(table, deps.toCalendarDate)
      const line = lines.find((candidate) => candidate.index === shown?.index)
      // La stessa identità con cui l'importazione riconosce le righe già incollate: data, importo, causale, riferimento.
      const same =
        line &&
        bankLineKey(line) ===
          bankLineKey({
            ...line,
            date: written(shown.date) as CalendarDate,
            amount: typeof shown.amount === 'number' ? shown.amount : null,
            reason: typeof shown.reason === 'string' ? shown.reason : '',
            reference: typeof shown.reference === 'string' ? shown.reference : '',
          })
      if (!line || !same)
        return {
          kind: 'error',
          message: 'Questa riga dell’estratto conto è cambiata nel Foglio: torna a Pagamenti e riprova.',
        }
      // Segretario, segreteria e tesoriere registrano tutti: una pagina vecchia può mostrare una riga già segnata.
      const already = notDuesWhy(line)
      if (already === reason) return null
      if (already) return { kind: 'error', message: `Questa riga è già segnata: «${already}». Torna a Pagamenti.` }
      const outcome = reconcile(lines, load(deps).payments.map(officePayment), { today: todayOf(deps) })
      const toMatch = outcome.toMatch.some(
        (item) => item.kind === 'bankWithoutPayment' && item.line.index === line.index,
      )
      if (!toMatch) return { kind: 'error', message: 'Questa riga non è più da abbinare: torna a Pagamenti.' }
      deps.workbook.setCell(table.spec.name, line.index, columnOf(table, 'ignorato perché'), reason)
      if (line.matchedTo) deps.workbook.setCell(table.spec.name, line.index, columnOf(table, 'abbinato a'), '')
      return null
    })
  })
}

// --- I link personali (T9, ADR 0003), dalla scheda del socio. Li può mandare e ritirare chiunque entri nell'area.

type LinkTarget = { row: AccessRow; names: string[]; member: MemberRow }

/** Chi chiede e per quale socio: la pagina non è mai una prova, si rifà il controllo di «Accessi». */
function linkTarget(deps: OfficeDeps, input: MemberLinkInput): LinkTarget | NoAccess | InvalidField {
  const access = readAccessRows(deps)
  const found = who(access, deps.email, input.person)
  if (found.kind !== 'ok') return noAccess(deps)
  const number = written(input.memberNumber)
  const member = load(deps, access).members.find((candidate) => candidate.number === number)
  if (!member) return invalid('member', number ? `Nessun socio con il numero ${number}.` : 'Manca il numero del socio.')
  return { row: found.row, names: found.names, member }
}

/** Un socio receduto non entra più: un link nuovo non gli servirebbe. Con un recesso futuro, fino a quel giorno sì. */
const leftMessage = (deps: OfficeDeps, member: MemberRow): string =>
  member.leftOn && member.leftOn <= todayOf(deps)
    ? `${fullName(member)} non è più fra i soci dal ${italianDate(member.leftOn)}: il link non si manda.`
    : ''

/**
 * Crea un link nuovo per il socio, dentro il lucchetto, col cuore comune (member-links.ts): la chiave, la consegna (la
 * mail, se c'è), poi la riga in «Link personali», con la sola impronta, e la riga in «Invii» con chi l'ha mandato. Se
 * la consegna non riesce non resta niente. Restituisce il link, o null.
 */
function createLink(
  deps: OfficeDeps,
  target: LinkTarget,
  channel: keyof typeof DISPATCH_CHANNEL_WORDS,
  deliver: (url: string) => boolean,
): string | null {
  const { randomKey } = deps
  if (!randomKey) throw new ContentError('Da qui i link non si creano: manca il generatore delle chiavi.')
  return deps.withLock(() => {
    const links = laterTable(deps, SOCI_SHEETS.links)
    const dispatch = laterTable(deps, SOCI_SHEETS.dispatch)
    const urls = createLinks(
      { workbook: deps.workbook, now: deps.now, today: todayOf(deps), sha256Hex: deps.sha256Hex, randomKey },
      links,
      [target.member.number],
      { table: dispatch, channel, sender: target.row.person },
      ([url]) => deliver(url ?? ''),
    )
    return urls?.[0] ?? null
  })
}

/** Dopo un cambio dei link: chi entra su KV, e la vista rifatta. */
function viewAfterLinks(deps: OfficeDeps, target: LinkTarget): OfficeView {
  const after = load(deps)
  publishEntranceNow(deps, after)
  return buildView(deps, after, target.row, target.names)
}

/** Se Google non lo dice, non si ferma niente: la mail prova a partire, e se non parte lo si vede. */
function remainingMailQuota(deps: OfficeDeps): number {
  try {
    return deps.remainingMailQuota ? deps.remainingMailQuota() : Infinity
  } catch {
    return Infinity
  }
}

/**
 * «Manda il link»: un link nuovo, per mail, col tasto «Apri la Bussola». Non parte a un socio senza mail o receduto,
 * né quando a Google restano poche mail per oggi: quelle servono alle ricevute.
 */
export function sendLink(deps: OfficeDeps, input: MemberLinkInput): ChangeResult {
  return guard((): ChangeResult => {
    const target = linkTarget(deps, input)
    if ('kind' in target) return target
    const { member } = target
    const left = leftMessage(deps, member)
    if (left) return { kind: 'error', message: left }
    if (!member.email)
      return {
        kind: 'error',
        message: `${fullName(member)} non ha una mail: usa «Copia il messaggio per WhatsApp».`,
      }
    if (remainingMailQuota(deps) < LINK_MAIL_MIN_QUOTA)
      return {
        kind: 'error',
        message:
          'Per oggi le mail sono quasi finite: «Manda il link» riparte domani. Intanto usa «Copia il messaggio per WhatsApp».',
      }
    const url = createLink(deps, target, 'mail', (link) => {
      try {
        send(deps, linkMail({ firstName: member.firstName, email: member.email, url: link }))
        return true
      } catch {
        return false
      }
    })
    if (!url)
      return {
        kind: 'error',
        message:
          'La mail non è partita, e il link non è stato creato. Riprova fra un momento, oppure usa «Copia il messaggio per WhatsApp».',
      }
    return { kind: 'done', view: viewAfterLinks(deps, target), mail: 'sent' }
  })
}

/**
 * «Copia il messaggio per WhatsApp»: un link nuovo, perché i link non si conservano in chiaro, e il testo da mandare
 * al socio in privato. Il link in chiaro sta solo in questa risposta.
 */
export function whatsAppLink(deps: OfficeDeps, input: MemberLinkInput): WhatsAppLinkResult {
  return guard((): WhatsAppLinkResult => {
    const target = linkTarget(deps, input)
    if ('kind' in target) return target
    const left = leftMessage(deps, target.member)
    if (left) return { kind: 'error', message: left }
    const url = createLink(deps, target, 'whatsapp', () => true)
    if (!url) return { kind: 'error', message: 'Il link non è stato creato: riprova fra un momento.' }
    return {
      kind: 'message',
      text: whatsAppLinkText({ firstName: target.member.firstName, url }),
      view: viewAfterLinks(deps, target),
    }
  })
}

/**
 * «Ritira i link»: tutti i link del socio smettono di valere, e con la versione anche il telefono che si ricordava.
 * Il socio non entra più finché non riceve un link nuovo. Vale anche per un socio receduto.
 */
export function retireMemberLinks(deps: OfficeDeps, input: MemberLinkInput): ChangeResult {
  return guard((): ChangeResult => {
    const target = linkTarget(deps, input)
    if ('kind' in target) return target
    deps.withLock(() => {
      const table = laterTable(deps, SOCI_SHEETS.links)
      const change = retireLinks(readLinks(table, deps.toCalendarDate), target.member.number, deps.now)
      for (const index of change.rows)
        deps.workbook.setCell(table.spec.name, index, columnOf(table, 'ritirato il'), change.at)
      if (change.placeholder) deps.workbook.appendRow(table.spec.name, rowValues(table, change.placeholder))
    })
    return { kind: 'done', view: viewAfterLinks(deps, target), mail: 'none' }
  })
}

// --- «Scrivi ai soci» (T5): solleciti, convocazioni, comunicazioni e l'apertura, con la stessa anteprima. Li usa
// chiunque entri nell'area. Il lavoro sta nelle proprietà dello script, il cuore in outbox.ts.

const graceOf = (sheet: Sheet) => ({
  members: sheet.members,
  payments: sheet.payments,
  graceUntil: sheet.settings.dues.graceUntil,
})

/** Le righe di «Invii»; nessuna se la scheda non c'è ancora. */
const dispatchRowsOf = (deps: OfficeDeps): DispatchRow[] =>
  deps.workbook.values(SOCI_SHEETS.dispatch.name) ? readDispatch(readTable(deps.workbook, SOCI_SHEETS.dispatch)) : []

function writeView(deps: OfficeDeps, sheet: Sheet, today: CalendarDate): OfficeWrite {
  const recipients = Object.fromEntries(
    SEND_KINDS.map((kind) => {
      const audience = audienceOf(kind, graceOf(sheet), today)
      return [kind, { mail: audience.mail.length, whatsApp: audience.whatsApp.length }]
    }),
  ) as OfficeWrite['recipients']
  return { openingEnabled: deps.openingEnabled === true, recipients, drafts: DRAFTS }
}

const recipientOf = (sheet: Sheet, number: string): WriteRecipient => ({
  number,
  name: fullName(sheet.members.find((member) => member.number === number)) || `socio n. ${number}`,
})

/** I numeri dei soci che l'invio raggiunge oggi, per mail o su WhatsApp: l'elenco rifatto come alla conferma. */
function listedNow(deps: OfficeDeps, sheet: Sheet, job: SendJob): Set<string> {
  const audience = audienceOf(job.sendKind, graceOf(sheet), todayOf(deps))
  return new Set([...audience.mail, ...audience.whatsApp].map((member) => member.number))
}

/** L'ultimo invio, per «Scrivi ai soci» e «Oggi»; null se non ce n'è, o se «Invii» non si legge. */
function sendingView(deps: OfficeDeps, sheet: Sheet): OfficeSending | null {
  const job = readJob(deps.state)
  if (!job) return null
  try {
    const rows = dispatchRowsOf(deps)
    const sent = sentNumbers(job, rows)
    const remaining = remainingOf(job, rows)
    // «Da sentire su WhatsApp» toglie chi è uscito dall'elenco dopo la conferma, come fa il lotto con le mail.
    const listed = listedNow(deps, sheet, job)
    const state: OfficeSending['state'] = job.stopped
      ? 'stopped'
      : !remaining.length
        ? 'done'
        : job.pausedBecause
          ? 'paused'
          : 'sending'
    return {
      sendKind: job.sendKind,
      ref: job.ref,
      subject: job.subject,
      startedOn: deps.toCalendarDate(new Date(job.startedAt)),
      sender: job.sender,
      total: job.recipients.length,
      sent: job.recipients.filter((number) => sent.has(number)).length,
      state,
      pausedBecause: state === 'paused' ? job.pausedBecause : '',
      failed: job.failed.map((number) => recipientOf(sheet, number)),
      skipped: job.skipped.map((number) => recipientOf(sheet, number)),
      whatsApp: job.whatsApp
        .filter((number) => listed.has(number))
        .map((number) => ({
          ...recipientOf(sheet, number),
          phone: sheet.members.find((member) => member.number === number)?.phone ?? '',
        })),
    }
  } catch (error) {
    if (error instanceof ContentError) return null
    throw error
  }
}

/**
 * «Messaggi»: chi segue i canali e le risposte pronte. Non ferma mai la pagina: una scheda che manca, o che non si
 * legge, va in `missing`, e i cinque tasti ci sono comunque.
 */
function messagesView(deps: OfficeDeps): OfficeMessages {
  const missing: string[] = []
  const read = <T>(spec: SheetSpec, reader: (table: Table) => T): T | null => {
    try {
      if (deps.workbook.values(spec.name)) return reader(readTable(deps.workbook, spec))
    } catch {
      // Una scheda che non si legge è come una che manca: «Messaggi» lo dice, e il resto della pagina va.
    }
    missing.push(spec.name)
    return null
  }
  const channels = read(SOCI_SHEETS.channels, readChannels) ?? []
  const answers =
    read(SOCI_SHEETS.answers, readAnswers) ??
    ANSWER_BUTTONS.map(({ tasto, kind }) => ({ button: tasto, kind, found: false, text: '', passTo: '', how: '' }))
  return { channels, answers, missing }
}

/** «4.230»: le migliaia col punto, come si scrivono in italiano. */
const thousands = (count: number) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/** La prima scadenza da fare, per data, il cui «cosa» comincia con «Convocazione dell'Assemblea». */
function convocationDeadline(deps: OfficeDeps): { id: string; what: string; date: CalendarDate } | null {
  if (!deps.content) return null
  try {
    const plain = (value: string) => value.trim().toLowerCase().replace(/’/g, "'")
    const found = readDeadlines(readTable(deps.content(), SHEETS.deadlines), deps.toCalendarDate, [])
      .filter((deadline) => !deadline.doneOn && plain(deadline.what).startsWith("convocazione dell'assemblea"))
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0]
    return found ? { id: found.id, what: found.what, date: found.dueOn } : null
  } catch (error) {
    if (error instanceof ContentError) return null
    throw error
  }
}

const OPENING_OFF = 'L’apertura non è ancora accesa: la accende chi cura la Bussola.'

type Draft = {
  kind: SendJob['sendKind']
  subject: string
  body: string
  assemblyDate: CalendarDate | ''
  ref: string
  audience: ReturnType<typeof audienceOf>
  check: string
}

/** I controlli del modulo, gli stessi all'anteprima e alla conferma; e l'impronta di ciò che l'anteprima ha mostrato. */
function checkDraft(deps: OfficeDeps, input: WriteDraft, sheet: Sheet, today: CalendarDate): Draft | InvalidField {
  const kind = SEND_KINDS.find((known) => known === input.sendKind)
  if (!kind) return invalid('sendKind', 'Scegli a chi scrivere.')
  if (kind === 'opening' && deps.openingEnabled !== true) return invalid('sendKind', OPENING_OFF)
  // Gli a capo dell'oggetto, incollati da un altro testo, diventano uno spazio: prima del limite e dell'impronta.
  const subject = written(input.subject).replace(/\s*[\r\n]+\s*/g, ' ')
  if (!subject) return invalid('subject', "Scrivi l'oggetto.")
  if (subject.length > SUBJECT_MAX)
    return invalid(
      'subject',
      `L'oggetto è troppo lungo: al massimo ${SUBJECT_MAX} caratteri, ora sono ${thousands(subject.length)}.`,
    )
  const body = written(input.body)
  if (!body) return invalid('body', 'Scrivi il testo della mail.')
  if (body.length > BODY_MAX)
    return invalid(
      'body',
      `Il testo è troppo lungo: al massimo ${thousands(BODY_MAX)} caratteri, ora sono ${thousands(body.length)}.`,
    )
  const placeholder = placeholderProblem(subject, body)
  if (placeholder) return invalid(placeholder.field, placeholder.message)
  let assemblyDate: CalendarDate | '' = ''
  if (kind === 'notice') {
    const date = written(input.assemblyDate)
    if (!isCalendarDate(date)) return invalid('assemblyDate', 'Scrivi il giorno dell’Assemblea.')
    if (date <= today) return invalid('assemblyDate', 'Il giorno dell’Assemblea deve venire dopo oggi.')
    assemblyDate = date
  }
  const ref = dispatchRef(kind, today, assemblyDate, sheet.settings.dues)
  const audience = audienceOf(kind, graceOf(sheet), today)
  const numbers = (members: readonly MemberRow[]) => members.map((member) => member.number)
  const check = deps.sha256Hex(
    JSON.stringify([kind, ref, subject, body, assemblyDate, numbers(audience.mail), numbers(audience.whatsApp)]),
  )
  return { kind, subject, body, assemblyDate, ref, audience, check }
}

/** Le mail che partono oggi, se la scorta di Google non basta per tutte; null se bastano o se Google non lo dice. */
function todayLimit(deps: OfficeDeps, count: number): number | null {
  const room = remainingMailQuota(deps) - MIN_MAIL_QUOTA
  if (!Number.isFinite(room)) return null
  return Math.max(0, room) < count ? Math.max(0, room) : null
}

/** Il lotto con le giunture della segreteria: le mail passano da `send`, così «Salute» le conta. */
const lotDeps = (deps: OfficeDeps): LotDeps => ({
  workbook: deps.workbook,
  content: deps.content,
  state: deps.state,
  toCalendarDate: deps.toCalendarDate,
  clock: deps.clock ?? (() => deps.now),
  send: (mail) => send(deps, mail),
  remainingMailQuota: () => remainingMailQuota(deps),
  kv: deps.kv,
  scope: deps.scope,
  sha256Hex: deps.sha256Hex,
  randomKey: deps.randomKey,
  openingEnabled: deps.openingEnabled === true,
  log: deps.log,
})

/** L'anteprima: non scrive niente. */
export function writePreview(deps: OfficeDeps, input: WriteDraft): WritePreviewResult {
  return guard((): WritePreviewResult => {
    const access = readAccessRows(deps)
    if (who(access, deps.email, input.person).kind !== 'ok') return noAccess(deps)
    const sheet = load(deps, access)
    const today = todayOf(deps)
    const draft = checkDraft(deps, input, sheet, today)
    if ('field' in draft) return draft
    const { kind, audience } = draft
    const first = audience.mail[0]
    const assembly = draft.assemblyDate
      ? (() => {
          const daysLeft = daysBetween(today, draft.assemblyDate)
          return { date: draft.assemblyDate, daysLeft, tooSoon: daysLeft < NOTICE_DAYS }
        })()
      : null
    return {
      kind: 'preview',
      sendKind: kind,
      count: audience.mail.length,
      recipients: audience.mail.map((member) => ({ number: member.number, name: fullName(member) })),
      subject: draft.subject,
      sample: first ? mailFor({ ...draft, sendKind: kind }, first, { dues: siteDues(sheet.settings) }).body : '',
      whatsApp: audience.whatsApp.map((member) => ({
        number: member.number,
        name: fullName(member),
        phone: member.phone,
      })),
      assembly,
      deadline: kind === 'notice' ? convocationDeadline(deps) : null,
      recent: recentSends(dispatchRowsOf(deps), kind, deps.now, deps.toCalendarDate),
      todayLimit: todayLimit(deps, audience.mail.length),
      missingIban: kind === 'reminder' && !siteDues(sheet.settings),
      check: draft.check,
    }
  })
}

const STALE = "I dati sono cambiati dall'anteprima. Rifai l'anteprima prima di mandare."
/** «18/11»: giorno e mese, senza zeri davanti, come nella pagina. */
const dayMonth = (date: CalendarDate) => {
  const [, month, day] = date.split('-').map(Number)
  return `${day}/${month}`
}
const IN_PROGRESS = 'C’è già un invio in corso: aspetta che finisca, o fermalo con «Ferma l’invio».'

/**
 * «Manda»: rifà tutti i controlli dell'anteprima, scrive il lavoro e manda subito il primo lotto. La stessa conferma
 * ripetuta vale una; se i dati sono cambiati dall'anteprima non scrive niente.
 */
export function writeSend(deps: OfficeDeps, input: WriteSendInput): WriteSendResult {
  return guard((): WriteSendResult => {
    const access = readAccessRows(deps)
    const found = who(access, deps.email, input.person)
    if (found.kind !== 'ok') return noAccess(deps)
    const done = (): WriteSendResult => ({
      kind: 'done',
      view: buildView(deps, load(deps, access), found.row, found.names),
      mail: 'none',
    })
    const key = written(input.key)
    if (!key) return { kind: 'error', message: 'Rifai l’anteprima prima di mandare.' }
    const repeated = (job: SendJob | null) => job?.key === key && job.check === written(input.check)
    const reused = (job: SendJob | null) => job?.key === key && job.check !== written(input.check)
    if (repeated(readJob(deps.state))) return done()
    if (reused(readJob(deps.state))) return { kind: 'stale', message: STALE }
    const sheet = load(deps, access)
    const today = todayOf(deps)
    const draft = checkDraft(deps, input, sheet, today)
    if ('field' in draft) return draft
    if (!draft.audience.mail.length && !draft.audience.whatsApp.length)
      return invalid('sendKind', 'Non c’è nessuno a cui scrivere: nessun socio è in questo elenco.')
    if (draft.check !== input.check) return { kind: 'stale', message: STALE }
    const recent = recentSends(dispatchRowsOf(deps), draft.kind, deps.now, deps.toCalendarDate)
    if (recent && input.again !== true)
      return {
        kind: 'error',
        message: `${draft.kind === 'opening' ? 'Un invio dei link' : 'Un invio come questo'} è già partito il ${dayMonth(recent.date)}: spunta la casella per mandarlo di nuovo.`,
      }
    laterTable(deps, SOCI_SHEETS.dispatch)
    if (draft.kind === 'opening') laterTable(deps, SOCI_SHEETS.links)
    const refused = deps.withLock((): string => {
      // Riletto dentro il lucchetto: due conferme insieme non fanno due invii.
      const current = readJob(deps.state)
      if (repeated(current)) return ''
      if (reused(current)) return STALE
      if (current && !current.stopped && !current.done) return IN_PROGRESS
      const job: SendJob = {
        key,
        check: draft.check,
        sendKind: draft.kind,
        ref: draft.ref,
        subject: draft.subject,
        body: draft.body,
        startedAt: (deps.clock ?? (() => deps.now))().toISOString(),
        sender: found.row.person,
        recipients: draft.audience.mail.map((member) => member.number),
        failed: [],
        skipped: [],
        unrecorded: [],
        whatsApp: draft.audience.whatsApp.map((member) => member.number),
        stopped: false,
        done: false,
        pausedBecause: '',
        deadlineId: draft.kind === 'notice' ? (convocationDeadline(deps)?.id ?? '') : '',
        deadlineDone: false,
      }
      saveJob(deps.state, job)
      runLot(lotDeps(deps), FIRST_LOT_MS)
      return ''
    })
    if (refused === STALE) return { kind: 'stale', message: STALE }
    if (refused) return { kind: 'error', message: refused }
    return done()
  })
}

/** Il socio di «Da sentire su WhatsApp» dell'ultimo invio; un errore per la pagina se non c'è. */
function whatsAppJob(deps: OfficeDeps, number: string): SendJob | InvalidField {
  const job = readJob(deps.state)
  if (!job || !job.whatsApp.includes(number))
    return invalid('member', `Il socio n. ${number} non è fra le persone da sentire su WhatsApp.`)
  return job
}

/**
 * «Copia il messaggio per WhatsApp», da «Da sentire su WhatsApp»: il testo per quel socio. Per l'apertura un link
 * nuovo, pubblicato subito, senza riga in «Invii»: la riga la scrive «Segna come scritto».
 */
export function writeWhatsApp(deps: OfficeDeps, input: MemberLinkInput): WhatsAppLinkResult {
  return guard((): WhatsAppLinkResult => {
    const target = linkTarget(deps, input)
    if ('kind' in target) return target
    const job = whatsAppJob(deps, target.member.number)
    if ('field' in job) return job
    const before = load(deps)
    if (!listedNow(deps, before, job).has(target.member.number))
      return {
        kind: 'error',
        message: "Questa persona non è più fra quelle a cui scrivere: dopo la conferma è uscita dall'elenco.",
      }
    let url: string | undefined
    if (job.sendKind === 'opening') {
      if (deps.openingEnabled !== true) return { kind: 'error', message: OPENING_OFF }
      const left = leftMessage(deps, target.member)
      if (left) return { kind: 'error', message: left }
      if (!deps.randomKey) throw new ContentError('Da qui i link non si creano: manca il generatore delle chiavi.')
      // Come nei lotti: prima l'impronta su KV, poi la riga in «Link personali». Se Cloudflare non risponde, il link non
      // nasce, e la segreteria non manda un link che non apre.
      url = deps.withLock(() => openingLinks(lotDeps(deps), [target.member], before.members)?.get(target.member.number))
      if (!url)
        return {
          kind: 'error',
          message: 'Il sito dei soci non risponde: il link non vale ancora. Riprova tra qualche minuto.',
        }
    }
    const sheet = load(deps)
    return {
      kind: 'message',
      text: whatsAppText(job, target.member, { dues: siteDues(sheet.settings), url }),
      view: buildView(deps, sheet, target.row, target.names),
    }
  })
}

/** «Segna come scritto»: la riga in «Invii» col canale WhatsApp, e il socio esce dall'elenco. Il doppio tocco no. */
export function writeMarked(deps: OfficeDeps, input: MemberLinkInput): ChangeResult {
  return viewAfter(deps, input.person, (row) =>
    deps.withLock(() => {
      const number = written(input.memberNumber)
      const job = whatsAppJob(deps, number)
      if ('field' in job) {
        const last = readJob(deps.state)
        return last && markedOnWhatsApp(last, dispatchRowsOf(deps), number) ? null : job
      }
      const table = laterTable(deps, SOCI_SHEETS.dispatch)
      const at = (deps.clock ?? (() => deps.now))()
      deps.workbook.appendRow(table.spec.name, rowValues(table, dispatchCells(job, number, 'whatsapp', at, row.person)))
      saveJob(deps.state, { ...job, whatsApp: job.whatsApp.filter((other) => other !== number) })
      return null
    }),
  )
}

/** «Ferma l'invio»: le mail che restano non partono più. L'elenco di WhatsApp resta, la scadenza no. */
export function writeStop(deps: OfficeDeps, input: { person: string }): ChangeResult {
  return viewAfter(deps, input.person, () =>
    deps.withLock(() => {
      const job = readJob(deps.state)
      if (!job || job.stopped || job.done)
        return { kind: 'error' as const, message: 'Non c’è nessun invio in corso da fermare.' }
      saveJob(deps.state, { ...job, stopped: true })
      return null
    }),
  )
}

/**
 * Il giro dei 10 minuti riprende l'invio in corso, se c'è: un lotto, dentro il lucchetto di `deps.withLock` (nel giro,
 * quello che il giro ha già preso). Restituisce la riga per il registro delle esecuzioni.
 */
export function resumeWriting(deps: OfficeDeps, budgetMs: number = CYCLE_LOT_MS): string {
  return deps.withLock(() => runLot(lotDeps(deps), budgetMs))
}
