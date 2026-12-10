// Un giro del motore: a ogni risposta dei Moduli e ogni 10 minuti. Crea i codici dei gruppi che mancano, applica le
// risposte nuove ai cantieri, agli incontri e, da T6, agli impegni, rifà le due istantanee (la riservata e, da T7, quella del sito), le
// controlla ognuna sulla sua lista ammessa, pubblica quelle cambiate e scrive com'è andata in «Salute», con la lista
// di Access da allineare. Da T9 pubblica anche, dal Foglio soci, l'elenco degli ingressi e le impronte dei link. Tutto
// entra come parametro: in Node il Foglio, i Moduli e KV sono finti, in Apps Script sono quelli veri (google.ts).
import {
  daysBetween,
  ENTRY_KEY,
  isCalendarDate,
  isOfficePageUrl,
  LINKS_KEY,
  RESERVED_KEY,
  SITE_KEY,
  type CalendarDate,
} from '@bussola/condiviso'
import { accessHealth, accessList } from './access.ts'
import {
  applyCommitmentResponses,
  closingChanges,
  readCommitments,
  readDeliveries,
  readProgressNotes,
  rowsToWrite,
  type CommitmentContext,
  type CommitmentOutcomeRow,
} from './commitments.ts'
import {
  columnOf,
  ContentError,
  readBudget,
  readDeadlines,
  readFirstDay,
  readGroups,
  readIssues,
  readLinks,
  readMeetings,
  readOptionalTable,
  readPeople,
  readProjects,
  readReferents,
  readResolutions,
  readSettings,
  readTable,
  rowValues,
  SHEETS,
  stageCell,
  text,
  type GroupRow,
  type PersonRow,
  type SheetSpec,
  type Table,
  type ToLocalTime,
  type Workbook,
} from './content.ts'
import { readRefusals, refusalsHealth, type RefusalsRead } from './door-refusals.ts'
import type { CommitmentAnswer, FormResponse, MeetingAnswer, Prefilled, PrefillLinks, UpdateAnswer } from './form.ts'
import type { KvStore } from './kv.ts'
import { italianNumber, MAIL_DAILY_LIMIT, nearLimit, readManualChecks, shareText } from './limits.ts'
import { DOOR_DAILY_MAILS, DOOR_DAILY_WATCH, doorMailCount, doorWroteLately, readMailCount } from './mail-count.ts'
import { applyMeetingResponses, type MeetingOutcome } from './meetings.ts'
import { publishEntrance, readLinks as readMemberLinks, type EntranceOutcome, type LinkRow } from './member-links.ts'
import { readDispatch, siteDues, SOCI_SHEETS } from './members.ts'
import {
  buildMembersSnapshot,
  LAST_RECORDING_DAYS,
  publishMembersSnapshot,
  readMembersSheets,
  type MembersSheets,
} from './members-snapshot.ts'
import { publish, type PublishResult, type PublishState } from './publish.ts'
import type { CycleTrace } from './cycle-trace.ts'
import { italianDate } from './receipt.ts'
import {
  buildReservedSnapshot,
  buildSiteSnapshot,
  findViolations,
  SITE_SHAPE,
  withoutContacts,
  type RemovedProject,
  type SnapshotSheets,
} from './snapshots.ts'
import { applyUpdates, NOT_APPLIED, type ProjectChange, type ResponseOutcome } from './updates.ts'

export type FormSource<A = UpdateAnswer, P extends Prefilled = Prefilled> = {
  /** Le risposte arrivate da `since` in poi, o tutte. */
  responsesSince(since: Date | null): FormResponse<A>[]
  /** Il link di prova del Modulo, per trovare le domande precompilate. */
  prefill(): PrefillLinks<P>
}

export type MeetingFormSource = FormSource<MeetingAnswer, 'group' | 'code'>

/** Il Modulo «Proponi un impegno» (T6): niente link precompilato, ma l'elenco delle righe da scegliere. */
export type CommitmentFormSource = Pick<FormSource<CommitmentAnswer>, 'responsesSince'> & {
  /** Le righe «da scrivere» fra cui si sceglie: si riscrivono solo se sono cambiate. */
  setRowChoices(labels: string[]): void
  /** Il Modulo da aprire, per il tasto della Riservata. */
  url(): string
}

export type CycleDeps = {
  workbook: Workbook
  /** Il Foglio soci (da T4), per i numeri dei soci della Riservata: null, o assente, finché non è collegato. */
  soci?: Workbook | null
  /** Null finché il Modulo non è collegato. */
  form: FormSource | null
  /** Il Modulo «Prossimo incontro» (T7): null, o assente, finché non è collegato. */
  meetingForm?: MeetingFormSource | null
  /** Il Modulo «Proponi un impegno» (T6): null, o assente, finché non è collegato. */
  commitmentForm?: CommitmentFormSource | null
  kv: KvStore
  state: PublishState
  scope: string
  sha256Hex: (text: string) => string
  toCalendarDate: (instant: Date) => CalendarDate
  /** Giorno e ora di Roma, per la «data e ora» degli incontri scritta come data dal Foglio. */
  toLocalTime: ToLocalTime
  /** Un codice del gruppo nuovo, casuale. */
  randomKey: () => string
  /**
   * Da T9: l'indirizzo `/exec` della pagina della segreteria, dalla proprietà dello script OFFICE_PAGE_URL, per il
   * tasto «Segreteria» di Io. Null, vuoto o assente se la proprietà manca: «Salute» lo dice.
   */
  officePageUrl?: string | null
  /**
   * Dal rammendo del 7/12/2026: il segno del giro (cycle-trace.ts). Il giro gli dice ogni passo mentre lo comincia,
   * così di un giro che non finisce si sa dov'era, e gli chiede la riga «Giri del motore». Assente, niente segni e
   * niente riga.
   */
  trace?: Pick<CycleTrace, 'mark' | 'healthRow'>
  now: Date
}

export type CycleReport = {
  warnings: string[]
  outcomes: ResponseOutcome[]
  meetingOutcomes: MeetingOutcome[]
  commitmentOutcomes: CommitmentOutcomeRow[]
  /** Quelle dell'istantanea riservata così come sono; quelle del sito e dell'entrata dei soci con la chiave davanti. */
  violations: string[]
  published: PublishResult[]
}

