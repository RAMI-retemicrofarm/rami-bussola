// La colla con Google: il Foglio, il Modulo, le proprietà dello script e il lucchetto, dietro le interfacce che il
// giro del motore usa (cycle.ts). Si prova girando il file unito in una vm di Node coi servizi finti (build.test.ts);
// con gli account veri, la prima volta si lancia `setupBussola` dall'editor.
import { bytesToHex, NONCE_SECONDS, normalizeEmail, type CalendarDate } from '@bussola/condiviso'
import { logAccessEdit, type Grid } from './access-log.ts'
import { bounceSummary, runBounceCheck, type BounceCheckDeps, type BounceMail } from './bounces.ts'
import {
  CALENDAR_NAME,
  calendarHealth,
  EVENT_TAG,
  REMINDER_DAYS,
  syncDeadlineCalendar,
  type DeadlineCalendar,
} from './calendar.ts'
import type { CleanupWorkbook, FormArchive } from './cleanup.ts'
import {
  AUDIENCE_CHOICES,
  ContentError,
  readDeadlines,
  readGroups,
  readTable,
  SHEETS,
  type SheetSpec,
  type Workbook,
} from './content.ts'
import { COMMITMENT_CHOICES } from './commitments.ts'
import { openTrace, type CycleTrace, type TraceStore } from './cycle-trace.ts'
import {
  runCycle,
  writeHealth,
  type CommitmentFormSource,
  type CycleDeps,
  type CycleReport,
  type FormSource,
  type HealthRow,
} from './cycle.ts'
import {
  answerFrom,
  BUSSOLA_URL,
  COMMITMENT_FORM,
  MEETING_FORM,
  missingQuestions,
  NO_COMMITMENT_ROW,
  parsePrefilledUrl,
  PREFILL_MARKERS,
  UPDATE_FORM,
  type FormResponse,
  type FormSpec,
  type Prefilled,
} from './form.ts'
import type { DoorCheckDeps, DoorDeps } from './door.ts'
import { runExports, type ExportStore } from './exports.ts'
import { cloudflareKv, type KvStore } from './kv.ts'
import { MANUAL_LIMITS } from './limits.ts'
import { CHANGE_FORMULAS, measureCells, MEASURES } from './measures.ts'
import {
  ACCESS_ROLES,
  ANSWER_BUTTONS,
  CHANNELS_START,
  DISPATCH_CHANNEL_WORDS,
  DISPATCH_KIND_WORDS,
  MEMBER_TYPE_WORDS,
  OFFICE_SETTINGS,
  PAYMENT_METHOD_WORDS,
  PAYMENT_STATUS_WORDS,
  PRIVACY_KINDS,
  SOCI_SHEETS,
} from './members.ts'
import { MIGRATION_SHEETS, runMigration } from './migration-run.ts'
import { runMonthly } from './monthly.ts'
import { DEFAULT_NOTICE_DAYS, runNotice } from './notice.ts'
import { resumeWriting, type OfficeDeps } from './office.ts'
import { CYCLE_LOT_MS, hasPendingJob } from './outbox.ts'
import type { Mail } from './receipt.ts'
import { requiredProperty } from './properties.ts'
import type { PublishState } from './publish.ts'
import type { RegisterStore } from './register.ts'
import { runSharingCheck, SHARING_PLACES, type SharedItem, type SharingReport } from './sharing.ts'
import { runSiteCheck, type SiteCheckDeps } from './site-check.ts'
import { closeUsageMonth } from './usage.ts'

const TIME_ZONE = 'Europe/Rome'
export const HANDLERS = {
  everyTenMinutes: 'everyTenMinutes',
  formSubmit: 'onUpdateFormSubmit',
  accessEdit: 'onAccessEdit',
  sharingCheck: 'checkOfficeSharing',
  meetingFormSubmit: 'onMeetingFormSubmit',
  commitmentFormSubmit: 'onCommitmentFormSubmit',
  contentEdit: 'onContentEdit',
  /** Il giro di una volta sola, un minuto dopo un cambio in «Referenti»: lo crea onContentEdit, non la preparazione. */
  referentsPublish: 'publishReferents',
  usage: 'closeUsage',
} as const

/** «15/11», «1.200», «12:30», «20 %», «vero»: il Foglio ne farebbe una data, un numero, un'ora o un sì. */
const LOOKS_LIKE_VALUE = /^[\d\s.,:/€%()-]*\d[\d\s.,:/€%()-]*$|^(?:true|false|vero|falso)$/i

/**
 * Il Foglio legge ciò che riceve come se lo scrivesse una persona: un testo che comincia con = + - @ diventerebbe una
 * formula, e una risposta come «15/11» una data. Si scrivono come testo, con l'apostrofo davanti. Le date AAAA-MM-GG
 * del motore, come la scadenza, restano date.
 */
export const cellValue = (value: unknown): unknown =>
  typeof value === 'string' &&
  (/^[=+\-@]/.test(value) || (LOOKS_LIKE_VALUE.test(value.trim()) && !/^\d{4}-\d{2}-\d{2}$/.test(value)))
    ? `'${value}`
    : value

export function spreadsheetWorkbook(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet): Workbook {
  const sheet = (name: string) => {
    const found = spreadsheet.getSheetByName(name)
    if (!found) throw new Error(`Manca la scheda «${name}».`)
    return found
  }
  return {
    values: (name) => spreadsheet.getSheetByName(name)?.getDataRange().getValues() ?? null,
    setCell: (name, row, column, value) =>
      void sheet(name)
        .getRange(row + 1, column + 1)
        .setValue(cellValue(value)),
    appendRow: (name, values) => void sheet(name).appendRow(values.map(cellValue)),
  }
}

/** Il Foglio per la pulizia (T8), che ne toglie delle righe. */
export function cleanupWorkbook(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet): CleanupWorkbook {
  return {
    ...spreadsheetWorkbook(spreadsheet),
    deleteRows(name, start, count) {
      const sheet = spreadsheet.getSheetByName(name)
      if (!sheet) throw new Error(`Manca la scheda «${name}».`)
      // Google non toglie tutte le righe non bloccate di una scheda: se se ne vanno tutte, ne resta una vuota in fondo.
      if (count >= sheet.getMaxRows() - sheet.getFrozenRows()) sheet.insertRowAfter(sheet.getMaxRows())
      sheet.deleteRows(start + 1, count)
      // Un errore di Google arriva qui, non alla prima lettura di dopo.
      SpreadsheetApp.flush()
    },
  }
}

/** Le risposte di un Modulo per la pulizia (T8); null se non è collegato. Il Modulo si apre solo quando serve. */
export function formArchive(formId: string | null): FormArchive | null {
  if (!formId) return null
  let opened: GoogleAppsScript.Forms.Form | undefined
  const form = () => (opened ??= FormApp.openById(formId))
  return {
    responses: () =>
      form()
        .getResponses()
        .map((response) => ({ id: response.getId(), submittedAt: new Date(response.getTimestamp().getTime()) })),
    remove: (id) => void form().deleteResponse(id),
  }
}

export function formSource<F extends string, P extends Prefilled>(
  form: GoogleAppsScript.Forms.Form,
  spec: FormSpec<F, P>,
): FormSource<Record<F, string>, P> {
  return {
    responsesSince: (since) =>
      (since ? form.getResponses(since) : form.getResponses()).map((response): FormResponse<Record<F, string>> => ({
        id: response.getId(),
        submittedAt: new Date(response.getTimestamp().getTime()),
        answer: answerFrom(
          spec,
          response.getItemResponses().map((item) => ({
            title: item.getItem().getTitle(),
            response: item.getResponse(),
          })),
        ),
      })),
    prefill() {
      const items = form.getItems()
      let response = form.createResponse()
      for (const field of spec.prefilled) {
        const title = spec.questions.find((question) => (question.field as string) === field)?.title
        const item = items.find((candidate) => candidate.getTitle() === title)
        if (!item) throw new Error(`Il Modulo «${spec.title}» è cambiato: manca la domanda «${title}».`)
        response = response.withItemResponse(item.asTextItem().createResponse(PREFILL_MARKERS[field]))
      }
      return parsePrefilledUrl(response.toPrefilledUrl(), spec)
    },
  }
}

/**
 * Il Modulo «Proponi un impegno»: le risposte come per gli altri Moduli; l'elenco a discesa delle righe «da scrivere»
 * si riscrive solo quando cambia, e senza righe ha la scelta che lo dice, perché Google ne vuole almeno una.
 */
export function commitmentFormSource(form: GoogleAppsScript.Forms.Form): CommitmentFormSource {
  const title = COMMITMENT_FORM.questions.find((question) => question.field === 'row')?.title
  return {
    responsesSince: formSource(form, COMMITMENT_FORM).responsesSince,
    setRowChoices(labels) {
      const item = form.getItems().find((candidate) => candidate.getTitle() === title)
      if (!item) throw new Error(`Il Modulo «${COMMITMENT_FORM.title}» è cambiato: manca la domanda «${title}».`)
      const list = item.asListItem()
      const values = labels.length ? labels : [NO_COMMITMENT_ROW]
      const current = list.getChoices().map((choice) => String(choice.getValue()))
      if (current.join('\n') !== values.join('\n')) list.setChoiceValues(values)
    },
    url: () => form.getPublishedUrl(),
  }
}

