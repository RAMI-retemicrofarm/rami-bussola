// Il motore, sull'account della Bussola (ADR 0001, 0002 e 0004). Ogni esportazione diventa una funzione globale di
// Apps Script (build.ts), e chiunque apra la pagina della segreteria può chiamarla con `google.script.run`, come
// l'account della Bussola: tutte, tranne doGet e le office*, passano prima dalla guardia di callers.ts.
import { HELLO_KEY } from '@bussola/condiviso'
import { editorOnly, TRIGGER_RETRY_PAUSES_MS, triggerOrEditor, type Callers } from './callers.ts'
import * as checks from './checks.ts'
import {
  checkBouncesNow,
  migrationRun,
  officeDeps,
  publishAfterReferentsEdit,
  recordAccessEdit,
  runCalendarSync,
  runMonthlyExports,
  runMonthlyTasks,
  runOfficeSharingCheck,
  runPublication,
  runUsageClose,
  scheduleAfterContentEdit,
  setup,
  setupSociSheet,
  watchSite,
} from './google.ts'
import { buildHello } from './hello.ts'
import { cloudflareKv } from './kv.ts'
import {
  assignMember,
  cancelPayment,
  cashReceived,
  changePaymentYear,
  confirmPayment,
  deadlineDone,
  ignoreBankLine,
  importBank,
  openOffice,
  previewPayment,
  recordPayment,
  retireMemberLinks,
  saveRegister,
  sendLink,
  whatsAppLink,
  writeMarked,
  writePreview,
  writeSend,
  writeStop,
  writeWhatsApp,
} from './office.ts'
import { officePageHtml } from './office-page.ts'
import type {
  AssignMemberInput,
  CancelInput,
  ChangeResult,
  ChangeYearInput,
  DeadlineDoneInput,
  IgnoreBankLineInput,
  ImportBankInput,
  ImportResult,
  MemberLinkInput,
  OfficeOpenResult,
  PaymentActionInput,
  PaymentInput,
  PreviewResult,
  RecordResult,
  SaveRegisterInput,
  WhatsAppLinkResult,
  WriteDraft,
  WritePreviewResult,
  WriteSendInput,
  WriteSendResult,
} from './office-api.ts'
import { requiredProperty } from './properties.ts'

/**
 * Chi lancia, chi fa girare lo script e i trigger del progetto, chiesti a Google solo quando servono; la pausa e il
 * registro, per richiederli se Google non li dà.
 */
const callers: Callers = {
  activeEmail: () => Session.getActiveUser().getEmail(),
  effectiveEmail: () => Session.getEffectiveUser().getEmail(),
  triggerIds: () => ScriptApp.getProjectTriggers().map((trigger) => trigger.getUniqueId()),
  pause: (ms) => Utilities.sleep(ms),
  log: (line) => console.log(line),
}

/** Le prove dell'imbastitura (checks.ts), dall'editor. */
export function checkSharing(): void {
  editorOnly(callers)
  checks.checkSharing()
}

/** Da T11a: le mail tornate indietro cercate subito, dall'editor; nel registro quante sono e la scorta delle mail. */
export function checkBounces(): void {
  editorOnly(callers)
  console.log(checkBouncesNow())
}

/**
 * Scrive su KV la chiave di prova `v1/ciao.json`, con l'ora: prova che il token di Cloudflare scrive. Si lancia
 * dall'editor; nessuna pagina della vetrina la legge più.
 */
export function publishHello(): void {
  editorOnly(callers)
  const kv = cloudflareKv(
    {
      accountId: requiredProperty('CF_ACCOUNT_ID'),
      namespaceId: requiredProperty('CF_KV_NAMESPACE_ID'),
      apiToken: requiredProperty('CF_API_TOKEN'),
    },
    (url, params) => UrlFetchApp.fetch(url, params),
  )
  kv.put(HELLO_KEY, JSON.stringify(buildHello(new Date())))
}

/**
 * La pubblicazione, dal trigger dei 10 minuti; da T11b, dopo, il controllo del sito, anche se il giro si ferma.
 *
 * Dal rammendo del 16/12/2026 la prima riga del registro dice che il giro è partito, appena passata la guardia, che
 * resta il primo atto: di un giro che Google chiude con «Errore» senza che resti un segno, si vede da lì se il codice
 * era arrivato a lavorare. E il giro lanciato dal trigger lascia la sua partenza (cycle-trace.ts); quello lanciato a
 * mano dall'editor no, perché parte fuori orario e nasconderebbe un giro che manca.
 */