/** Le righe di «Salute» che scrive la pubblicazione; le tappe dopo aggiungono le loro. */
export const HEALTH = {
  content: 'Foglio «Bussola · contenuti»',
  form: 'Modulo «Aggiorna il cantiere»',
  meetingForm: 'Modulo «Prossimo incontro»',
  /** Da T6. */
  commitmentForm: 'Modulo «Proponi un impegno»',
  reserved: 'Istantanea riservata (v1/riservata.json)',
  site: 'Istantanea del sito (v1/sito.json)',
  access: 'Lista di Access (Persone della Riservata)',
  usage: 'Uso della Bussola (scheda «Uso»)',
  /** Da T4: i numeri dei soci e l'ultima registrazione di un pagamento, dal Foglio soci. */
  members: 'Istantanea dei soci (v1/soci.json)',
  lastPayment: 'Ultima registrazione di un pagamento (Foglio soci)',
  /** Da T9: l'entrata dei soci, dal Foglio soci, e ciò che le serve. */
  entry: 'Elenco degli ingressi (v1/ingressi.json)',
  links: 'Impronte dei link (v1/link.json)',
  dues: 'Come si paga la quota (IBAN, Foglio soci)',
  officePage: 'Pagina della segreteria (OFFICE_PAGE_URL)',
  mail: 'Mail del giorno',
  /** Da T9c: le richieste che la porta dei soci rifiuta, dalla scheda «Rifiuti della porta» del Foglio soci. */
  doorRefusals: 'Richieste rifiutate dalla porta dei soci',
  /** Da T8: le esportazioni di ogni mese (exports.ts), che scrive il giro della notte. */
  exports: 'Esportazioni del mese (cartella nel Drive)',
  /** Da T11b: i pezzi che mancavano, e quelli che oggi non ci sono. */
  sociSheet: 'Foglio «Bussola · soci»',
  /** La richiesta di ogni ora al sito (site-check.ts). */
  siteUp: 'Sito della Bussola',
  copy: 'Copia di ogni notte',
  domain: 'Dominio e certificato (bussola.retemicrofarm.it)',
  /** Il calendario delle scadenze, che si allinea ogni notte (google.ts, runCalendarSync). */
  calendar: 'Calendario «Scadenze RAMI»',
  /** L'avviso ai referenti dei cantieri a 25 giorni (notice.ts), una volta al giorno. */
  notice: 'Avviso ai referenti dei cantieri da aggiornare',
} as const

export type HealthRow = {
  piece: string
  status: 'a posto' | 'da guardare' | 'ferma' | 'da collegare'
  note: string
  updated?: boolean
  /**
   * «ultimo controllo» di un pezzo che il giro non controlla da sé: il giorno in cui l'ha guardato una persona (i
   * limiti a mano, limits.ts), o null se non l'ha guardato nessuno, e allora la cella resta vuota: un pezzo che oggi
   * non c'è non ha una data. Assente, «ultimo controllo» è l'ora del giro.
   */
  checkedOn?: CalendarDate | null
  /**
   * «ultimo aggiornamento» a un giorno dato, invece che all'ora del giro: l'ultima registrazione. Di una registrazione
   * si sa il giorno e non l'ora: nella cella va il giorno solo, scritto come si legge («30/10/2026»).
   */
  updatedOn?: CalendarDate
  /**
   * «ultimo controllo» resta com'è nel Foglio: per una riga che il giro riscrive senza averla controllata, come le righe
   * della notte rimaste indietro (staleNightRows).
   */
  keepChecked?: true
}

/** Le risposte si rileggono da un'ora prima dell'ultima già scritta; l'id evita i doppioni. */
const OVERLAP = 3_600_000

/**
 * Da T11b: i pezzi che oggi non ci sono. La loro riga lo dice, senza una data: chi accende la copia, o collega il
 * dominio, mette al suo posto il controllo vero (docs/sviluppo.md, «T11b in locale»).
 */
const MISSING_ROWS: readonly HealthRow[] = [
  {
    piece: HEALTH.copy,
    status: 'da collegare',
    note:
      'Prevista, non ancora accesa: la accende lo sviluppatore. Niente da fare. Intanto ogni Foglio ha la cronologia ' +
      'delle versioni.',
    checkedOn: null,
  },
  {
    piece: HEALTH.domain,
    status: 'da collegare',
    note:
      'Previsto, non ancora attivo: l’indirizzo bussola.retemicrofarm.it nasce quando chi gestisce il dominio di RAMI ' +
      'aggiunge la sua riga. Niente da fare. Questa riga non controlla se l’indirizzo risponde.',
    checkedOn: null,
  },
]

/**
 * Le righe che scrive solo il lavoro di ogni notte (closeUsage, motore.ts). Se la notte non gira nessuno le riscrive, e
 * restavano «a posto» con la data vecchia: il 4/12/2026 Google non ha dato l'elenco dei trigger e la notte non è
 * partita (rammendo, docs/sviluppo.md). Il giro le segna «da guardare» quando restano indietro di più di due notti, una
 * scelta del titolare del 4/12: 48 ore, più l'ora in cui Google fa partire il trigger delle 1 e l'ora del cambio
 * dell'ora legale. Una notte saltata da sola non le accende, salvo un caso: la notte del cambio d'autunno, con l'ultima
 * notte partita all'1 in punto e la prossima verso le 2, una riga può restare gialla qualche minuto, finché il lavoro
 * della notte non la riscrive. Una nota che la notte aveva scritto lascia il posto a quella del giro, che manda in
 * «Esecuzioni», dove c'è anche la riga di quella notte.
 *
 * Le righe della notte rimaste indietro, «da guardare»; «ultimo controllo» resta l'ora vera dell'ultima notte, e una
 * riga «ferma» resta rossa. Guarda la riga di ogni pezzo che riscrive writeHealth, la prima col suo nome. I tre pezzi e
 * le 50 ore stanno qui dentro perché la porta, che unisce anche questo file, esca identica: esbuild tiene le costanti
 * del modulo anche quando nessuno le usa.
 */
function staleNightRows(deps: Pick<CycleDeps, 'workbook' | 'now' | 'toCalendarDate'>): HealthRow[] {
  const nightPieces = [HEALTH.usage, HEALTH.calendar, HEALTH.exports]
  const staleMs = 50 * 3_600_000
  const table = readTable(deps.workbook, SHEETS.health)
  return nightPieces.flatMap((piece): HealthRow[] => {
    const row = table.rows.find((candidate) => text(candidate.get('pezzo')) === piece)
    const checked = row?.get('ultimo controllo')
    if (!row || !(checked instanceof Date) || text(row.get('stato')) === 'ferma') return []
    if (deps.now.getTime() - checked.getTime() <= staleMs) return []
    const since = italianDate(deps.toCalendarDate(checked))
    const note = `Il lavoro di ogni notte non aggiorna questa riga dal ${since}: guarda in «Esecuzioni» le righe closeUsage.`
    return [{ piece, status: 'da guardare', note, keepChecked: true }]
  })
}

/**
 * La riga «Giri del motore», se il giro ha il suo segno (cycle-trace.ts): i giri rimasti a metà, dai segni che la
 * colla ha raccolto appena preso il lucchetto (google.ts, publishInTurn). Va in ogni «Salute» che il giro scrive,
 * anche in quelli scritti di corsa quando la pubblicazione è ferma.
 */