export function propertiesState(properties: GoogleAppsScript.Properties.Properties): PublishState {
  return { get: (name) => properties.getProperty(name), set: (name, value) => void properties.setProperty(name, value) }
}

/**
 * Le proprietà dello script per i segni dei giri (cycle-trace.ts), che oltre a leggere e scrivere tolgono ed elencano.
 * Il servizio si chiede a ogni chiamata, così un suo errore resta dentro il segno, che lo scrive nel registro e basta.
 */
function traceStore(): TraceStore {
  const properties = () => PropertiesService.getScriptProperties()
  return {
    get: (name) => properties().getProperty(name),
    set: (name, value) => void properties().setProperty(name, value),
    remove: (name) => void properties().deleteProperty(name),
    names: () => properties().getKeys(),
  }
}

/**
 * Dal rammendo del 7/12/2026: il segno di un'esecuzione partita a `started`. Dice il passo che comincia, così di un
 * giro che Google chiude a metà si sa dov'era; finché non comincia un passo non scrive niente, e aprirlo non può
 * fallire. Un contenuto sbagliato ferma il giro di proposito e ha già la sua riga in «Salute»: non conta come un giro
 * rimasto a metà.
 */
function cycleTrace(started: number): CycleTrace {
  return openTrace({
    store: traceStore(),
    started,
    // Basta che due esecuzioni partite nello stesso millisecondo non abbiano lo stesso nome: niente servizi di Google.
    id: Math.random().toString(36).slice(2, 10),
    now: () => Date.now(),
    log: (line) => console.log(line),
    expected: (error) => error instanceof ContentError,
  })
}

const sha256Hex = (text: string) =>
  bytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8))

const toCalendarDate = (instant: Date): CalendarDate => Utilities.formatDate(instant, TIME_ZONE, 'yyyy-MM-dd')

const toLocalTime = (instant: Date) => Utilities.formatDate(instant, TIME_ZONE, "yyyy-MM-dd'T'HH:mm")

/** 122 bit casuali (UUID v4), senza trattini. */
const randomKey = () => Utilities.getUuid().replace(/-/g, '')

/** Il KV della Bussola, con l'API di Cloudflare. */
function bussolaKv(): { kv: KvStore; scope: string } {
  const namespaceId = requiredProperty('CF_KV_NAMESPACE_ID')
  const kv = cloudflareKv(
    { accountId: requiredProperty('CF_ACCOUNT_ID'), namespaceId, apiToken: requiredProperty('CF_API_TOKEN') },
    (url, params) => UrlFetchApp.fetch(url, params),
  )
  return { kv, scope: namespaceId }
}

function cycleDeps(now: Date): CycleDeps {
  const properties = PropertiesService.getScriptProperties()
  const formId = properties.getProperty('UPDATE_FORM_ID')
  const meetingFormId = properties.getProperty('MEETING_FORM_ID')
  const commitmentFormId = properties.getProperty('COMMITMENT_FORM_ID')
  const sociId = properties.getProperty('SOCI_SHEET_ID')
  return {
    workbook: spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID'))),
    // Da T4 il giro pubblica anche i numeri dei soci, se il Foglio soci è collegato.
    soci: sociId ? spreadsheetWorkbook(SpreadsheetApp.openById(sociId)) : null,
    form: formId ? formSource(FormApp.openById(formId), UPDATE_FORM) : null,
    meetingForm: meetingFormId ? formSource(FormApp.openById(meetingFormId), MEETING_FORM) : null,
    commitmentForm: commitmentFormId ? commitmentFormSource(FormApp.openById(commitmentFormId)) : null,
    ...bussolaKv(),
    state: propertiesState(properties),
    sha256Hex,
    toCalendarDate,
    toLocalTime,
    randomKey,
    // Da T9: l'indirizzo /exec della pagina della segreteria, che il titolare mette a mano. Se manca il giro va
    // avanti e «Salute» lo dice: per questo non passa da `requiredProperty`.
    officePageUrl: properties.getProperty('OFFICE_PAGE_URL'),
    now,
  }
}

/**
 * Un giro alla volta: la risposta del Modulo e i 10 minuti possono arrivare insieme. Dal rammendo del 7/12/2026 il giro
 * tiene il segno del passo che sta facendo, dall'attesa del turno ai lavori di dopo, e lo toglie quando arriva in
 * fondo: un segno che resta, il giro dopo lo scrive nella riga «Giri del motore» di «Salute» (cycle-trace.ts). Qui
 * fuori si prende l'errore che arriva prima del lucchetto, e si richiude il segno di un giro che si è saltato o che
 * non è riuscito a toglierlo.
 *
 * Dal rammendo del 16/12/2026, con `beat` il giro lascia anche la sua partenza: lo chiede solo il trigger dei 10
 * minuti, l'unico che ha un'ora attesa. Il giro dopo, se da quella partenza è passato troppo, scrive in «Giri del
 * motore» che in mezzo ne manca uno: così si vede anche il giro che Google chiude prima che arrivi al primo segno.
 */
export function runPublication(beat = false): CycleReport | null {
  const started = Date.now()
  const trace = cycleTrace(started)
  try {
    return publishInTurn(started, trace, beat)
  } catch (error) {
    trace.failed(error)
    throw error
  } finally {
    trace.close()
  }
}

function publishInTurn(started: number, trace: CycleTrace, beat: boolean): CycleReport | null {
  trace.mark('l’attesa del turno')
  // Dopo il primo segno e prima del lucchetto: un giro che si salta perché il motore è occupato è partito lo stesso, e
  // di uno che si ferma mentre scrive il primo segno non resta né il segno né la partenza, così il giro dopo lo vede.
  if (beat) trace.beat()
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(60_000)) {
    console.log('Un altro giro è in corso da più di un minuto: questo si salta, ci pensa il prossimo.')
    return null
  }
  try {
    // I segni dei giri di prima si raccolgono subito, nel lucchetto: se anche questo giro si ferma, non si accumulano.
    trace.collect(Date.now())
    let report: CycleReport
    try {
      trace.mark('l’apertura dei Fogli e dei Moduli')
      report = runCycle({ ...cycleDeps(new Date()), trace })
    } catch (error) {
      // Il segno si ferma al passo dell'errore: i lavori di dopo non lo spostano.
      trace.failed(error)
      // Anche col giro in errore le mail tornate si cercano e l'invio ai soci va avanti, prima di lasciare il lucchetto.
      afterCycle(started, trace)
      throw error
    }
    console.log(
      JSON.stringify({
        responses: report.outcomes.map(({ response, outcome }) => ({ id: response.id, outcome })),
        published: report.published,
        violations: report.violations,
        warnings: report.warnings,
      }),
    )
    afterCycle(started, trace)
    return report
  } finally {
    // Il segno si toglie prima di lasciare il lucchetto: il giro che aspetta il turno non deve trovarlo, o direbbe
    // rimasto a metà un giro lento che è arrivato in fondo. Dopo un errore inatteso il segno resta: lo tiene `failed`.
    trace.close()
    lock.releaseLock()
  }
}

/**
 * Dopo il giro, nel suo lucchetto: le mail tornate indietro (T11a), il lotto dell'invio ai soci (T5) e, da T11b,
 * l'avviso ai referenti dei cantieri da aggiornare.
 */
function afterCycle(started: number, trace: CycleTrace): void {
  trace.mark('le mail tornate indietro')
  checkBouncedMail(started)
  trace.mark('l’invio ai soci')
  resumeSending(started)
  trace.mark('l’avviso ai referenti')
  remindReferents(started)
}

/**
 * Da T11b: l'avviso ai referenti, una volta al giorno dalle 9 di Roma (notice.ts). Spento finché chi cura la Bussola
 * non scrive «sì» nella proprietà NOTICE_ENABLED: allora conta e basta. Il Foglio contenuti si apre solo quando tocca.
 * Un errore qui non ferma mai il giro: va nel registro delle esecuzioni.
 */