export function everyTenMinutes(e?: GoogleAppsScript.Events.TimeDriven): void {
  const started = Date.now()
  triggerOrEditor(callers, e)
  console.log('Il giro dei 10 minuti è partito.')
  try {
    runPublication(typeof e?.triggerUid === 'string' && e.triggerUid !== '')
  } finally {
    watchSite(started)
  }
}

/** La pubblicazione, dal trigger delle risposte del Modulo «Aggiorna il cantiere». */
export function onUpdateFormSubmit(e?: GoogleAppsScript.Events.FormsOnFormSubmit): void {
  triggerOrEditor(callers, e)
  runPublication()
}

/** La pubblicazione, dal trigger delle risposte del Modulo «Prossimo incontro». */
export function onMeetingFormSubmit(e?: GoogleAppsScript.Events.FormsOnFormSubmit): void {
  triggerOrEditor(callers, e)
  runPublication()
}

/** La pubblicazione, dal trigger delle risposte del Modulo «Proponi un impegno»: la scheda va in «Da approvare». */
export function onCommitmentFormSubmit(e?: GoogleAppsScript.Events.FormsOnFormSubmit): void {
  triggerOrEditor(callers, e)
  runPublication()
}

/** Dal trigger installabile onEdit del Foglio contenuti: un cambio in «Referenti» si pubblica entro un minuto. */
export function onContentEdit(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  triggerOrEditor(callers, e)
  scheduleAfterContentEdit(e)
}

/** Dal trigger di una volta sola che prepara onContentEdit. */
export function publishReferents(e?: GoogleAppsScript.Events.TimeDriven): void {
  triggerOrEditor(callers, e)
  publishAfterReferentsEdit()
}

/**
 * Dal trigger di ogni notte: il primo del mese chiude l'uso del mese prima (usage.ts) e fa l'automatismo mensile
 * della segreteria, la scadenza «misura», il libro soci nel Drive e, da T8, la pulizia dei dati scaduti (monthly.ts);
 * ogni notte allinea il calendario «Scadenze RAMI» (calendar.ts). Per ultime, col tempo che resta, le esportazioni del
 * mese (exports.ts). Ogni lavoro va per sé: se uno si ferma gli altri vanno avanti, e alla fine l'esecuzione resta
 * fallita, così Google la segnala. Il calendario no, com'era: scrive il suo problema nel registro. Se Google non dà
 * l'elenco dei trigger, la guardia lo richiede dopo le pause (callers.ts): gira una volta sola per notte. Le pause
 * contano nei 5 minuti delle esportazioni, che partono da `started`.
 */
export function closeUsage(e?: GoogleAppsScript.Events.TimeDriven): void {
  const started = Date.now()
  triggerOrEditor(callers, e, TRIGGER_RETRY_PAUSES_MS)
  const problems = new Set<string>()
  for (const job of [runUsageClose, runMonthlyTasks, runCalendarSync, () => runMonthlyExports(started)]) {
    try {
      for (const line of job()) console.log(line)
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error)
      console.log(`Un lavoro della notte si è fermato: ${problem}`)
      problems.add(problem)
    }
  }
  if (problems.size) throw new Error([...problems].join(' · '))
}

/** Prepara Foglio contenuti, Moduli e trigger. Si lancia dall'editor; si può rilanciare. */
export function setupBussola(): void {
  editorOnly(callers)
  for (const line of setup()) console.log(line)
}

/** La pagina della segreteria, distribuita «Esegui come: io» e «Chi ha accesso: chiunque nel dominio». */
export function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  return HtmlService.createHtmlOutput(officePageHtml())
    .setTitle('Segreteria · Bussola')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
}

// Le chiamate della pagina della segreteria, con `google.script.run` (office-api.ts). Ognuna rifà il controllo di
// «Accessi» con l'account di Google; un problema del Foglio torna come `{ kind: 'error', message }`.

/** All'apertura: `person` è il nome scelto nel «Chi sei?», o vuoto. */
export function officeOpen(person?: string): OfficeOpenResult {
  return openOffice(officeDeps(), person ?? '')
}

export function officePreview(input: PaymentInput): PreviewResult {
  return previewPayment(officeDeps(), input)
}

export function officeRecordPayment(input: PaymentInput): RecordResult {
  return recordPayment(officeDeps(), input)
}

export function officeCancelPayment(input: CancelInput): ChangeResult {
  return cancelPayment(officeDeps(), input)
}

export function officeChangeYear(input: ChangeYearInput): ChangeResult {
  return changePaymentYear(officeDeps(), input)
}

/** «Conferma» su un pagamento in attesa del tesoriere. */
export function officeConfirmPayment(input: PaymentActionInput): ChangeResult {
  return confirmPayment(officeDeps(), input)
}

/** «Ricevuti» sui contanti da consegnare. */
export function officeCashReceived(input: PaymentActionInput): ChangeResult {
  return cashReceived(officeDeps(), input)
}