function cyclesRows(deps: CycleDeps): HealthRow[] {
  return deps.trace ? [deps.trace.healthRow(deps.now.getTime(), deps.toLocalTime)] : []
}

export function runCycle(deps: CycleDeps): CycleReport {
  deps.trace?.mark('la lettura di «Salute» e dei gruppi')
  readTable(deps.workbook, SHEETS.health)
  try {
    return cycle(deps)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      writeHealth(deps, [
        error instanceof ContentError
          ? { piece: HEALTH.content, status: 'ferma', note: message }
          : { piece: HEALTH.reserved, status: 'ferma', note: `Giro interrotto: ${message}. Riprovo al giro dopo.` },
        // Il passo del segno resta quello dell'errore: qui si scrive la riga, e non si dice un passo nuovo.
        ...cyclesRows(deps),
      ])
    } catch {
      // Se anche «Salute» non si scrive, l'errore resta nel registro delle esecuzioni di Apps Script.
    }
    throw error
  }
}

function cycle(deps: CycleDeps): CycleReport {
  const { workbook } = deps
  const warnings: string[] = []

  // Un codice vuoto, o uguale a quello di un gruppo più in alto (una riga copiata), ne prende uno nuovo: le risposte
  // di un gruppo non devono finire in un altro.
  const groupsTable = readTable(workbook, SHEETS.groups)
  const owners = new Map<string, string>()
  for (const group of readGroups(groupsTable)) {
    const owner = group.formKey ? owners.get(group.formKey) : undefined
    if (group.formKey && owner === undefined) {
      owners.set(group.formKey, group.name)
      continue
    }
    workbook.setCell(SHEETS.groups.name, group.index, columnOf(groupsTable, 'codice del gruppo'), deps.randomKey())
    if (owner !== undefined)
      warnings.push(
        `«${SHEETS.groups.name}», riga ${group.index + 1}: il codice del gruppo era uguale a quello di «${owner}»: ` +
          'ne ho fatto uno nuovo, e i link di questo gruppo cambiano.',
      )
  }
  const groups = readGroups(readTable(workbook, SHEETS.groups), warnings)
  // Nel ruolo di chi segue una scadenza o una questione valgono i nomi dei gruppi (readRole).
  const groupNames = groups.map((group) => group.name)

  if (deps.form) deps.trace?.mark('le risposte del Modulo «Aggiorna il cantiere»')
  const outcomes = deps.form ? readResponses(deps, deps.form, groups) : []
  deps.trace?.mark('gli incontri e le risposte del Modulo «Prossimo incontro»')
  const meetingTable = readOptionalTable(workbook, SHEETS.meetings, warnings)
  const meetingOutcomes =
    deps.meetingForm && meetingTable ? readMeetingResponses(deps, deps.meetingForm, meetingTable, groups) : []

  deps.trace?.mark('la lettura di persone, impostazioni, cantieri e impegni')
  const { toCalendarDate } = deps
  const today = toCalendarDate(deps.now)
  // La lista di Access si dice a ogni giro, anche quando la pubblicazione è ferma: chi esce va tolto lo stesso.
  const people = readPeople(readTable(workbook, SHEETS.people), warnings, groups)

  const settings = readSettings(readTable(workbook, SHEETS.settings), warnings)
  const projects = readProjects(readTable(workbook, SHEETS.projects), toCalendarDate, warnings)
  // Gli impegni (T6): le risposte completano le righe «da scrivere», poi la scheda si rilegge.
  const commitmentTable = readOptionalTable(workbook, SHEETS.commitments, warnings)
  const commitmentLog = commitmentTable && readOptionalTable(workbook, SHEETS.commitmentResponses, warnings)
  const commitmentContext: CommitmentContext = {
    toCalendarDate,
    warnings,
    groups,
    projects,
    memberNumbers: people.flatMap((person) => (person.memberNumber ? [person.memberNumber] : [])),
    feeVisibleDefault: settings.feeVisibleDefault,
    today,
  }
  if (deps.commitmentForm && commitmentTable && commitmentLog)
    deps.trace?.mark('le risposte del Modulo «Proponi un impegno»')
  const commitmentOutcomes =
    deps.commitmentForm && commitmentTable && commitmentLog
      ? readCommitmentResponses(deps, deps.commitmentForm, commitmentTable, commitmentLog, commitmentContext)
      : []

  if (deps.form || deps.meetingForm) deps.trace?.mark('i link precompilati dei Moduli')
  let prefill: PrefillLinks | null = null
  if (deps.form) {
    try {
      prefill = deps.form.prefill()
    } catch (error) {
      const note = `Pubblicazione ferma: ${error instanceof Error ? error.message : String(error)}`
      deps.trace?.mark('la scrittura di «Salute»')
      const access = accessRow(deps, people, today)
      writeHealth(deps, [{ piece: HEALTH.form, status: 'ferma', note }, access.row, ...cyclesRows(deps)])
      access.remember()
      return { warnings, outcomes, meetingOutcomes, commitmentOutcomes, violations: [], published: [] }
    }
  }
  // Senza il link precompilato degli incontri manca solo «Aggiungi un incontro»: il resto esce.
  let meetingPrefill: PrefillLinks<'group' | 'code'> | null = null
  let meetingPrefillError: string | null = null
  if (deps.meetingForm) {
    try {
      meetingPrefill = deps.meetingForm.prefill()
    } catch (error) {
      meetingPrefillError = error instanceof Error ? error.message : String(error)
    }
  }

  // Il Foglio soci si legge una volta: dà l'IBAN al sito, i numeri alla Riservata, da T9 chi entra e, da T10, chi ha
  // receduto, per chiuderne gli impegni prima di rileggere la scheda.
  if (deps.soci) deps.trace?.mark('la lettura del Foglio soci')
  const soci = readSoci(deps)
  if (commitmentTable || deps.commitmentForm)
    deps.trace?.mark('la chiusura degli impegni e l’elenco del Modulo «Proponi un impegno»')
  if (commitmentTable) closeCommitments(deps, commitmentContext, soci, warnings)
  const commitments = commitmentTable ? readCommitments(readTable(workbook, SHEETS.commitments), commitmentContext) : []
  // Senza l'elenco aggiornato il Modulo offre le righe di prima: si dice in «Salute», e il resto esce.
  let commitmentFormUrl: string | null = null
  let commitmentFormError: string | null = null
  if (deps.commitmentForm) {
    try {
      if (commitmentTable) deps.commitmentForm.setRowChoices(rowsToWrite(commitments))
      commitmentFormUrl = deps.commitmentForm.url()
    } catch (error) {
      commitmentFormError = error instanceof Error ? error.message : String(error)
    }
  }
  deps.trace?.mark('la lettura delle altre schede del Foglio contenuti')
  // Da T10: ciò che la porta scrive per chi ha preso un impegno. Prima di setupBussola le schede non ci sono, e
  // valgono vuote senza avvisi; una scheda che c'è ma senza una colonna lo dice in «Salute».
  const portTable = (sheet: SheetSpec) =>
    workbook.values(sheet.name) ? readOptionalTable(workbook, sheet, warnings) : null
  const progressTable = portTable(SHEETS.progressNotes)
  const deliveryTable = portTable(SHEETS.deliveries)
  const referents = readOptionalTable(workbook, SHEETS.referents, warnings)
  // «Incontri» si rilegge: le risposte del Modulo ci hanno appena scritto.
  const meetings = meetingTable && readTable(workbook, SHEETS.meetings)
  const links = readOptionalTable(workbook, SHEETS.links, warnings)
  const firstDay = readOptionalTable(workbook, SHEETS.firstDay, warnings)
  const officePage = officePageRow(deps.officePageUrl)
  const sheets: SnapshotSheets = {
    groups,
    projects,
    people,
    settings,
    prefill,
    meetingPrefill,
    fingerprint: deps.sha256Hex,
    deadlines: readDeadlines(readTable(workbook, SHEETS.deadlines), toCalendarDate, warnings, groupNames),
    resolutions: readResolutions(readTable(workbook, SHEETS.resolutions), toCalendarDate, warnings),
    issues: readIssues(readTable(workbook, SHEETS.issues), toCalendarDate, warnings, groupNames),
    budget: readBudget(readTable(workbook, SHEETS.budget), toCalendarDate, warnings),
    referents: referents ? readReferents(referents, toCalendarDate, warnings, groups) : [],
    meetings: meetings ? readMeetings(meetings, deps.toLocalTime, warnings, groups, NOT_APPLIED) : [],
    links: links ? readLinks(links, warnings, groups) : [],
    firstDay: firstDay ? readFirstDay(firstDay, warnings) : [],
    commitments,
    commitmentFormUrl,
    progressNotes: progressTable ? readProgressNotes(progressTable, toCalendarDate, warnings) : [],
    deliveries: deliveryTable ? readDeliveries(deliveryTable, toCalendarDate, warnings) : [],
  }
  // Le due istantanee dalle stesse schede, lo stesso giorno; ognuna con ciò che è solo suo (T9).
  const reserved = buildReservedSnapshot({ ...sheets, today, officePageUrl: officePage.url })
  // Un cantiere con un contatto scritto a mano manca dal solo sito (22/11); la Riservata lo tiene, e si ferma.
  const siteProjects = withoutContacts(projects)
  const site = buildSiteSnapshot({
    ...sheets,
    projects: siteProjects.projects,
    today,
    dues: soci.kind === 'read' ? siteDues(soci.sheets.settings) : null,
  })
  // Ogni istantanea si ferma da sola: una mail sul sito non ferma la Riservata, e viceversa.
  const violations = findViolations(reserved)
  const siteViolations = findViolations(site, SITE_SHAPE)
  const publishDeps = { kv: deps.kv, state: deps.state, sha256Hex: deps.sha256Hex, now: deps.now, scope: deps.scope }
  deps.trace?.mark('la scrittura su Cloudflare della Riservata e del sito')
  const published = publish(
    [
      ...(violations.length ? [] : [{ key: RESERVED_KEY, content: reserved }]),
      ...(siteViolations.length ? [] : [{ key: SITE_KEY, content: site }]),
    ],
    publishDeps,
  )
  const result = (key: string) => published.find((item) => item.key === key)
  if (soci.kind === 'read') deps.trace?.mark('la scrittura su Cloudflare dei soci e degli ingressi')
  const members = membersHealth(soci, { ...publishDeps, today }, published)
  const entrance = entranceHealth(soci, { ...publishDeps, today }, published)

  deps.trace?.mark('la scrittura di «Salute»')
  const access = accessRow(deps, people, today)
  writeHealth(deps, [
    warnings.length
      ? { piece: HEALTH.content, status: 'da guardare', note: warnings.join(' ') }
      : { piece: HEALTH.content, status: 'a posto', note: '' },
    formHealth(deps, outcomes),
    meetingFormHealth(deps, meetingOutcomes, meetingPrefillError, meetingTable !== null),
    commitmentFormHealth(deps, commitmentOutcomes, commitmentFormError, commitmentLog !== null),
    snapshotHealth(HEALTH.reserved, violations, result(RESERVED_KEY)),
    withRemoved(snapshotHealth(HEALTH.site, siteViolations, result(SITE_KEY)), siteProjects.removed),
    officePage.row,
    ...members,
    ...entrance.rows,
    mailRow(deps.state, today, soci.kind === 'read' ? soci.doorMails : 0),
    ...doorRefusalsRows(soci, today),
    access.row,
    sociSheetRow(soci),
    ...readManualChecks(workbook, today, toCalendarDate),
    ...MISSING_ROWS,
    ...staleNightRows(deps),
    ...cyclesRows(deps),
  ])
  access.remember()
  return {
    warnings,
    outcomes,
    meetingOutcomes,
    commitmentOutcomes,
    violations: [
      ...violations,
      ...siteViolations.map((violation) => `${SITE_KEY}: ${violation}`),
      ...entrance.violations,
    ],
    published,
  }
}