function remindReferents(started: number): void {
  try {
    const properties = PropertiesService.getScriptProperties()
    const contentId = properties.getProperty('CONTENT_SHEET_ID')
    if (!contentId) return
    const now = new Date()
    let content: Workbook | undefined
    const workbook = () => (content ??= spreadsheetWorkbook(SpreadsheetApp.openById(contentId)))
    const outcome = runNotice({
      workbook,
      state: propertiesState(properties),
      now,
      toCalendarDate,
      toLocalTime,
      enabled: isSwitchedOn('NOTICE_ENABLED'),
      sendMail: sendServiceMail,
      remainingMailQuota: () => MailApp.getRemainingDailyQuota(),
      cycleStartedAt: new Date(started),
    })
    if (outcome.kind !== 'done') return
    writeHealth({ workbook: workbook(), now }, [outcome.row])
    console.log(outcome.line)
  } catch (error) {
    console.log(`L’avviso ai referenti non è partito: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Da T11a: Gmail per le mail tornate indietro, coi soli metodi che leggono (bounces.ts). Ogni metodo chiede a Gmail
 * solo quando serve: di un messaggio che non è un rimbalzo non si leggono né l'intestazione né il testo.
 */
const gmailBounces: BounceMail = {
  search: (query, maxThreads) =>
    GmailApp.getMessagesForThreads(GmailApp.search(query, 0, maxThreads)).map((thread) =>
      thread.map((message) => ({
        getId: () => message.getId(),
        getDate: () => new Date(message.getDate().getTime()),
        getFrom: () => message.getFrom(),
        getHeader: (name: string) => message.getHeader(name),
        getPlainBody: () => message.getPlainBody(),
      })),
    ),
}

function bounceDeps(sociId: string): BounceCheckDeps {
  return {
    mail: gmailBounces,
    soci: () => spreadsheetWorkbook(SpreadsheetApp.openById(sociId)),
    state: propertiesState(PropertiesService.getScriptProperties()),
    now: new Date(),
    toCalendarDate,
    sha256Hex,
  }
}

/**
 * Da T11a, dopo il giro e prima del lotto: le mail tornate indietro, al più una volta all'ora e solo se il giro non
 * ha già usato due minuti (bounces.ts). Gmail si legge soltanto: la scorta delle mail del giorno non cambia. Un errore
 * qui non ferma mai il giro: va nel registro delle esecuzioni, e si riprova un'ora dopo il tentativo, che il riassunto
 * segna anche quando non riesce.
 */
function checkBouncedMail(started: number): void {
  try {
    const sociId = PropertiesService.getScriptProperties().getProperty('SOCI_SHEET_ID')
    if (!sociId) return
    const outcome = runBounceCheck({ ...bounceDeps(sociId), cycleStartedAt: new Date(started) })
    if (outcome.kind === 'done' || outcome.kind === 'failed') console.log(bounceSummary(outcome))
  } catch (error) {
    console.log(
      `Le mail tornate indietro non si sono cercate: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * Da T11a, dall'editor (`checkBounces`): il controllo delle mail tornate subito, su tutti e 7 i giorni, nel lucchetto
 * del giro. Restituisce la riga per il registro, con le mail che Google lascia mandare prima e dopo: è la prova dal
 * vero che leggere Gmail non tocca la scorta. Niente indirizzi.
 */
export function checkBouncesNow(): string {
  const sociId = requiredProperty('SOCI_SHEET_ID')
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(60_000)) return 'Un giro è in corso da più di un minuto: riprova fra poco.'
  try {
    const before = MailApp.getRemainingDailyQuota()
    const outcome = runBounceCheck({ ...bounceDeps(sociId), force: true })
    return bounceSummary(outcome, { before, after: MailApp.getRemainingDailyQuota() })
  } finally {
    lock.releaseLock()
  }
}

/** Un'esecuzione di Apps Script dura al più 6 minuti: il lotto del giro finisce entro 5 dal via. */
const RUN_LIMIT_MS = 5 * 60_000

/**
 * Da T11b: la richiesta al sito come la fa un browser che non è entrato, senza seguire il rinvio. Il certificato lo
 * controlla UrlFetchApp: con uno che non vale lancia, e la riga lo dice. Di Google arriva l'intestazione «Location»
 * con le maiuscole che ha mandato il sito.
 */
const probeSite: SiteCheckDeps['probe'] = (url) => {
  const response = UrlFetchApp.fetch(url, { method: 'get', followRedirects: false, muteHttpExceptions: true })
  const headers = response.getHeaders() as Record<string, unknown>
  const name = Object.keys(headers).find((key) => key.toLowerCase() === 'location')
  return { status: response.getResponseCode(), location: name ? String(headers[name]) : '' }
}

/**
 * Da T11b, dopo il giro dei 10 minuti e fuori dal suo lucchetto: il sito, al più una volta all'ora (site-check.ts).
 * Una risposta che tarda non tiene fermo il motore né la pagina della segreteria; il lucchetto serve solo a scrivere
 * la riga. Un errore qui non ferma niente: va nel registro delle esecuzioni, e si riprova un'ora dopo.
 */
export function watchSite(started: number): void {
  // Il segno di questa parte (cycle-trace.ts) si scrive solo quando la prova si fa davvero, al più una volta all'ora.
  const trace = cycleTrace(started)
  try {
    const properties = PropertiesService.getScriptProperties()
    const contentId = properties.getProperty('CONTENT_SHEET_ID')
    if (!contentId) return
    const now = new Date()
    const outcome = runSiteCheck({
      url: BUSSOLA_URL,
      probe: (url) => {
        trace.mark('la prova del sito')
        return probeSite(url)
      },
      state: propertiesState(properties),
      now,
      cycleStartedAt: new Date(started),
    })
    if (outcome.kind !== 'done') return
    trace.mark('la riga del sito in «Salute»')
    const lock = LockService.getScriptLock()
    if (!lock.tryLock(30_000)) {
      console.log('Il motore è occupato: la riga del sito in «Salute» aspetta il controllo dopo.')
      return
    }
    try {
      writeHealth({ workbook: spreadsheetWorkbook(SpreadsheetApp.openById(contentId)), now }, [outcome.row])
    } finally {
      lock.releaseLock()
    }
  } catch (error) {
    console.log(`Il sito non si è controllato: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    trace.close()
  }
}

/**
 * Da T5, dopo il giro e dentro il suo stesso lucchetto: il lotto dell'invio ai soci in corso, se c'è. Le giunture
 * sono quelle della segreteria, con un `withLock` che non riprende il lucchetto (ce l'ha già il giro). Un errore qui
 * non ferma mai il giro: va nel registro delle esecuzioni, e il giro dopo riprova.
 */
function resumeSending(started: number): void {
  try {
    const properties = PropertiesService.getScriptProperties()
    if (!properties.getProperty('SOCI_SHEET_ID') || !hasPendingJob(propertiesState(properties))) return
    const budget = Math.min(CYCLE_LOT_MS, RUN_LIMIT_MS - (Date.now() - started))
    if (budget <= 0) return
    console.log(resumeWriting({ ...officeDeps(), withLock: (run) => run() }, budget))
  } catch (error) {
    console.log(`L’invio ai soci non è ripreso: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Il giro dopo un cambio in «Referenti» parte dopo un minuto: uno solo, anche per tante celle cambiate di fila. */
export const REFERENTS_DELAY_MS = 60_000

const referentsTriggers = () =>
  ScriptApp.getProjectTriggers().filter((trigger) => trigger.getHandlerFunction() === HANDLERS.referentsPublish)

/**
 * Il trigger onEdit del Foglio contenuti: un cambio nella scheda «Referenti» prepara un giro fra un minuto, così il
 * nome di chi ritira il consenso sparisce dal sito senza aspettare i 10 minuti. Se un giro è già in attesa, basta
 * quello. Le altre schede aspettano il trigger dei 10 minuti. Restituisce se ha preparato un giro.
 */
export function scheduleAfterContentEdit(e: GoogleAppsScript.Events.SheetsOnEdit): boolean {
  if (e.range.getSheet().getName() !== SHEETS.referents.name) return false
  if (referentsTriggers().length) return false
  ScriptApp.newTrigger(HANDLERS.referentsPublish).timeBased().after(REFERENTS_DELAY_MS).create()
  return true
}

/**
 * Il giro preparato da scheduleAfterContentEdit: prima cancella il suo trigger, che è di una volta sola, così un
 * cambio che arriva durante il giro ne prepara un altro; poi pubblica.
 */
export function publishAfterReferentsEdit(): CycleReport | null {
  for (const trigger of referentsTriggers()) ScriptApp.deleteTrigger(trigger)
  return runPublication()
}

/** Il primo del mese: l'uso del mese prima nella scheda «Uso», le impronte e il sale cancellati da KV. */
export function runUsageClose(): string[] {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(60_000)) return ['Il motore è occupato: ci riprovo domani.']
  try {
    const now = new Date()
    const { kv, scope } = bussolaKv()
    const workbook = spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID')))
    const properties = PropertiesService.getScriptProperties()
    const sociId = properties.getProperty('SOCI_SHEET_ID')
    const report = closeUsageMonth({
      kv,
      scope,
      workbook,
      state: propertiesState(properties),
      today: toCalendarDate(now),
      // 244 bit casuali: due UUID v4 di fila.
      randomSalt: () => randomKey() + randomKey(),
      // Da T9, per «su quante» dei soci.
      soci: sociId ? spreadsheetWorkbook(SpreadsheetApp.openById(sociId)) : null,
      toCalendarDate,
    })
    writeHealth({ workbook, now }, [report.health])
    return report.lines
  } finally {
    lock.releaseLock()
  }
}

function createForm<F extends string>(spec: FormSpec<F, Prefilled>): GoogleAppsScript.Forms.Form {
  const form = FormApp.create(spec.title)
    .setDescription(spec.description)
    .setConfirmationMessage(spec.confirmation)
    .setRequireLogin(false)
    .setCollectEmail(false)
    .setAllowResponseEdits(false)
    .setShowLinkToRespondAgain(false)
  for (const question of spec.questions) {
    const item =
      question.kind === 'choice'
        ? form.addMultipleChoiceItem().setChoiceValues([...(question.choices ?? [])])
        : question.kind === 'list'
          ? form.addListItem().setChoiceValues([...(question.choices ?? [])])
          : question.kind === 'date'
            ? form.addDateItem().setIncludesYear(true)
            : question.kind === 'time'
              ? form.addTimeItem()
              : question.kind === 'paragraph'
                ? form.addParagraphTextItem()
                : question.kind === 'email'
                  ? form.addTextItem().setValidation(FormApp.createTextValidation().requireTextIsEmail().build())
                  : question.check
                    ? form.addTextItem().setValidation(textCheck(question.check))
                    : form.addTextItem()
    item.setTitle(question.title).setHelpText(question.help).setRequired(question.required)
  }
  return form
}

/** Il controllo di una domanda di testo (form.ts, `check`): il messaggio, poi ciò che il testo deve contenere. */
function textCheck(check: { contains: string; message: string }): GoogleAppsScript.Forms.TextValidation {
  return FormApp.createTextValidation().setHelpText(check.message).requireTextContainsPattern(check.contains).build()
}

/**
 * Rammendo del 6/12/2026: in un Modulo creato prima, le domande con un controllo (form.ts, `check`) prendono il
 * controllo e l'aiuto di oggi. Google non dice quale controllo ha una domanda: l'aiuto fa da segno, e si cambia solo
 * dopo il controllo, così una preparazione rilanciata non tocca una domanda già a posto. Se Google dà un errore (un
 * controllo rifiutato, una domanda cambiata a mano in un altro tipo), la riga lo dice, l'aiuto resta quello di prima
 * perché la preparazione dopo riprovi, e questa va avanti col resto.
 */
function refreshChecks<F extends string>(
  form: GoogleAppsScript.Forms.Form,
  spec: FormSpec<F, Prefilled>,
  done: string[],
): void {
  for (const question of spec.questions) {
    if (!question.check) continue
    // Una domanda che manca la dice già `missingQuestions`.
    const item = form.getItems().find((candidate) => candidate.getTitle() === question.title)
    if (!item) continue
    try {
      const text = item.asTextItem()
      if (text.getHelpText() === question.help) continue
      text.setValidation(textCheck(question.check))
      text.setHelpText(question.help)
    } catch (error) {
      done.push(
        `Nel Modulo «${spec.title}» la domanda «${question.title}» non si è aggiornata ` +
          `(${error instanceof Error ? error.message : String(error)}): aiuto e controllo del link si rimettono alla ` +
          'prossima preparazione, da rilanciare dopo aver guardato l’errore. Il resto della preparazione va avanti.',
      )
      continue
    }
    done.push(`Nel Modulo «${spec.title}» la domanda «${question.title}» ha l’aiuto nuovo e il controllo del link.`)
  }
}

type Choice = { sheet: SheetSpec; column: string; values: string[] }

/** Le colonne a scelta: nelle schede nuove si sceglie da un elenco, e il motore legge solo queste parole. */
const CHOICES: Choice[] = [
  { sheet: SHEETS.projects, column: 'stato', values: ['avvio', 'in corso', 'in revisione', 'in chiusura', 'chiuso'] },
  {
    sheet: SHEETS.deadlines,
    column: 'tipo',
    values: ['bando', 'adempimento', 'fiscale', 'evento', 'Assemblea', 'misura'],
  },
  { sheet: SHEETS.resolutions, column: 'organo', values: ['Direttivo', 'Coordinamento', 'Assemblea'] },
  { sheet: SHEETS.issues, column: 'stato', values: ['aperta', 'chiusa'] },
  { sheet: SHEETS.groups, column: 'chat aperta ai soci', values: ['sì', 'no'] },
  { sheet: SHEETS.deadlines, column: 'visibile ai soci', values: ['sì', 'no'] },
  { sheet: SHEETS.meetings, column: 'visibile ai soci', values: ['sì', 'no'] },
  { sheet: SHEETS.links, column: 'chi lo può aprire', values: AUDIENCE_CHOICES },
  ...Object.entries(COMMITMENT_CHOICES).map(([column, values]) => ({
    sheet: SHEETS.commitments,
    column,
    values: [...values],
  })),
]

/** `at`: la colonna, da 1, quando non è quella dello spec (una colonna aggiunta in fondo a una scheda che c'era). */
function addChoices(
  sheet: GoogleAppsScript.Spreadsheet.Sheet,
  spec: SheetSpec,
  choices: readonly Choice[],
  at?: number,
) {
  for (const choice of choices) {
    if (choice.sheet !== spec) continue
    const rule = SpreadsheetApp.newDataValidation().requireValueInList(choice.values).build()
    const column = at ?? spec.columns.indexOf(choice.column) + 1
    sheet.getRange(2, column, sheet.getMaxRows() - 1, 1).setDataValidation(rule)
  }
}

/** Le colonne che una tappa dopo aggiunge a una scheda che c'è già: la preparazione le mette in fondo, vuote. */
const LATER_COLUMNS: readonly { sheet: SheetSpec; column: string }[] = [
  { sheet: SHEETS.groups, column: 'chat aperta ai soci' },
  { sheet: SHEETS.deadlines, column: 'visibile ai soci' },
  { sheet: SHEETS.commitments, column: 'chiuso il' },
  { sheet: SHEETS.usage, column: 'richieste' },
]

/** Le voci di «Impostazioni» nate dopo la prima preparazione, col valore di partenza. */
const LATER_SETTINGS: readonly [string, string | number][] = [
  ['link della segreteria', ''],
  ['compenso visibile ai soci', 'no'],
  // Da T11b: l'avviso ai referenti dei cantieri, prima dei 30 giorni di «fermo» (notice.ts).
  ['giorni di preavviso', DEFAULT_NOTICE_DAYS],
]

/** Su una scheda che c'è già: le colonne e le voci nate dopo, in fondo. Il resto non si tocca. */
function addLaterPieces(sheet: GoogleAppsScript.Spreadsheet.Sheet, spec: SheetSpec, done: string[]) {
  const values = sheet.getDataRange().getValues()
  const header = (values[0] ?? []).map((name) => String(name).trim().toLowerCase())
  for (const { column } of LATER_COLUMNS.filter((later) => later.sheet === spec)) {
    if (header.includes(column)) continue
    header.push(column)
    sheet.getRange(1, header.length).setValue(column)
    addChoices(
      sheet,
      spec,
      CHOICES.filter((choice) => choice.column === column),
      header.length,
    )
    done.push(`Scheda «${spec.name}»: aggiunta in fondo la colonna «${column}».`)
  }
  if (spec !== SHEETS.settings) return
  const voice = header.indexOf('voce')
  const written = values.slice(1).map((row) =>
    String(row[voice] ?? '')
      .trim()
      .toLowerCase(),
  )
  for (const [name, value] of LATER_SETTINGS) {
    if (written.includes(name)) continue
    sheet.appendRow([name, value])
    done.push(
      value === ''
        ? `Scheda «${spec.name}»: aggiunta la voce «${name}», da scrivere.`
        : `Scheda «${spec.name}»: aggiunta la voce «${name}», con ${value}.`,
    )
  }
}

/** Le dieci righe delle Misure, con la formula di «variazione»: la scheda la scrive poi chi conta. */
function fillMeasures(sheet: GoogleAppsScript.Spreadsheet.Sheet) {
  const { columns } = SHEETS.measures
  for (const measure of MEASURES) {
    const cells = measureCells(measure)
    sheet.appendRow(columns.map((name) => cells[name] ?? ''))
  }
  const column = columns.indexOf('variazione') + 1
  MEASURES.forEach((measure, i) => {
    const cell = sheet.getRange(i + 2, column).setFormulaR1C1(CHANGE_FORMULAS[measure.change])
    if (measure.change === 'relative') cell.setNumberFormat('0%')
  })
}

/**
 * Da T11b: le quattro righe dei controlli a mano, da scrivere ogni mese. Le celle sono di testo: «62.000» resta
 * sessantaduemila e «18/01/2027» resta quel giorno, qualunque sia la lingua del Foglio (limits.ts li legge così).
 */
function fillManualChecks(sheet: GoogleAppsScript.Spreadsheet.Sheet) {
  const { columns } = SHEETS.manualChecks
  for (const { label } of MANUAL_LIMITS) sheet.appendRow([label, ...columns.slice(1).map(() => '')])
  sheet.getRange(2, 1, sheet.getMaxRows() - 1, columns.length).setNumberFormat('@')
}

/**
 * Il Modulo che manca, accanto al Foglio, col suo id nelle proprietà; a uno che c'è rimette la descrizione e il
 * messaggio finale, se sono cambiati, e dal rammendo del 6/12/2026 l'aiuto e il controllo delle domande che ne hanno
 * uno (`refreshChecks`).
 */
function ensureForm<F extends string>(
  spec: FormSpec<F, Prefilled>,
  property: string,
  folder: () => GoogleAppsScript.Drive.Folder,
  done: string[],
): string {
  const properties = PropertiesService.getScriptProperties()
  const formId = properties.getProperty(property)
  if (!formId) {
    const form = createForm(spec)
    properties.setProperty(property, form.getId())
    DriveApp.getFileById(form.getId()).moveTo(folder())
    done.push(`Modulo «${spec.title}» creato, accanto al Foglio.`)
    return form.getId()
  }
  // Da T3 la descrizione ha il link all'informativa: il Modulo creato prima va aggiornato.
  const form = FormApp.openById(formId)
  if (form.getDescription() !== spec.description) {
    form.setDescription(spec.description)
    done.push(`Descrizione del Modulo «${spec.title}» aggiornata, col link all'informativa.`)
  }
  // Nel messaggio finale c'è l'indirizzo di «Torna alla Bussola» (form.ts): l'anteprima fino alla consegna, poi il
  // sito definitivo. Un Modulo creato prima va aggiornato.
  if (form.getConfirmationMessage() !== spec.confirmation) {
    form.setConfirmationMessage(spec.confirmation)
    done.push(`Messaggio finale del Modulo «${spec.title}» aggiornato.`)
  }
  refreshChecks(form, spec, done)
  const missing = missingQuestions(
    spec,
    form.getItems().map((item) => item.getTitle()),
  )
  if (missing.length)
    done.push(
      `Il Modulo «${spec.title}» non ha le domande ${missing.map((question) => `«${question.title}»`).join(', ')}: ` +
        'aggiungile a mano, con questi titoli, perché il motore legge le risposte dal titolo.',
    )
  return formId
}

/**
 * La preparazione, da lanciare dall'editor una volta: le schede che mancano nel Foglio contenuti, con le
 * intestazioni, le colonne a scelta, le dieci righe delle Misure e, da T11b, le quattro dei controlli a mano; nelle
 * schede che ci sono, le colonne e le voci nate dopo, in fondo; i Moduli «Aggiorna il cantiere», «Prossimo incontro» e
 * «Proponi un impegno», accanto al Foglio; i trigger. Si può rilanciare: non tocca ciò che c'è già.
 */
export function setup(): string[] {
  const done: string[] = []
  const spreadsheet = SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID'))
  for (const spec of Object.values(SHEETS)) {
    const existing = spreadsheet.getSheetByName(spec.name)
    if (existing) {
      addLaterPieces(existing, spec, done)
      continue
    }
    const sheet = spreadsheet.insertSheet(spec.name)
    sheet.appendRow([...spec.columns])
    sheet.setFrozenRows(1)
    done.push(`Scheda «${spec.name}» creata.`)
    if (spec === SHEETS.settings) {
      sheet.appendRow(['giorni per fermo', 30])
      for (const row of LATER_SETTINGS) sheet.appendRow([...row])
    }
    if (spec === SHEETS.measures) fillMeasures(sheet)
    if (spec === SHEETS.manualChecks) fillManualChecks(sheet)
    addChoices(sheet, spec, CHOICES)
  }

  const folder = () => DriveApp.getFileById(spreadsheet.getId()).getParents().next()
  const formId = ensureForm(UPDATE_FORM, 'UPDATE_FORM_ID', folder, done)
  const meetingFormId = ensureForm(MEETING_FORM, 'MEETING_FORM_ID', folder, done)
  const commitmentFormId = ensureForm(COMMITMENT_FORM, 'COMMITMENT_FORM_ID', folder, done)

  const handlers = ScriptApp.getProjectTriggers().map((trigger) => trigger.getHandlerFunction())
  if (!handlers.includes(HANDLERS.everyTenMinutes)) {
    ScriptApp.newTrigger(HANDLERS.everyTenMinutes).timeBased().everyMinutes(10).create()
    done.push('Trigger dei 10 minuti acceso.')
  }
  if (!handlers.includes(HANDLERS.formSubmit)) {
    ScriptApp.newTrigger(HANDLERS.formSubmit).forForm(formId).onFormSubmit().create()
    done.push('Trigger delle risposte del Modulo acceso.')
  }
  if (!handlers.includes(HANDLERS.meetingFormSubmit)) {
    ScriptApp.newTrigger(HANDLERS.meetingFormSubmit).forForm(meetingFormId).onFormSubmit().create()
    done.push('Trigger delle risposte del Modulo «Prossimo incontro» acceso.')
  }
  if (!handlers.includes(HANDLERS.commitmentFormSubmit)) {
    ScriptApp.newTrigger(HANDLERS.commitmentFormSubmit).forForm(commitmentFormId).onFormSubmit().create()
    done.push('Trigger delle risposte del Modulo «Proponi un impegno» acceso.')
  }
  if (!handlers.includes(HANDLERS.contentEdit)) {
    ScriptApp.newTrigger(HANDLERS.contentEdit).forSpreadsheet(spreadsheet.getId()).onEdit().create()
    done.push('Trigger dei cambi di «Referenti» acceso.')
  }
  if (!handlers.includes(HANDLERS.usage)) {
    ScriptApp.newTrigger(HANDLERS.usage).timeBased().everyDays(1).atHour(1).create()
    done.push('Conteggio dell’uso di ogni notte acceso: chiude il mese il primo.')
  }
  return done.length ? done : ['Era già tutto pronto.']
}

// La segreteria (ADR 0002): il Foglio «Bussola · soci», la pagina, il «Registro di Accessi» e il controllo delle
// condivisioni. Il Foglio soci è un file a parte: la proprietà SOCI_SHEET_ID.

const formatInstant = (instant: Date) => Utilities.formatDate(instant, TIME_ZONE, 'dd/MM/yyyy HH:mm')

/**
 * Un interruttore del titolare, nelle proprietà dello script: spento se manca. Lo scrive a mano: «sì», «si», «Sì» o
 * «SI», con gli spazi, valgono tutti.
 */
const isSwitchedOn = (name: string): boolean =>
  ['sì', 'si'].includes((PropertiesService.getScriptProperties().getProperty(name) ?? '').trim().toLowerCase())

/** KV per i numeri dei soci; null se le proprietà di Cloudflare mancano: si registra anche senza vetrina. */
function optionalKv(): { kv: KvStore | null; scope: string } {
  try {
    return bussolaKv()
  } catch {
    return { kv: null, scope: '' }
  }
}

/** Una cartella dentro «Bussola»: quella della proprietà, o una nuova accanto al Foglio soci, ricordata. */
function bussolaSubfolder(sociId: string, name: string, property: string): GoogleAppsScript.Drive.Folder {
  const properties = PropertiesService.getScriptProperties()
  const saved = properties.getProperty(property)
  if (saved) return DriveApp.getFolderById(saved)
  const parent = DriveApp.getFileById(sociId).getParents().next()
  const folder = parent.createFolder(name)
  properties.setProperty(property, folder.getId())
  return folder
}

/**
 * Il Drive per il libro soci: un Foglio nuovo nella cartella «Libro soci», con la scheda protetta (la modifica solo
 * l'account della Bussola) e senza che chi lo legge possa condividerlo. Restituisce il link.
 */
export function driveRegisterStore(sociId: string): RegisterStore {
  return {
    save(name, rows) {
      const spreadsheet = SpreadsheetApp.create(name)
      const sheet = spreadsheet.getSheets()[0] ?? spreadsheet.insertSheet()
      sheet.setName('Libro soci')
      const width = Math.max(1, ...rows.map((row) => row.length))
      if (rows.length)
        sheet
          .getRange(1, 1, rows.length, width)
          .setValues(rows.map((row) => [...row, ...Array(width - row.length).fill('')]))
      sheet.setFrozenRows(1)
      const protection = sheet.protect().setDescription('Il libro soci di questo giorno: in sola lettura.')
      protection.addEditor(Session.getEffectiveUser().getEmail())
      protection.removeEditors(protection.getEditors())
      if (protection.canDomainEdit()) protection.setDomainEdit(false)
      const file = DriveApp.getFileById(spreadsheet.getId())
      file.setShareableByEditors(false)
      file.moveTo(bussolaSubfolder(sociId, 'Libro soci', 'LIBRO_SOCI_FOLDER_ID'))
      return spreadsheet.getUrl()
    },
  }
}

/**
 * Il Drive per le esportazioni (T8): le cartelle dei mesi dentro «Esportazioni», che chi le legge non può condividere.
 * Drive si apre solo quando c'è da fare, e una cartella si ritrova da `folders`, che si chiede sempre per prima.
 */
export function driveExportStore(sociId: string): ExportStore {
  const known = new Map<string, GoogleAppsScript.Drive.Folder>()
  const root = () => {
    const found = bussolaSubfolder(sociId, 'Esportazioni', 'ESPORTAZIONI_FOLDER_ID')
    // Buttata a mano: dentro il cestino i file sparirebbero con lei.
    if (found.isTrashed())
      throw new Error('La cartella «Esportazioni» è nel cestino di Drive: rimettila dentro «Bussola».')
    return found
  }
  const folder = (name: string) => {
    const found = known.get(name)
    if (!found) throw new Error(`Nella cartella «Esportazioni» del Drive non c’è «${name}».`)
    return found
  }
  return {
    folders() {
      const all = root().getFolders()
      while (all.hasNext()) {
        const found = all.next()
        if (!found.isTrashed()) known.set(found.getName(), found)
      }
      return [...known.keys()]
    },
    create: (name) => void known.set(name, root().createFolder(name).setShareableByEditors(false)),
    files(name) {
      const names: string[] = []
      const all = folder(name).getFiles()
      while (all.hasNext()) {
        const found = all.next()
        if (!found.isTrashed()) names.push(found.getName())
      }
      return names
    },
    write: (name, file) => void folder(name).createFile(file.name, file.content, file.type),
    rename(name, next) {
      known.set(next, folder(name).setName(next))
      known.delete(name)
    },
    trash(name) {
      folder(name).setTrashed(true)
      known.delete(name)
    },
  }
}

/** Il Foglio contenuti, per le scadenze e «Salute» della segreteria; null se la proprietà manca. */
function optionalContent(): (() => Workbook) | null {
  const contentId = PropertiesService.getScriptProperties().getProperty('CONTENT_SHEET_ID')
  return contentId ? () => spreadsheetWorkbook(SpreadsheetApp.openById(contentId)) : null
}

/** Una mail di servizio, con MailApp: dall'account della Bussola, col «rispondi a» della segreteria. */
function sendServiceMail(mail: Mail): void {
  MailApp.sendEmail({
    to: mail.to,
    // Da T10 la segreteria in copia alle candidature: le altre mail non hanno copia.
    ...(mail.cc ? { cc: mail.cc } : {}),
    subject: mail.subject,
    body: mail.body,
    name: mail.name,
    replyTo: mail.replyTo,
    // Solo le mail con un link hanno il tasto (T9): le altre restano di solo testo.
    ...(mail.htmlBody ? { htmlBody: mail.htmlBody } : {}),
  })
}

/**
 * Le giunture della pagina della segreteria, coi servizi veri. KV serve solo ai numeri dei soci della Riservata, e se
 * non risponde non ferma niente: si registra anche con la vetrina ferma.
 */
export function officeDeps(): OfficeDeps {
  const sociId = requiredProperty('SOCI_SHEET_ID')
  return {
    workbook: spreadsheetWorkbook(SpreadsheetApp.openById(sociId)),
    content: optionalContent(),
    email: Session.getActiveUser().getEmail(),
    now: new Date(),
    toCalendarDate,
    formatInstant,
    withLock(run) {
      // Lo stesso lucchetto della pubblicazione: un giro dura pochi secondi, e si aspetta.
      const lock = LockService.getScriptLock()
      if (!lock.tryLock(30_000))
        throw new ContentError('Il motore è occupato da più di 30 secondi. Riprova: se c’era già, non si duplica.')
      try {
        const result = run()
        // Chi prende il lucchetto dopo deve leggere la riga nuova.
        SpreadsheetApp.flush()
        return result
      } finally {
        lock.releaseLock()
      }
    },
    sendMail: sendServiceMail,
    state: propertiesState(PropertiesService.getScriptProperties()),
    ...optionalKv(),
    sha256Hex,
    registerStore: driveRegisterStore(sociId),
    // Da T9, per i link personali: le estrazioni della chiave, e le mail che Google lascia ancora mandare oggi.
    randomKey,
    remainingMailQuota: () => MailApp.getRemainingDailyQuota(),
    // Da T5: l'apertura in «Scrivi ai soci» la accende il titolare con la proprietà OPENING_ENABLED (T11a); l'ora
    // vera per i lotti.
    openingEnabled: isSwitchedOn('OPENING_ENABLED'),
    // Da T8: la stessa proprietà che legge la pulizia di notte, per dire in «Oggi» se è accesa.
    cleanupEnabled: isSwitchedOn('CLEANUP_ENABLED'),
    clock: () => new Date(),
    log: (line) => console.log(line),
  }
}

/** Il calendario «Scadenze RAMI», con CalendarApp: lo crea la prima volta. Le date sono giorni di Roma. */
function deadlineCalendar(): DeadlineCalendar {
  const calendar =
    CalendarApp.getCalendarsByName(CALENDAR_NAME)[0] ??
    CalendarApp.createCalendar(CALENDAR_NAME, { timeZone: TIME_ZONE })
  const asDate = (date: CalendarDate) => new Date(`${date}T00:00:00`)
  const now = Date.now()
  const year = 365 * 86_400_000
  return {
    events: () =>
      calendar
        .getEvents(new Date(now - year), new Date(now + 3 * year))
        .filter((event) => event.getTag(EVENT_TAG))
        .map((event) => ({
          id: event.getId(),
          deadlineId: event.getTag(EVENT_TAG),
          title: event.getTitle(),
          date: toCalendarDate(new Date(event.getAllDayStartDate().getTime())),
        })),
    create(deadlineId, title, date) {
      const event = calendar.createAllDayEvent(title, asDate(date))
      event.setTag(EVENT_TAG, deadlineId)
      // L'avviso 7 giorni prima, come finestra sul telefono: nessuna mail di promemoria.
      event.removeAllReminders()
      event.addPopupReminder(REMINDER_DAYS * 24 * 60)
    },
    update(id, title, date) {
      const event = calendar.getEventById(id)
      if (!event) return
      event.setTitle(title)
      event.setAllDayDate(asDate(date))
    },
    remove(id) {
      calendar.getEventById(id)?.deleteEvent()
    },
  }
}

/**
 * Ogni notte il calendario «Scadenze RAMI» dice ciò che dice la scheda «Scadenze»; un errore non ferma il resto. Da
 * T11b com'è andata si dice anche in «Salute», con la sua riga, scritta nel lucchetto del motore: prima restava solo
 * nel registro delle esecuzioni, che nessuno guarda. Se il Foglio contenuti non si apre, resta lì.
 */
export function runCalendarSync(): string[] {
  const problem = (error: unknown) => (error instanceof Error ? error.message : String(error))
  let content: Workbook
  try {
    content = spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID')))
  } catch (error) {
    return [`Calendario «${CALENDAR_NAME}» non allineato: ${problem(error)}`]
  }
  let line: string
  let row: HealthRow
  try {
    const groups = readGroups(readTable(content, SHEETS.groups))
    const deadlines = readDeadlines(
      readTable(content, SHEETS.deadlines),
      toCalendarDate,
      [],
      groups.map((group) => group.name),
    )
    const counts = syncDeadlineCalendar(deadlines, deadlineCalendar())
    line = `Calendario «${CALENDAR_NAME}»: ${counts.created} eventi creati, ${counts.updated} aggiornati, ${counts.removed} tolti.`
    row = calendarHealth(counts)
  } catch (error) {
    line = `Calendario «${CALENDAR_NAME}» non allineato: ${problem(error)}`
    row = calendarHealth({ error: problem(error) })
  }
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(60_000))
    return [line, 'Il motore è occupato: la riga del calendario in «Salute» aspetta domani notte.']
  try {
    writeHealth({ workbook: content, now: new Date() }, [row])
    return [line]
  } catch (error) {
    return [line, `La riga del calendario in «Salute» non si è scritta: ${problem(error)}`]
  } finally {
    lock.releaseLock()
  }
}

/**
 * L'automatismo mensile della segreteria, dal trigger di ogni notte (monthly.ts): la scadenza «misura» del mese nel
 * Foglio contenuti, il libro soci nel Drive e, da T8, la pulizia dei dati scaduti, che conta e non toglie niente finché
 * il titolare non mette CLEANUP_ENABLED a «sì». Senza il Foglio soci collegato non fa niente.
 */
export function runMonthlyTasks(): string[] {
  const properties = PropertiesService.getScriptProperties()
  const sociId = properties.getProperty('SOCI_SHEET_ID')
  if (!sociId) return []
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(60_000)) return ['Il motore è occupato: l’automatismo mensile riprova domani notte.']
  try {
    const shared = {
      content: cleanupWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID'))),
      soci: cleanupWorkbook(SpreadsheetApp.openById(sociId)),
      state: propertiesState(properties),
      today: toCalendarDate(new Date()),
      toCalendarDate,
    }
    const { lines } = runMonthly({
      ...shared,
      store: driveRegisterStore(sociId),
      cleanup: {
        ...shared,
        forms: {
          updates: formArchive(properties.getProperty('UPDATE_FORM_ID')),
          meetings: formArchive(properties.getProperty('MEETING_FORM_ID')),
          commitments: formArchive(properties.getProperty('COMMITMENT_FORM_ID')),
        },
        enabled: isSwitchedOn('CLEANUP_ENABLED'),
      },
    })
    // Chi prende il lucchetto dopo deve leggere le righe come sono adesso.
    SpreadsheetApp.flush()
    return lines
  } finally {
    lock.releaseLock()
  }
}

/**
 * Le esportazioni di ogni mese (exports.ts), l'ultimo lavoro della notte: prendono il tempo che resta, e se non basta
 * riprendono la notte dopo. La cartella sta accanto al Foglio soci, dentro «Bussola»: senza, non c'è dove metterla.
 */
export function runMonthlyExports(started: number): string[] {
  const properties = PropertiesService.getScriptProperties()
  const sociId = properties.getProperty('SOCI_SHEET_ID')
  if (!sociId) return []
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(60_000)) return ['Il motore è occupato: le esportazioni riprovano domani notte.']
  try {
    const now = new Date()
    const workbook = spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID')))
    const { health, lines } = runExports({
      content: workbook,
      kv: bussolaKv().kv,
      store: driveExportStore(sociId),
      state: propertiesState(properties),
      today: toCalendarDate(now),
      toCalendarDate,
      toLocalTime,
      hasTime: () => Date.now() - started < RUN_LIMIT_MS,
    })
    writeHealth({ workbook, now }, [health])
    return lines
  } finally {
    lock.releaseLock()
  }
}

const gridOf = (sheet: GoogleAppsScript.Spreadsheet.Sheet): Grid => ({
  rows: sheet.getMaxRows(),
  columns: sheet.getMaxColumns(),
})

/**
 * Il trigger installabile onEdit del Foglio soci: scrive i cambi di «Accessi» nel registro. Le celle si leggono dal
 * Foglio, già cambiato, e «Accessi» com'era dalle proprietà dello script (access-log.ts).
 */
export function recordAccessEdit(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  const { range } = e
  const sheet = range.getSheet()
  // Il trigger scatta per ogni scheda del Foglio soci: per le altre non si fa aspettare nessuno.
  if (sheet.getName() !== SOCI_SHEETS.access.name) return
  const when = new Date()
  // Un cambio alla volta: due cambi vicini partono insieme, e ognuno deve trovare ciò che l'altro ha ricordato. Se il
  // motore è occupato da più di mezzo minuto il cambio si scrive lo stesso: il registro sa quando non fidarsi di ciò
  // che ricorda.
  const lock = LockService.getScriptLock()
  const locked = lock.tryLock(30_000)
  try {
    logAccessEdit(spreadsheetWorkbook(e.source), propertiesState(PropertiesService.getScriptProperties()), {
      sheet: sheet.getName(),
      cells: range.getA1Notation(),
      row: range.getRow() - 1,
      column: range.getColumn() - 1,
      rows: range.getNumRows(),
      columns: range.getNumColumns(),
      oldValue: e.oldValue,
      value: e.value,
      user: e.user ? e.user.getEmail() : '',
      when,
      grid: gridOf(sheet),
    })
    // La riga dev'essere nel Foglio prima di lasciare il lucchetto: il cambio dopo conta le righe del registro.
    SpreadsheetApp.flush()
  } finally {
    if (locked) lock.releaseLock()
  }
}

type DriveItem = GoogleAppsScript.Drive.File | GoogleAppsScript.Drive.Folder

function sharedItem(where: string, item: DriveItem): SharedItem {
  const emails = (users: GoogleAppsScript.Drive.User[]) => users.map((user) => user.getEmail())
  return {
    where,
    editors: emails(item.getEditors()),
    viewers: emails(item.getViewers()),
    access: String(item.getSharingAccess()),
    permission: String(item.getSharingPermission()),
  }
}

/** Il controllo di ogni giorno: Foglio soci, la sua cartella «Bussola» e, se ci sono, «Libro soci» e «Esportazioni». */
export function runOfficeSharingCheck(): SharingReport {
  const properties = PropertiesService.getScriptProperties()
  const sociId = requiredProperty('SOCI_SHEET_ID')
  const file = DriveApp.getFileById(sociId)
  const libroId = properties.getProperty('LIBRO_SOCI_FOLDER_ID')
  const exportsId = properties.getProperty('ESPORTAZIONI_FOLDER_ID')
  const spreadsheet = SpreadsheetApp.openById(sociId)
  const access = spreadsheet.getSheetByName(SOCI_SHEETS.access.name)
  return runSharingCheck({
    soci: spreadsheetWorkbook(spreadsheet),
    // Senza «Accessi» il controllo si ferma da sé, con l'errore che lo dice.
    accessGrid: access ? gridOf(access) : { rows: 0, columns: 0 },
    content: () => spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID'))),
    owner: Session.getEffectiveUser().getEmail(),
    sociSheet: sharedItem(SHARING_PLACES.sociSheet, file),
    bussolaFolder: sharedItem(SHARING_PLACES.bussolaFolder, file.getParents().next()),
    libroFolder: libroId ? sharedItem(SHARING_PLACES.libroFolder, DriveApp.getFolderById(libroId)) : null,
    exportsFolder: exportsId ? sharedItem(SHARING_PLACES.exportsFolder, DriveApp.getFolderById(exportsId)) : null,
    state: propertiesState(properties),
    today: toCalendarDate(new Date()),
  })
}

const YES_NO = ['sì', 'no']

/** Le colonne a scelta del Foglio soci. */
const SOCI_CHOICES: Choice[] = [
  { sheet: SOCI_SHEETS.members, column: 'tipo', values: Object.values(MEMBER_TYPE_WORDS) },
  { sheet: SOCI_SHEETS.payments, column: 'modo', values: Object.values(PAYMENT_METHOD_WORDS) },
  { sheet: SOCI_SHEETS.payments, column: 'stato', values: Object.values(PAYMENT_STATUS_WORDS) },
  { sheet: SOCI_SHEETS.access, column: 'ruolo', values: [...ACCESS_ROLES] },
  { sheet: SOCI_SHEETS.access, column: "entra nell'area", values: YES_NO },
  { sheet: SOCI_SHEETS.access, column: 'può registrare pagamenti', values: YES_NO },
  { sheet: SOCI_SHEETS.access, column: 'può confermare pagamenti', values: YES_NO },
  { sheet: SOCI_SHEETS.privacyLog, column: 'tipo', values: [...PRIVACY_KINDS] },
  { sheet: SOCI_SHEETS.dispatch, column: 'tipo', values: Object.values(DISPATCH_KIND_WORDS) },
  { sheet: SOCI_SHEETS.dispatch, column: 'canale', values: Object.values(DISPATCH_CHANNEL_WORDS) },
]

const READER_NOTE = 'chi cura la Bussola: scrivi la sua mail'

/**
 * La preparazione del Foglio soci, da lanciare dall'editor con l'account della Bussola (ADR 0004): le schede che
 * mancano, con le intestazioni, le colonne a scelta e le impostazioni di partenza; il «Registro di Accessi» protetto,
 * che modificano solo il proprietario e l'account della Bussola; i due trigger, che girano come chi li crea. Si può
 * rilanciare: non tocca ciò che c'è già. Se il Foglio non è dell'account della Bussola, la prima riga lo dice.
 */
export function setupSociSheet(): string[] {
  const done: string[] = []
  const spreadsheetId = requiredProperty('SOCI_SHEET_ID')
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId)
  const me = Session.getEffectiveUser().getEmail()
  // Il registro e la proprietà del Foglio devono stare con l'account dei trigger. In un Drive condiviso il proprietario
  // non c'è: niente avviso.
  const owner = DriveApp.getFileById(spreadsheetId).getOwner()?.getEmail() ?? ''
  const warnings =
    owner && normalizeEmail(owner) !== normalizeEmail(me)
      ? [
          `Attenzione: il Foglio soci è di ${owner}, non dell’account della Bussola (${me}). Spostane la proprietà, ` +
            'poi rilancia setupSoci.',
        ]
      : []
  for (const spec of Object.values(SOCI_SHEETS)) {
    if (spreadsheet.getSheetByName(spec.name)) continue
    const sheet = spreadsheet.insertSheet(spec.name)
    sheet.appendRow([...spec.columns])
    sheet.setFrozenRows(1)
    done.push(`Scheda «${spec.name}» creata.`)
    if (spec === SOCI_SHEETS.settings)
      for (const { voce, partenza } of Object.values(OFFICE_SETTINGS))
        // «15/10» resta testo: il Foglio ne farebbe una data dell'anno in corso.
        sheet.appendRow([voce, cellValue(partenza), voce === OFFICE_SETTINGS.reader.voce ? READER_NOTE : ''])
    // Da T5: le righe di partenza di «Canali» e «Risposte pronte», che la segreteria cambia nel Foglio.
    if (spec === SOCI_SHEETS.channels)
      for (const { canale, persona, sostituto } of CHANNELS_START) sheet.appendRow([canale, persona, sostituto])
    if (spec === SOCI_SHEETS.answers)
      for (const answer of ANSWER_BUTTONS)
        sheet.appendRow([answer.tasto, answer.testo, answer['a chi passare'], answer.come].map(cellValue))
    addChoices(sheet, spec, SOCI_CHOICES)
  }

  const log = spreadsheet.getSheetByName(SOCI_SHEETS.accessLog.name)
  if (log && !log.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
    const protection = log.protect().setDescription('Lo scrive solo il motore, con l’account della Bussola.')
    // Prima l'account dei trigger, come nell'esempio di Apps Script: se il Foglio non è suo, togliendo tutti gli
    // editori il trigger non scriverebbe più il registro.
    protection.addEditor(me)
    protection.removeEditors(protection.getEditors())
    if (protection.canDomainEdit()) protection.setDomainEdit(false)
    done.push(
      `Scheda «${SOCI_SHEETS.accessLog.name}» protetta: la modificano solo il proprietario e l’account della Bussola.`,
    )
  }

  const handlers = ScriptApp.getProjectTriggers().map((trigger) => trigger.getHandlerFunction())
  if (!handlers.includes(HANDLERS.accessEdit)) {
    ScriptApp.newTrigger(HANDLERS.accessEdit).forSpreadsheet(spreadsheet.getId()).onEdit().create()
    done.push('Trigger del «Registro di Accessi» acceso.')
  }
  if (!handlers.includes(HANDLERS.sharingCheck)) {
    ScriptApp.newTrigger(HANDLERS.sharingCheck).timeBased().everyDays(1).atHour(6).create()
    done.push('Controllo delle condivisioni di ogni giorno acceso.')
  }
  return [...warnings, ...(done.length ? done : ['Era già tutto pronto.'])]
}