/** «Abbina a un socio» un pagamento registrato senza socio. */
export function officeAssignMember(input: AssignMemberInput): ChangeResult {
  return assignMember(officeDeps(), input)
}

/** Le righe della banca, incollate o dal CSV, in «Estratto conto», con l'abbinamento. */
export function officeImportBank(input: ImportBankInput): ImportResult {
  return importBank(officeDeps(), input)
}

/** «Non è una quota» su una riga della banca in «Da abbinare», col motivo. */
export function officeIgnoreBankLine(input: IgnoreBankLineInput): ChangeResult {
  return ignoreBankLine(officeDeps(), input)
}

/** «Fatta» su una scadenza del Foglio contenuti; per la misura del mese anche il numero. */
export function officeDeadlineDone(input: DeadlineDoneInput): ChangeResult {
  return deadlineDone(officeDeps(), input)
}

/** «Salva nel Drive»: il libro soci di oggi. */
export function officeSaveRegister(input: SaveRegisterInput): ChangeResult {
  return saveRegister(officeDeps(), input)
}

/** «Manda il link», dalla scheda del socio (T9): un link personale nuovo, per mail. */
export function officeSendLink(input: MemberLinkInput): ChangeResult {
  return sendLink(officeDeps(), input)
}

/** «Copia il messaggio per WhatsApp»: un link personale nuovo, nel testo da mandare al socio. */
export function officeWhatsAppLink(input: MemberLinkInput): WhatsAppLinkResult {
  return whatsAppLink(officeDeps(), input)
}

/** «Ritira i link»: il socio non entra più finché non riceve un link nuovo. */
export function officeRetireLinks(input: MemberLinkInput): ChangeResult {
  return retireMemberLinks(officeDeps(), input)
}

/** «Scrivi ai soci» (T5): l'anteprima, che non scrive niente. */
export function officeWritePreview(input: WriteDraft): WritePreviewResult {
  return writePreview(officeDeps(), input)
}

/** «Manda»: il lavoro nelle proprietà e il primo lotto; gli altri li manda il giro dei 10 minuti. */
export function officeWriteSend(input: WriteSendInput): WriteSendResult {
  return writeSend(officeDeps(), input)
}

/** «Copia il messaggio per WhatsApp», da «Da sentire su WhatsApp». */
export function officeWriteWhatsApp(input: MemberLinkInput): WhatsAppLinkResult {
  return writeWhatsApp(officeDeps(), input)
}

/** «Segna come scritto»: la riga in «Invii» col canale WhatsApp. */
export function officeWriteMarked(input: MemberLinkInput): ChangeResult {
  return writeMarked(officeDeps(), input)
}

/** «Ferma l'invio». */
export function officeWriteStop(input: { person: string }): ChangeResult {
  return writeStop(officeDeps(), input)
}

/**
 * Dal trigger installabile onEdit del Foglio soci, creato da `setupSoci` con l'account della Bussola. Se Google non dà
 * l'elenco dei trigger, la guardia lo richiede dopo le pause (callers.ts): un cambio non scritto nel registro si perde.
 * Allora l'ora e il «dopo» della riga sono quelli di quando il motore guarda, fino a 2 minuti e mezzo dopo il cambio.
 */
export function onAccessEdit(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  triggerOrEditor(callers, e, TRIGGER_RETRY_PAUSES_MS)
  recordAccessEdit(e)
}

/**
 * Dal trigger di ogni giorno: le condivisioni fuori dall'elenco vanno in «Oggi» del segretario. Se Google non dà
 * l'elenco dei trigger, la guardia lo richiede dopo le pause (callers.ts): gira una volta sola al giorno.
 */
export function checkOfficeSharing(e?: GoogleAppsScript.Events.TimeDriven): void {
  triggerOrEditor(callers, e, TRIGGER_RETRY_PAUSES_MS)
  console.log(JSON.stringify(runOfficeSharingCheck()))
}

/** Prepara Foglio soci, «Registro di Accessi» e i due trigger. Dall'editor con l'account della Bussola; si rilancia. */
export function setupSoci(): void {
  editorOnly(callers)
  for (const line of setupSociSheet()) console.log(line)
}

/** La migrazione del libro soci, prima in prova: scrive solo il resoconto nella scheda «Migrazione». */
export function previewMemberRegister(): void {
  editorOnly(callers)
  for (const line of migrationRun(false)) console.log(line)
}

/** La migrazione vera: scrive «Soci» e «Pagamenti», solo se sono vuoti, e il resoconto. */
export function migrateMemberRegister(): void {
  editorOnly(callers)
  for (const line of migrationRun(true)) console.log(line)
}