/** Il Foglio soci di questo giro: non collegato, che non si legge, o letto. */
type Soci =
  | { kind: 'none' }
  | { kind: 'unreadable'; message: string }
  | {
      kind: 'read'
      sheets: MembersSheets
      /** Le righe di «Link personali»; null se la scheda manca o non si legge: `linksProblem` dice quale delle due. */
      links: LinkRow[] | null
      linksProblem: Pick<HealthRow, 'status' | 'note'> | null
      /** Da T9: le mail di link mandate oggi dalla porta, da «Invii»; 0 se la scheda manca o non si legge. */
      doorMails: number
      /** Vero se la porta ha scritto in «Invii» nell'ultima ora: il giro riscrive `v1/link.json` (DOOR_REWRITE_MS). */
      doorLately: boolean
      /** Da T9c: il conto dei rifiuti della porta, da «Rifiuti della porta»; una scheda che manca lo dice. */
      doorRefusals: RefusalsRead
    }

/**
 * Legge il Foglio soci, se è collegato. «Link personali» si legge a parte: in un Foglio di prima di T9 manca finché
 * non si rilancia setupSoci, e i numeri dei soci devono uscire lo stesso.
 */
function readSoci(deps: CycleDeps): Soci {
  const { soci } = deps
  if (!soci) return { kind: 'none' }
  const text = (error: unknown) => (error instanceof Error ? error.message : String(error))
  try {
    const sheets = readMembersSheets(soci, deps.toCalendarDate)
    const { today: doorMails, lately: doorLately } = readDoorMails(soci, deps)
    // Non lancia: una scheda che manca o non si legge diventa la sua riga di «Salute».
    const doorRefusals = readRefusals(soci, deps.toCalendarDate)
    if (!soci.values(SOCI_SHEETS.links.name))
      return {
        kind: 'read',
        sheets,
        doorMails,
        doorLately,
        doorRefusals,
        links: null,
        linksProblem: {
          status: 'da collegare',
          note: `Nel Foglio soci manca la scheda «${SOCI_SHEETS.links.name}»: la crea setupSoci, dall’editor.`,
        },
      }
    try {
      const links = readMemberLinks(readTable(soci, SOCI_SHEETS.links), deps.toCalendarDate)
      return { kind: 'read', sheets, doorMails, doorLately, doorRefusals, links, linksProblem: null }
    } catch (error) {
      const note = `La scheda «${SOCI_SHEETS.links.name}» non si legge: ${text(error)}`
      return {
        kind: 'read',
        sheets,
        doorMails,
        doorLately,
        doorRefusals,
        links: null,
        linksProblem: { status: 'ferma', note },
      }
    }
  } catch (error) {
    return { kind: 'unreadable', message: text(error) }
  }
}