/**
 * La migrazione del libro soci (T3), dall'editor, con lo stesso lucchetto della segreteria: nessuno registra mentre si
 * scrive. Il resoconto va nella scheda «Migrazione», rifatto da capo a ogni lancio, per leggerlo col segretario.
 */
export function migrationRun(write: boolean): string[] {
  const spreadsheet = SpreadsheetApp.openById(requiredProperty('SOCI_SHEET_ID'))
  const now = new Date()
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(30_000)) return ['Il motore è occupato: riprova fra un minuto.']
  try {
    const lines = runMigration(spreadsheetWorkbook(spreadsheet), { today: toCalendarDate(now), toCalendarDate, write })
    const report =
      spreadsheet.getSheetByName(MIGRATION_SHEETS.report) ?? spreadsheet.insertSheet(MIGRATION_SHEETS.report)
    report.clear()
    report.appendRow([`${write ? 'Migrazione' : 'Prova'} del ${formatInstant(now)}`])
    for (const line of lines) report.appendRow([cellValue(line)])
    SpreadsheetApp.flush()
    return lines
  } finally {
    lock.releaseLock()
  }
}

// La porta di servizio dei soci (ADR 0003, T9): un progetto a parte, con le sue proprietà dello script (gli stessi nomi
// del motore) e il suo lucchetto, e lo stesso account del motore: le mail escono dalla stessa scorta di Google.