/** Il Foglio soci che manca, detto uguale nella sua riga e in quella dei numeri dei soci. */
const SOCI_MISSING = 'Il Foglio soci non è collegato: manca la proprietà SOCI_SHEET_ID. Si rimette con lo sviluppatore.'

/** Da T11b: il Foglio soci di questo giro, con la sua riga. Il Foglio contenuti ha la sua da T1. */
function sociSheetRow(soci: Soci): HealthRow {
  const piece = HEALTH.sociSheet
  if (soci.kind === 'none') return { piece, status: 'da collegare', note: SOCI_MISSING }
  if (soci.kind === 'unreadable')
    return { piece, status: 'ferma', note: `Il Foglio soci non si legge: ${soci.message}` }
  return { piece, status: 'a posto', note: '' }
}

/**
 * L'indirizzo della pagina della segreteria, per l'istantanea riservata, con la sua riga di «Salute». Un indirizzo
 * che non è di Apps Script non esce: fermerebbe la Riservata sulla lista ammessa.
 */
function officePageRow(value: string | null | undefined): { url: string | null; row: HealthRow } {
  const piece = HEALTH.officePage
  const written = value?.trim() ?? ''
  if (!written)
    return {
      url: null,
      row: {
        piece,
        status: 'da collegare',
        note: 'Manca la proprietà OFFICE_PAGE_URL, l’indirizzo /exec della pagina della segreteria: senza, in Io il tasto «Segreteria» non c’è.',
      },
    }
  if (!isOfficePageUrl(written) || !written.endsWith('/exec'))
    return {
      url: null,
      row: {
        piece,
        status: 'da guardare',
        note: 'La proprietà OFFICE_PAGE_URL non è l’indirizzo di una pagina di Apps Script: deve cominciare con https://script.google.com/ e finire con /exec.',
      },
    }
  return { url: written, row: { piece, status: 'a posto', note: '' } }
}

/**
 * Le mail di link mandate oggi dalla porta dei soci (door.ts), contate in «Invii» come le conta lei, e se la porta ha
 * scritto nell'ultima ora. «Invii» è nata con T9: in un Foglio di prima manca, e la porta non ha mandato niente.
 */
function readDoorMails(soci: Workbook, deps: CycleDeps): { today: number; lately: boolean } {
  const none = { today: 0, lately: false }
  if (!soci.values(SOCI_SHEETS.dispatch.name)) return none
  try {
    const rows = readDispatch(readTable(soci, SOCI_SHEETS.dispatch))
    return {
      today: doorMailCount(rows, deps.toCalendarDate(deps.now), deps.toCalendarDate),
      lately: doorWroteLately(rows, deps.now),
    }
  } catch {
    return none
  }
}

/**
 * Quante mail sono partite oggi: quelle del motore (mail-count.ts) e i link chiesti dal sito, che manda la porta. Le
 * due contano sulla stessa scorta di Google, perché girano con lo stesso account. Quando la porta arriva al suo tetto,
 * i soci che chiedono il link dal sito non lo ricevono fino a domani: si guarda, e già a metà strada
 * (DOOR_DAILY_WATCH). E si guarda dall'80% di tutta la scorta (limits.ts).
 */
function mailRow(state: PublishState, today: CalendarDate, doorMails: number): HealthRow {
  const sent = readMailCount(state, today) + doorMails
  const near = nearLimit(sent, MAIL_DAILY_LIMIT)
  const count =
    sent === 0
      ? 'Oggi non ne è partita nessuna.'
      : sent === 1
        ? 'Oggi ne è partita 1.'
        : near
          ? `Oggi ne sono partite ${shareText(sent, MAIL_DAILY_LIMIT)}.`
          : `Oggi ne sono partite ${italianNumber(sent)}.`
  // A metà del tetto: tante richieste in un giorno solo possono essere qualcuno che consuma la porta apposta.
  const door =
    doorMails >= DOOR_DAILY_MAILS
      ? `Di queste, ${doorMails} sono link chiesti dal sito: per oggi la porta dei soci non ne manda altri.`
      : doorMails >= DOOR_DAILY_WATCH
        ? `Di queste, ${doorMails} sono link chiesti dal sito: sono tanti per un giorno solo. A ${DOOR_DAILY_MAILS} la porta dei soci si ferma fino a domani.`
        : ''
  const limit = near ? `A ${italianNumber(MAIL_DAILY_LIMIT)} Google non ne lascia più partire per un giorno.` : ''
  return {
    piece: HEALTH.mail,
    status: door || limit ? 'da guardare' : 'a posto',
    note: [count, door, limit].filter(Boolean).join(' '),
  }
}

/**
 * Da T9c: le richieste che la porta dei soci rifiuta (door-refusals.ts). Come le righe dell'entrata, solo col Foglio
 * soci collegato: senza, la porta non trova nessun socio e non c'è niente da contare.
 */
function doorRefusalsRows(soci: Soci, today: CalendarDate): HealthRow[] {
  const piece = HEALTH.doorRefusals
  if (soci.kind === 'none') return []
  if (soci.kind === 'unreadable')
    return [{ piece, status: 'ferma', note: `Il Foglio soci non si legge: ${soci.message}` }]
  return [{ piece, ...refusalsHealth(soci.doorRefusals, today) }]
}

/**
 * Le risposte del Modulo non ancora scritte nella scheda che le tiene, dalla più vecchia: si chiedono da un'ora prima
 * dell'ultima scritta (`timeColumn`), e l'«id risposta» toglie quelle già lette.
 */
function freshResponses<A>(
  form: Pick<FormSource<A>, 'responsesSince'>,
  table: Table,
  timeColumn: string,
): FormResponse<A>[] {
  const seen = new Set(table.rows.map((row) => text(row.get('id risposta'))))
  const times = table.rows.map((row) => row.get(timeColumn)).filter((value): value is Date => value instanceof Date)
  const since = times.length ? new Date(Math.max(...times.map((time) => time.getTime())) - OVERLAP) : null
  return form
    .responsesSince(since)
    .filter((response) => !seen.has(response.id))
    .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime())
}

/** Le risposte nuove del Modulo «Prossimo incontro», scritte in «Incontri» con l'esito; come per i cantieri. */
function readMeetingResponses(
  deps: CycleDeps,
  form: MeetingFormSource,
  table: Table,
  groups: GroupRow[],
): MeetingOutcome[] {
  const outcomes = applyMeetingResponses(freshResponses(form, table, 'ora della risposta'), groups)
  for (const { response, cells, outcome } of outcomes)
    deps.workbook.appendRow(
      SHEETS.meetings.name,
      rowValues(table, {
        ...cells,
        'ora della risposta': response.submittedAt,
        'id risposta': response.id,
        'esito del controllo': outcome,
      }),
    )
  return outcomes
}

function readResponses(deps: CycleDeps, form: FormSource, groups: ReturnType<typeof readGroups>): ResponseOutcome[] {
  const { workbook } = deps
  const updates = readTable(workbook, SHEETS.updates)
  const fresh = freshResponses(form, updates, 'ora')
  if (!fresh.length) return []

  const projects = readTable(workbook, SHEETS.projects)
  const taken = projects.rows.map((row) => text(row.get('id')))
  const { outcomes, changes } = applyUpdates(fresh, groups, readProjects(projects, deps.toCalendarDate, []), taken)
  writeProjects(workbook, projects, changes)
  for (const { response, outcome } of outcomes) {
    const { answer } = response
    workbook.appendRow(
      SHEETS.updates.name,
      rowValues(updates, {
        'id risposta': response.id,
        ora: response.submittedAt,
        gruppo: answer.group,
        cantiere: answer.project,
        'codice del gruppo': answer.code,
        'chi sei': answer.who,
        'a che punto è': answer.stage,
        'cosa è successo': answer.news,
        'prossimo passo': answer.nextStep,
        'per quando': answer.dueOn,
        'serve aiuto': answer.help,
        'esito del controllo': outcome,
      }),
    )
  }
  return outcomes
}

/**
 * Le chiusure che il giro scrive da sé in «Impegni» (T10, seconda parte; closingChanges in commitments.ts): gli
 * impegni presi o in corso di chi ha receduto, col Foglio soci letto, e «chiuso il» dei chiusi a mano. Le righe per la
 * segreteria vanno fra gli avvisi, e quindi in «Salute».
 */
function closeCommitments(deps: CycleDeps, context: CommitmentContext, soci: Soci, warnings: string[]): void {
  const table = readTable(deps.workbook, SHEETS.commitments)
  // Gli avvisi della scheda li dà la lettura dopo: qui si leggerebbero due volte.
  const rows = readCommitments(table, { ...context, warnings: [] })
  const leftOn =
    soci.kind === 'read'
      ? new Map(
          soci.sheets.members.flatMap((member) => (member.leftOn ? [[member.number, member.leftOn] as const] : [])),
        )
      : null
  const { changes, notes } = closingChanges(table, rows, leftOn, context.today)
  for (const change of changes)
    for (const [column, value] of Object.entries(change.cells))
      deps.workbook.setCell(SHEETS.commitments.name, change.index, columnOf(table, column), value)
  warnings.push(...notes)
}

/**
 * Le risposte nuove del Modulo «Proponi un impegno» (T6): ognuna completa la riga scelta di «Impegni», senza mai
 * aggiungerne una, e resta in «Proposte di impegno» con l'esito. Prima si scrive la riga, poi la risposta: se il
 * giro si ferma in mezzo, il giro dopo riscrive la stessa riga con gli stessi valori.
 */
function readCommitmentResponses(
  deps: CycleDeps,
  form: CommitmentFormSource,
  table: Table,
  log: Table,
  context: CommitmentContext,
): CommitmentOutcomeRow[] {
  const fresh = freshResponses(form, log, 'ora')
  if (!fresh.length) return []
  // Gli avvisi della scheda li dà la lettura dopo le risposte: qui si leggerebbero due volte.
  const rows = readCommitments(table, { ...context, warnings: [] })
  const { outcomes, changes } = applyCommitmentResponses(fresh, rows, context)
  for (const change of changes)
    for (const [column, value] of Object.entries(change.cells))
      deps.workbook.setCell(SHEETS.commitments.name, change.index, columnOf(table, column), value)
  for (const { response, outcome } of outcomes) {
    const { answer } = response
    deps.workbook.appendRow(
      SHEETS.commitmentResponses.name,
      rowValues(log, {
        'id risposta': response.id,
        ora: response.submittedAt,
        impegno: answer.row,
        'cosa si fa': answer.what,
        'cantiere o GdL': answer.for,
        giornate: answer.days,
        'fino a quando': answer.until,
        tipo: answer.term,
        consegne: answer.deliverables,
        'chi verifica': answer.verifier,
        retribuzione: answer.pay,
        compenso: answer.fee,
        'compenso visibile ai soci': answer.feeVisible,
        'proposto da': answer.proposer,
        'proposto da (nome)': answer.proposerFirstName,
        'proposto da (cognome)': answer.proposerLastName,
        'proposto da (mail)': answer.proposerEmail,
        'come si lascia': answer.leave,
        'come si revoca': answer.revoke,
        'esito del controllo': outcome,
      }),
    )
  }
  return outcomes
}

function writeProjects(workbook: Workbook, table: Table, changes: ProjectChange[]) {
  const rows = new Map(table.rows.map((row) => [text(row.get('id')), row.index]))
  for (const change of changes) {
    const cells: Record<string, unknown> = {
      stato: stageCell(change.stage),
      'ultima novità': change.lastNews,
      'prossimo passo': change.nextStep,
      scadenza: change.dueOn ?? '',
      'serve aiuto': change.helpWanted,
      'aggiornato il': change.updatedAt,
      'chiuso il': change.closedAt ?? '',
    }
    const index = rows.get(change.id)
    if (change.isNew || index === undefined) {
      const values = { id: change.id, GdL: change.groupId, titolo: change.title, ...cells }
      workbook.appendRow(SHEETS.projects.name, rowValues(table, values))
    } else {
      for (const [column, value] of Object.entries(cells))
        workbook.setCell(SHEETS.projects.name, index, columnOf(table, column), value)
    }
  }
}