/** HMAC-SHA256 in esadecimale. UTF-8 va detto: la vetrina firma in UTF-8, e il contenuto può avere accenti. */
const hmacHex = (secret: string, text: string) =>
  bytesToHex(Utilities.computeHmacSha256Signature(text, secret, Utilities.Charset.UTF_8))

/**
 * Il lucchetto della porta: un'esecuzione alla volta, per i limiti sulle righe di «Invii». Se non lo prende in tempo non
 * lancia: lo dice, e chi lo chiede scrive nel registro un testo suo.
 */
function withDoorLock<T>(run: () => T, waitMs: number): { locked: true; value: T } | { locked: false } {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(waitMs)) return { locked: false }
  try {
    return { locked: true, value: run() }
  } finally {
    lock.releaseLock()
  }
}

const NONCE_PREFIX = 'porta:nonce:'
const COUNTER_PREFIX = 'porta:conto:'

/**
 * Il nonce nella cache dello script, per i 10 minuti in cui una richiesta col suo nonce può ancora valere. Senza
 * lucchetto, quindi non atomico, per scelta: col lucchetto ogni richiesta firmata, anche per una mail sconosciuta,
 * aspetterebbe in fila dietro quelle che mandano una mail, e ogni attesa è un'esecuzione in corso (Google ne concede 30
 * insieme per account, e l'account è quello del motore). Due copie della stessa richiesta arrivate nello stesso istante
 * possono passare tutte e due: le ferma la regola dei 2 minuti dentro il lucchetto di requestLink (DOOR_REPEAT_MS).
 * Un'azione futura (T10) che non si possa ripetere senza danno dovrà avere la sua regola dentro il lucchetto.
 */
function rememberNonce(nonce: string): boolean {
  const cache = CacheService.getScriptCache()
  if (cache.get(NONCE_PREFIX + nonce) !== null) return false
  cache.put(NONCE_PREFIX + nonce, '1', NONCE_SECONDS)
  return true
}

/**
 * Le giunture della porta, coi servizi veri. Il Foglio soci si apre solo quando serve: per le schede dei soci dopo una
 * firma giusta, per il conto dei rifiuti al più una volta al minuto (door-refusals.ts). Il Foglio contenuti lo aprono
 * solo «Mi candido» e «Voglio partecipare» (T10), dentro il lucchetto: mai «link», mai una richiesta rifiutata.
 */
export function doorDeps(): DoorDeps {
  const properties = PropertiesService.getScriptProperties()
  const openSoci = () => spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('SOCI_SHEET_ID')))
  /** Chi prende il lucchetto dopo deve leggere le righe nuove di «Invii». Il conto dei rifiuti si salva da sé. */
  const flushed =
    <T>(run: () => T) =>
    () => {
      const result = run()
      SpreadsheetApp.flush()
      return result
    }
  return {
    // Come la vetrina, senza spazi né a capo ai bordi: vuota vale come mancante.
    secret: properties.getProperty('PORTA_SECRET')?.trim() || null,
    now: new Date(),
    hmacHex,
    rememberNonce,
    // Il freno (door.ts): un numero nella cache dello script, senza lucchetto.
    counter: {
      get: (key) => Number(CacheService.getScriptCache().get(COUNTER_PREFIX + key) ?? 0) || 0,
      set: (key, value, seconds) => CacheService.getScriptCache().put(COUNTER_PREFIX + key, String(value), seconds),
    },
    log: (line) => console.log(line),
    openSoci,
    openContent: () => spreadsheetWorkbook(SpreadsheetApp.openById(requiredProperty('CONTENT_SHEET_ID'))),
    // La riga di T10 nel Foglio prima della mail: se Google non la salva, la mail non parte.
    saveContent: () => SpreadsheetApp.flush(),
    // Lo stesso Foglio, aperto a parte: il conto dei rifiuti non legge le schede dei soci.
    openRefusals: openSoci,
    // Dentro il lucchetto e dentro il conto: se Google non salva, il conto lo sa e torna nella cache.
    saveRefusals: () => SpreadsheetApp.flush(),
    toCalendarDate,
    withLock: (run) => withDoorLock(flushed(run), 30_000),
    // Il lucchetto è quello del progetto della porta: il motore ha il suo, e non lo aspetta mai.
    withLockNow: (run) => withDoorLock(run, 0),
    sendMail: sendServiceMail,
    sha256Hex,
    randomKey,
    remainingMailQuota: () => MailApp.getRemainingDailyQuota(),
    // Le proprietà di Cloudflare si leggono solo quando c'è un link da pubblicare.
    openKv: () => optionalKv().kv,
  }
}

/** Le giunture di setupPorta: le stesse della porta, più ciò che serve a dire cosa manca. */
export function doorCheckDeps(): DoorCheckDeps {
  const properties = PropertiesService.getScriptProperties()
  const sociId = properties.getProperty('SOCI_SHEET_ID')?.trim()
  const contentId = properties.getProperty('CONTENT_SHEET_ID')?.trim()
  return {
    property: (name) => properties.getProperty(name),
    openSoci: sociId ? () => spreadsheetWorkbook(SpreadsheetApp.openById(sociId)) : null,
    openContent: contentId ? () => spreadsheetWorkbook(SpreadsheetApp.openById(contentId)) : null,
    kv: optionalKv().kv,
    remainingMailQuota: () => MailApp.getRemainingDailyQuota(),
    rememberNonce,
    randomKey,
    now: new Date(),
    toCalendarDate,
    touchLock: () => {
      if (!withDoorLock(() => undefined, 5_000).locked) throw new Error('Il lucchetto della porta non si è preso.')
    },
    hmacHex,
  }
}