function formHealth(deps: CycleDeps, outcomes: ResponseOutcome[]): HealthRow {
  if (!deps.form)
    return {
      piece: HEALTH.form,
      status: 'da collegare',
      note: 'Il Modulo non è collegato: si lancia setupBussola dall’editor.',
    }
  const pending = readTable(deps.workbook, SHEETS.updates).rows.filter((row) =>
    text(row.get('esito del controllo')).startsWith(NOT_APPLIED),
  ).length
  const read = outcomes.length
  return {
    piece: HEALTH.form,
    status: pending ? 'da guardare' : 'a posto',
    note: `${read} ${read === 1 ? 'risposta letta' : 'risposte lette'}, ${pending} da controllare.`,
    updated: read > 0,
  }
}

/** `tableRead`: la scheda «Incontri» c'è e si legge; se no, le risposte restano nel Modulo e aspettano. */
function meetingFormHealth(
  deps: CycleDeps,
  outcomes: MeetingOutcome[],
  prefillError: string | null,
  tableRead: boolean,
): HealthRow {
  const piece = HEALTH.meetingForm
  if (!deps.meetingForm)
    return { piece, status: 'da collegare', note: 'Il Modulo non è collegato: si lancia setupBussola dall’editor.' }
  if (prefillError) return { piece, status: 'ferma', note: `Manca «Aggiungi un incontro»: ${prefillError}` }
  if (!tableRead)
    return {
      piece,
      status: 'da guardare',
      note: `Manca la scheda «${SHEETS.meetings.name}», o non si legge: le risposte aspettano nel Modulo. Vedi la riga del Foglio.`,
    }
  const rows = readTable(deps.workbook, SHEETS.meetings).rows
  const pending = rows.filter((row) => text(row.get('esito del controllo')).startsWith(NOT_APPLIED)).length
  const read = outcomes.length
  return {
    piece,
    status: pending ? 'da guardare' : 'a posto',
    note: `${read} ${read === 1 ? 'risposta letta' : 'risposte lette'}, ${pending} da controllare.`,
    updated: read > 0,
  }
}

/** Come per «Prossimo incontro»: `logRead` dice che le schede «Impegni» e «Proposte di impegno» ci sono. */
function commitmentFormHealth(
  deps: CycleDeps,
  outcomes: CommitmentOutcomeRow[],
  error: string | null,
  logRead: boolean,
): HealthRow {
  const piece = HEALTH.commitmentForm
  if (!deps.commitmentForm)
    return { piece, status: 'da collegare', note: 'Il Modulo non è collegato: si lancia setupBussola dall’editor.' }
  if (error) return { piece, status: 'da guardare', note: `L’elenco delle righe da scrivere non si aggiorna: ${error}` }
  if (!logRead)
    return {
      piece,
      status: 'da guardare',
      note:
        `Mancano le schede «${SHEETS.commitments.name}» o «${SHEETS.commitmentResponses.name}», o non si leggono: ` +
        'le risposte aspettano nel Modulo. Vedi la riga del Foglio.',
    }
  const rows = readTable(deps.workbook, SHEETS.commitmentResponses).rows
  const pending = rows.filter((row) => text(row.get('esito del controllo')).startsWith(NOT_APPLIED)).length
  const read = outcomes.length
  return {
    piece,
    status: pending ? 'da guardare' : 'a posto',
    note: `${read} ${read === 1 ? 'risposta letta' : 'risposte lette'}, ${pending} da controllare.`,
    updated: read > 0,
  }
}

/**
 * I numeri dei soci (da T4): dal Foglio soci, se è collegato, l'istantanea `v1/soci.json` con la sua riga di
 * «Salute», e la riga dell'ultima registrazione di un pagamento, da guardare oltre i 7 giorni. Un Foglio soci che non
 * si legge ferma solo questa parte.
 */
function membersHealth(
  soci: Soci,
  publishDeps: Parameters<typeof publishMembersSnapshot>[0],
  published: PublishResult[],
): HealthRow[] {
  if (soci.kind === 'none')
    return [
      {
        piece: HEALTH.members,
        status: 'da collegare',
        note: SOCI_MISSING,
      },
    ]
  if (soci.kind === 'unreadable')
    return [{ piece: HEALTH.members, status: 'ferma', note: `Il Foglio soci non si legge: ${soci.message}` }]
  try {
    const { sheets } = soci
    const content = buildMembersSnapshot(sheets.members, sheets.payments, sheets.settings.dues, publishDeps.today)
    const result = publishMembersSnapshot(publishDeps, content)
    published.push(result)
    const recorded = sheets.payments
      .filter((payment) => payment.method !== 'register' && payment.recordedOn)
      .sort((a, b) => a.recordedOn.localeCompare(b.recordedOn) || a.id.localeCompare(b.id))
    const last = recorded[recorded.length - 1]
    const daysAgo = last ? daysBetween(last.recordedOn, publishDeps.today) : null
    const lastRow: HealthRow = last
      ? {
          piece: HEALTH.lastPayment,
          status: daysAgo !== null && daysAgo > LAST_RECORDING_DAYS ? 'da guardare' : 'a posto',
          note: `${last.id}, registrato il ${italianDate(last.recordedOn)} da ${last.recordedBy || 'non si sa chi'}: ${daysAgo === 0 ? 'oggi' : daysAgo === 1 ? '1 giorno fa' : `${daysAgo} giorni fa`}.`,
          updatedOn: last.recordedOn,
        }
      : { piece: HEALTH.lastPayment, status: 'da guardare', note: 'Nessun pagamento registrato dalla segreteria.' }
    return [snapshotHealth(HEALTH.members, [], result), lastRow]
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return [{ piece: HEALTH.members, status: 'ferma', note: `Il Foglio soci non si legge: ${message}` }]
  }
}

/**
 * L'entrata dei soci (da T9): dal Foglio soci, l'elenco degli ingressi e le impronte dei link, ognuna con la sua
 * lista ammessa e la sua riga di «Salute»; più la riga dell'IBAN, che il sito mostra a chi non risulta in regola.
 * Senza il Foglio soci non c'è niente da dire: lo dice già la riga dei numeri.
 */
function entranceHealth(
  soci: Soci,
  publishDeps: Parameters<typeof publishEntrance>[0],
  published: PublishResult[],
): { rows: HealthRow[]; violations: string[] } {
  if (soci.kind === 'none') return { rows: [], violations: [] }
  const both = (row: Pick<HealthRow, 'status' | 'note'>): HealthRow[] => [
    { piece: HEALTH.entry, ...row },
    { piece: HEALTH.links, ...row },
  ]
  if (soci.kind === 'unreadable')
    return { rows: both({ status: 'ferma', note: `Il Foglio soci non si legge: ${soci.message}` }), violations: [] }
  const { settings } = soci.sheets
  const dues: HealthRow = siteDues(settings)
    ? { piece: HEALTH.dues, status: 'a posto', note: '' }
    : {
        piece: HEALTH.dues,
        status: 'da guardare',
        note: settings.iban
          ? 'L’IBAN nel Foglio soci, in «Impostazioni della segreteria», non sembra un IBAN: controllalo. Finché non va, «La tua quota non risulta» non dice come pagare.'
          : 'Manca l’IBAN: scrivilo nel Foglio soci, in «Impostazioni della segreteria». Finché manca, «La tua quota non risulta» non dice come pagare.',
      }
  if (!soci.links)
    return {
      rows: [...both(soci.linksProblem ?? { status: 'ferma', note: 'I link personali non si leggono.' }), dues],
      violations: [],
    }
  // Nell'ora dopo una scrittura della porta le impronte si riscrivono: la porta può aver scritto sopra un ritiro.
  const outcome = publishEntrance(
    publishDeps,
    {
      members: soci.sheets.members,
      payments: soci.sheets.payments,
      graceUntil: settings.dues.graceUntil,
      links: soci.links,
    },
    { rewriteLinks: soci.doorLately },
  )
  const row = (piece: string, key: string, { violations, result }: EntranceOutcome) => {
    if (result) published.push(result)
    return {
      health: snapshotHealth(piece, violations, result),
      violations: violations.map((violation) => `${key}: ${violation}`),
    }
  }
  const entry = row(HEALTH.entry, ENTRY_KEY, outcome.entry)
  const links = row(HEALTH.links, LINKS_KEY, outcome.links)
  return { rows: [entry.health, links.health, dues], violations: [...entry.violations, ...links.violations] }
}

function snapshotHealth(piece: string, violations: string[], result: PublishResult | undefined): HealthRow {
  if (violations.length)
    return { piece, status: 'ferma', note: `Pubblicazione ferma, niente è uscito: ${violations.join('; ')}` }
  if (result?.status === 'failed')
    return { piece, status: 'da guardare', note: `Cloudflare non risponde: riprovo al giro dopo. ${result.error}` }
  if (result?.status === 'written')
    return { piece, status: 'a posto', note: 'Pubblicata: era cambiata.', updated: true }
  return { piece, status: 'a posto', note: 'Uguale all’ultima: nessuna scrittura.' }
}

/**
 * La riga del sito quando qualche cantiere ne è rimasto fuori (withoutContacts): da guardare, col codice del cantiere e
 * la colonna. Il testo del cantiere non si ripete: in «Salute» finirebbe proprio il contatto. Una pubblicazione ferma
 * resta ferma, e dice già il suo perché.
 */
function withRemoved(row: HealthRow, removed: readonly RemovedProject[]): HealthRow {
  if (!removed.length || row.status === 'ferma') return row
  const byProject = new Map<string, string[]>()
  for (const { id, column, problem } of removed)
    byProject.set(id, [...(byProject.get(id) ?? []), `${problem} in «${column}»`])
  const list = [...byProject].map(([id, problems]) => `${id} (${problems.join(', ')})`).join(', ')
  const one = byProject.size === 1
  const note = one
    ? `Sul sito dei soci manca 1 cantiere: ${list}. Correggilo nel Foglio: torna al giro dopo.`
    : `Sul sito dei soci mancano ${byProject.size} cantieri: ${list}. Correggili nel Foglio: tornano al giro dopo.`
  return { ...row, status: 'da guardare', note: row.status === 'a posto' ? note : `${row.note} ${note}` }
}

/** Una lista ricordata che non si legge vale come nessuna: la nota ridà la lista intera. */
function savedList(value: string | null): string[] | null {
  if (!value) return null
  try {
    const list: unknown = JSON.parse(value)
    return Array.isArray(list) && list.every((item) => typeof item === 'string') ? list : null
  } catch {
    return null
  }
}

/**
 * La riga della lista di Access. Si ricordano nelle proprietà dello script, come la pubblicazione: la lista che la riga
 * ha mostrato, quella che chi cura la Bussola ha detto di avere messo in Cloudflare (scrivendo «fatto» nella casella
 * «nota»), e da quando. La casella si legge un attimo prima di riscriverla, così un «fatto» scritto mentre il giro gira
 * non si perde. La lista allineata e il suo giorno si salvano subito, prima di scrivere «Salute»: se «Salute» si ferma
 * a metà dopo aver già riscritto la riga, il «fatto» che c'era non si perde, e il giro dopo non torna a «Da copiare».
 * Se si ferma prima, la casella dice ancora «fatto», e il giro dopo trova la stessa lista. La lista mostrata si ricorda
 * con `remember`, dopo aver scritto «Salute»: se il giro si ferma prima, il cambio lo segna il giro dopo.
 */
function accessRow(
  deps: CycleDeps,
  people: PersonRow[],
  today: CalendarDate,
): { row: HealthRow; remember: () => void } {
  const name = (what: string) => `access:${deps.scope}:${what}`
  const list = accessList(people)
  const alignedOn = deps.state.get(name('allineata il'))
  const written = readTable(deps.workbook, SHEETS.health).rows.find((row) => text(row.get('pezzo')) === HEALTH.access)
  const seen = {
    shown: savedList(deps.state.get(name('lista'))),
    aligned: savedList(deps.state.get(name('allineata'))),
    alignedOn: alignedOn && isCalendarDate(alignedOn) ? alignedOn : null,
    written: text(written?.get('nota')),
  }
  const health = accessHealth(list, seen, today)
  if (health.aligned !== seen.aligned || health.alignedOn !== seen.alignedOn) {
    deps.state.set(name('allineata'), JSON.stringify(health.aligned))
    if (health.alignedOn) deps.state.set(name('allineata il'), health.alignedOn)
  }
  return {
    row: { piece: HEALTH.access, status: health.status, note: health.note, updated: health.changed },
    remember() {
      if (health.changed) deps.state.set(name('lista'), JSON.stringify(list))
    },
  }
}

export function writeHealth(deps: Pick<CycleDeps, 'workbook' | 'now'>, rows: HealthRow[]) {
  const table = readTable(deps.workbook, SHEETS.health)
  for (const row of rows) {
    const checked = row.checkedOn === undefined ? deps.now : row.checkedOn ? italianDate(row.checkedOn) : ''
    const values: Record<string, unknown> = row.keepChecked
      ? { stato: row.status, nota: row.note }
      : { stato: row.status, 'ultimo controllo': checked, nota: row.note }
    if (row.updated) values['ultimo aggiornamento'] = deps.now
    if (row.updatedOn) values['ultimo aggiornamento'] = italianDate(row.updatedOn)
    const existing = table.rows.find((candidate) => text(candidate.get('pezzo')) === row.piece)
    if (existing)
      for (const [column, value] of Object.entries(values))
        deps.workbook.setCell(SHEETS.health.name, existing.index, columnOf(table, column), value)
    else deps.workbook.appendRow(SHEETS.health.name, rowValues(table, { pezzo: row.piece, ...values }))
  }
}
