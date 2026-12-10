// La pulizia dei dati scaduti (T8), fra i lavori di ogni mese della segreteria (monthly.ts): applica le righe «la
// pulizia» della tabella dei tempi di conservazione (cartamodello), le stesse dell'informativa, e solo quelle. Ogni
// scheda va per sé: una che non si legge si dice in «Oggi» e si riprova la notte dopo, e le altre vanno avanti.
// Ciò che toglie non torna, quindi nel dubbio non toglie:
// - una riga senza una data buona resta, e «Da controllare» lo dice;
// - subito prima di togliere rilegge la scheda, e se una riga non è più quella letta si ferma;
// - di una risposta a un Modulo toglie prima la risposta, poi la riga: il giro riconosce le risposte già lette dalla
//   riga, e senza la riga rileggerebbe quella rimasta nel Modulo e la riscriverebbe (cycle.ts, freshResponses);
// - spenta, com'è di partenza, conta e scrive quanto toglierebbe, senza toccare niente (proprietà CLEANUP_ENABLED).
// Nello stato e nel registro ci sono solo nomi di schede, numeri di riga e conti. Tutto entra come parametro.
import type { CalendarDate } from '@bussola/condiviso'
import { forgetLogRows } from './access-log.ts'
import { monthOf } from './agenda.ts'
import { STATUS_WORDS } from './commitments.ts'
import {
  columnOf,
  ContentError,
  readCalendarDate,
  readTable,
  SHEETS,
  text,
  type SheetSpec,
  type Table,
  type TableRow,
  type ToCalendarDate,
  type Workbook,
} from './content.ts'
import { COMMITMENT_FORM, MEETING_FORM, UPDATE_FORM } from './form.ts'
import { SOCI_SHEETS } from './members.ts'
import { contactIn } from './personal-data.ts'
import type { PublishState } from './publish.ts'
import { italianDate } from './receipt.ts'
import { JOIN_REQUESTS_AREA } from './usage.ts'

/** I mesi di conservazione: la tabella dei tempi del cartamodello, e l'informativa. */
export const KEPT_MONTHS = {
  leftContacts: 12,
  payments: 120,
  dispatch: 24,
  formResponses: 24,
  accessLog: 24,
  privacyLog: 60,
  links: 12,
  commitmentActivity: 12,
  proposer: 24,
  commitments: 120,
  joinRequests: 12,
} as const

/**
 * Prima di questo giorno una data è uno sbaglio: la Bussola nasce nel 2026, e un'ora scritta al posto di un giorno
 * arriva da Google come il 30/12/1899.
 */
export const EARLIEST_DATE: CalendarDate = '2015-01-01'

/** Dove sta lo stato della pulizia, nelle proprietà dello script. */
export const CLEANUP_STATE_KEY = 'segreteria:pulizia'

/** Un Foglio da cui si possono togliere delle righe. */
export type CleanupWorkbook = Workbook & {
  /** Toglie `count` righe da `start`: contano da 0, con l'intestazione nella riga 0. */
  deleteRows(sheet: string, start: number, count: number): void
}

/** Le risposte di un Modulo, viste dalla pulizia. Ciò che `remove` toglie non torna (`Form.deleteResponse`). */
export type FormArchive = {
  responses(): { id: string; submittedAt: Date }[]
  remove(id: string): void
}

export type CleanupDeps = {
  content: CleanupWorkbook
  soci: CleanupWorkbook
  /** I tre Moduli di cui il motore legge le risposte; null se non è collegato. */
  forms: { updates: FormArchive | null; meetings: FormArchive | null; commitments: FormArchive | null }
  state: PublishState
  today: CalendarDate
  toCalendarDate: ToCalendarDate
  /** L'interruttore del titolare, la proprietà CLEANUP_ENABLED: spenta, conta e non tocca niente. */
  enabled: boolean
}

/** Quanto ha tolto, o toglierebbe, da una scheda o da un Modulo. `cleared` sono righe con delle celle svuotate. */
export type CleanupCount = { name: string; removed: number; cleared: number; responses: number }

export type CleanupState = {
  /** Il mese «AAAA-MM» e il giorno dell'ultimo giro. */
  month: string
  ranOn: CalendarDate
  /** Ha tolto davvero; se no, ha solo contato. */
  applied: boolean
  /** La somma del mese, se ha tolto; l'ultimo conto, se ha solo contato. Solo ciò che non è zero. */
  counts: CleanupCount[]
  /** Le righe che restano perché la pulizia non sa se sono scadute: una frase per motivo, per «Da controllare». */
  kept: string[]
  /** Ciò che non è riuscito: la notte dopo riprova. */
  failed: string[]
}

/** Quante frasi e quanto lunghe: lo stato sta in una proprietà dello script, che tiene 9 kB. */
const MAX_PHRASES = 12
const MAX_PHRASE = 200
/** Quanti numeri di riga si dicono in una frase. */
const SHOWN_ROWS = 5

/** Lo stesso giorno, `months` mesi prima; se quel mese è più corto, il suo ultimo giorno. */
export function monthsBefore(date: CalendarDate, months: number): CalendarDate {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const target = month - 1 - months
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, target, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

const CONTACT_COLUMN =
  /(^|[^\p{L}])(e-?mail|mail|pec|tel|cell|whatsapp|telegram|fax)([^\p{L}]|$)|posta elettronica|telefon|cellular/iu

/**
 * Una colonna di «Soci» per una mail o un telefono. Non bastano «mail» e «telefono»: le colonne in più del libro soci
 * passano con la migrazione, in fondo («telefono (2)», «Cellulare», «seconda mail»).
 */
export const isContactColumn = (name: unknown): boolean => typeof name === 'string' && CONTACT_COLUMN.test(name)

const YES_OR_NO = /^(?:s[iì]|no|x|vero|falso)$/iu

/**
 * Cosa si svuota in una colonna così. «mail» e «telefono» sempre; in una colonna in più no, se è una data («Mail inviata
 * il»), un sì o un no («Gruppo WhatsApp»): non è un contatto, e ciò che la pulizia toglie non torna.
 */
function isContactCell(column: string, value: unknown, toCalendarDate: ToCalendarDate): boolean {
  const written = text(value)
  if (!written || column === 'mail' || column === 'telefono') return written !== ''
  if (typeof value === 'boolean' || value instanceof Date || YES_OR_NO.test(written)) return false
  return typeof readCalendarDate(written, toCalendarDate) !== 'string'
}

/** Una colonna di «Soci» dove un contatto può stare con altro: i testi della segreteria, «Contatti», «Recapito». */
const MIXED_COLUMN = /^(?:not[ae]|osservazion|annotazion|comment)|contatt|recapit/iu

/** La riga è ancora quella letta: le stesse celle, vuote in fondo comprese; due date uguali sono la stessa cella. */
function sameCells(before: readonly unknown[], now: readonly unknown[] | undefined): boolean {
  if (!now) return false
  const same = (a: unknown, b: unknown) =>
    a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? '') === (b ?? '')
  for (let column = 0; column < Math.max(before.length, now.length); column++)
    if (!same(before[column], now[column])) return false
  return true
}

type ReadRow = Pick<TableRow, 'index' | 'cells'>

/** Rilegge la scheda, e si ferma se una delle righe non è più quella letta: ordinata, spostata, cambiata, tolta. */
function checkUnchanged(workbook: Workbook, sheet: string, rows: readonly ReadRow[]): void {
  const now = workbook.values(sheet) ?? []
  if (rows.some((row) => row.index < 1 || !sameCells(row.cells, now[row.index])))
    throw new ContentError(`«${sheet}» è cambiata mentre la pulizia lavorava: non ha tolto niente.`)
}

/**
 * Toglie quelle righe, a blocchi e dal basso, così gli indici di quelle sopra non cambiano. `removed` arriva dopo ogni
 * blocco: se Google si ferma a metà, ciò che è già tolto si sa.
 */
export function removeRows(
  workbook: CleanupWorkbook,
  sheet: string,
  rows: readonly ReadRow[],
  removed: (count: number) => void = () => undefined,
): void {
  if (!rows.length) return
  checkUnchanged(workbook, sheet, rows)
  const indexes = [...new Set(rows.map((row) => row.index))].sort((a, b) => b - a)
  let start = 0
  while (start < indexes.length) {
    let end = start
    while (end + 1 < indexes.length && (indexes[end + 1] ?? 0) === (indexes[end] ?? 0) - 1) end++
    workbook.deleteRows(sheet, indexes[end] ?? 0, end - start + 1)
    removed(end - start + 1)
    start = end + 1
  }
}

/** Svuota le celle di quelle righe. `cleared` arriva dopo ogni riga. */
function clearCells<Row extends ReadRow>(
  workbook: Workbook,
  sheet: string,
  rows: readonly Row[],
  columns: (row: Row) => readonly number[],
  cleared: () => void,
): void {
  if (!rows.length) return
  checkUnchanged(workbook, sheet, rows)
  for (const row of rows) {
    for (const column of columns(row)) workbook.setCell(sheet, row.index, column, '')
    cleared()
  }
}

/** Scaduta, da tenere, o in dubbio: allora resta, e la frase dice perché. */
type Verdict = 'expired' | 'fresh' | { doubt: string }

const doubtfulDate = (column: string): Verdict => ({ doubt: `la data in «${column}» manca o non torna` })

/** Una data buona: null se la cella è vuota, undefined se non si legge o se è di prima del 2015. */
function goodDate(value: unknown, toCalendarDate: ToCalendarDate): CalendarDate | null | undefined {
  const date = readCalendarDate(value, toCalendarDate)
  return date && date < EARLIEST_DATE ? undefined : date
}

/** «riga 3», «righe 3 e 7», «righe 2, 3, 4, 5, 6 e altre 395». */
function rowsText(numbers: readonly number[]): string {
  const [first = 0] = numbers
  if (numbers.length === 1) return `riga ${first}`
  if (numbers.length > SHOWN_ROWS)
    return `righe ${numbers.slice(0, SHOWN_ROWS).join(', ')} e altre ${numbers.length - SHOWN_ROWS}`
  return `righe ${numbers.slice(0, -1).join(', ')} e ${numbers[numbers.length - 1]}`
}

const shorten = (phrase: string) => (phrase.length > MAX_PHRASE ? `${phrase.slice(0, MAX_PHRASE - 1)}…` : phrase)

/** Un giro: il conto, le frasi, e gli aiuti che ogni scheda usa. */
class CleanupRun {
  readonly counts: CleanupCount[] = []
  readonly kept: string[] = []
  readonly failed: string[] = []
  readonly deps: CleanupDeps

  constructor(deps: CleanupDeps) {
    this.deps = deps
  }

  /** Il giorno prima del quale un dato di `months` mesi è scaduto: il giorno in cui li compie resta ancora. */
  before(months: number): CalendarDate {
    return monthsBefore(this.deps.today, months)
  }

  date(value: unknown): CalendarDate | null | undefined {
    return goodDate(value, this.deps.toCalendarDate)
  }

  add(name: string, what: 'removed' | 'cleared' | 'responses', count: number): void {
    if (!count) return
    let part = this.counts.find((candidate) => candidate.name === name)
    if (!part) this.counts.push((part = { name, removed: 0, cleared: 0, responses: 0 }))
    part[what] += count
  }

  /** Un pezzo della pulizia: se si ferma, lo si dice e gli altri vanno avanti. Dice se è riuscito. */
  attempt(name: string, work: () => void): boolean {
    try {
      work()
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.failed.push(message.startsWith(name) ? message : `${name}: ${message}`)
      return false
    }
  }

  /** La scheda, con le colonne che servono alla pulizia. Se manca, o è rinominata, si dice: resterebbe com'è per sempre. */
  open(workbook: Workbook, spec: SheetSpec, required: readonly string[]): Table {
    const values = workbook.values(spec.name)
    if (!values) throw new ContentError(`«${spec.name}»: la scheda non c’è.`)
    return readTable({ values: () => values }, { ...spec, required })
  }

  /** Le righe scadute, e quelle in dubbio per motivo. */
  sort(table: Table, judge: (row: TableRow) => Verdict): { expired: TableRow[]; doubts: Map<string, TableRow[]> } {
    const expired: TableRow[] = []
    const doubts = new Map<string, TableRow[]>()
    for (const row of table.rows) {
      const verdict = judge(row)
      if (verdict === 'expired') expired.push(row)
      else if (verdict !== 'fresh') doubts.set(verdict.doubt, [...(doubts.get(verdict.doubt) ?? []), row])
    }
    return { expired, doubts }
  }

  /** Le frasi delle righe in dubbio, coi numeri che le righe hanno adesso: quelle tolte sopra non contano più. */
  doubts(sheet: string, doubts: ReadonlyMap<string, readonly TableRow[]>, removed: readonly TableRow[] = []): void {
    for (const [why, rows] of doubts) {
      const numbers = rows.map((row) => row.index + 1 - removed.filter((gone) => gone.index < row.index).length)
      this.kept.push(
        `«${sheet}», ${rowsText(numbers)}: ${why}. La pulizia non ${rows.length === 1 ? 'la' : 'le'} tocca.`,
      )
    }
  }

  /** Toglie le righe scadute della scheda, o le conta; `removed` arriva dopo ogni blocco tolto davvero. */
  remove(
    workbook: CleanupWorkbook,
    table: Table,
    judge: (row: TableRow) => Verdict,
    removed?: (count: number) => void,
  ): void {
    const { expired, doubts } = this.sort(table, judge)
    const sheet = table.spec.name
    const gone = this.deps.enabled ? expired : []
    if (!this.deps.enabled) this.add(`«${sheet}»`, 'removed', expired.length)
    try {
      removeRows(workbook, sheet, gone, (count) => {
        this.add(`«${sheet}»`, 'removed', count)
        removed?.(count)
      })
    } catch (error) {
      this.doubts(sheet, doubts)
      throw error
    }
    this.doubts(sheet, doubts, gone)
  }

  /** Svuota le celle delle righe scadute, o le conta. */
  clear(
    workbook: CleanupWorkbook,
    table: Table,
    rows: readonly TableRow[],
    columns: (row: TableRow) => readonly number[],
  ): void {
    const name = `«${table.spec.name}»`
    if (this.deps.enabled) clearCells(workbook, table.spec.name, rows, columns, () => this.add(name, 'cleared', 1))
    else this.add(name, 'cleared', rows.length)
  }

  /** La regola più comune: una colonna con la data, e i mesi da quel giorno. */
  byDate(column: string, months: number, options: { openIfBlank?: boolean } = {}): (row: TableRow) => Verdict {
    const threshold = this.before(months)
    return (row) => {
      const date = this.date(row.get(column))
      if (date === null && options.openIfBlank) return 'fresh'
      if (!date) return doubtfulDate(column)
      return date < threshold ? 'expired' : 'fresh'
    }
  }

  /** Una scheda di cui si tolgono le righe, con la sua regola. Dice se è riuscito. */
  sheet(
    workbook: CleanupWorkbook,
    spec: SheetSpec,
    required: readonly string[],
    judge: (row: TableRow) => Verdict,
    removed?: (count: number) => void,
  ): boolean {
    return this.attempt(`«${spec.name}»`, () =>
      this.remove(workbook, this.open(workbook, spec, required), judge, removed),
    )
  }
}

/** «Soci»: mail e telefono di chi ha receduto da più di 12 mesi. Nome e date restano, che la legge chiede. */
function cleanLeftContacts(run: CleanupRun): void {
  const spec = SOCI_SHEETS.members
  run.attempt(`«${spec.name}»`, () => {
    const table = run.open(run.deps.soci, spec, ['receduto il'])
    const header = [...table.header]
    const contacts = header.filter(([name]) => isContactColumn(name))
    const toClear = (row: TableRow) =>
      contacts.flatMap(([name, column]) =>
        isContactCell(name, row.cells[column], run.deps.toCalendarDate) ? [column] : [],
      )
    const judge = run.byDate('receduto il', KEPT_MONTHS.leftContacts, { openIfBlank: true })
    const { expired, doubts } = run.sort(table, (row) => (toClear(row).length ? judge(row) : 'fresh'))
    run.doubts(spec.name, doubts)
    // Dove può esserci altro un contatto non si svuota, e lo si dice finché qualcuno lo toglie.
    const left = table.rows.filter((row) => judge(row) === 'expired')
    const holds = (row: TableRow, column: number) => contactIn(text(row.cells[column])) !== null
    const holding = header.filter(
      ([name, column]) => MIXED_COLUMN.test(name) && !isContactColumn(name) && left.some((row) => holds(row, column)),
    )
    const noted = left.filter((row) => holding.some(([, column]) => holds(row, column)))
    if (noted.length)
      run.kept.push(
        `«${spec.name}», ${rowsText(noted.map((row) => row.index + 1))}: in ${holding.map(([name]) => `«${name}»`).join(' e ')} ` +
          'c’è una mail o un telefono di chi ha receduto da più di 12 mesi. Si toglie a mano.',
      )
    run.clear(run.deps.soci, table, expired, toClear)
  })
}

/**
 * «Pagamenti»: 10 anni, dalla data più recente fra quella del pagamento, la registrazione, i contanti ricevuti e la
 * fine dell'anno per cui vale: le quote venute dal libro soci hanno solo l'anno e la registrazione.
 */
function paymentVerdict(run: CleanupRun): (row: TableRow) => Verdict {
  const threshold = run.before(KEPT_MONTHS.payments)
  return (row) => {
    const dates = ['data', 'registrato il', 'contanti ricevuti il'].map((column) => run.date(row.get(column)))
    const year = /^\d{4}$/.exec(text(row.get("vale per l'anno")))?.[0]
    const known = dates.filter((date): date is CalendarDate => typeof date === 'string')
    if (year) known.push(`${year}-12-31`)
    const last = known.sort()[known.length - 1]
    if (last && last >= threshold) return 'fresh'
    if (!last || last < EARLIEST_DATE || dates.includes(undefined))
      return { doubt: 'le date del pagamento mancano o non tornano' }
    return 'expired'
  }
}

/** «Estratto conto»: l'anno in corso e quello prima. Una data che non si legge la dice già «Da controllare». */
function bankVerdict(run: CleanupRun): (row: TableRow) => Verdict {
  const from = `${Number(run.deps.today.slice(0, 4)) - 1}-01-01`
  return (row) => {
    const date = readCalendarDate(row.get('data'), run.deps.toCalendarDate)
    if (!date) return 'fresh'
    if (date < EARLIEST_DATE) return doubtfulDate('data')
    return date < from ? 'expired' : 'fresh'
  }
}

/**
 * «Link personali»: 12 mesi dalla scadenza; di un link ritirato, dal ritiro, anche se era già scaduto. È la riga
 * ritirata a tenere fuori il telefono che si ricordava da prima (`linkVersion`, member-links.ts): i 12 mesi sono sempre
 * più dei 365 giorni del cookie (`SESSION_DAYS`), e una prova tiene insieme i due numeri.
 */
function linkVerdict(run: CleanupRun): (row: TableRow) => Verdict {
  const expired = run.byDate('scade il', KEPT_MONTHS.links)
  const retired = run.byDate('ritirato il', KEPT_MONTHS.links)
  return (row) => (text(row.get('ritirato il')) ? retired(row) : expired(row))
}

/**
 * Un Modulo, e la scheda dove il giro scrive le sue risposte: prima le risposte di più di 24 mesi escono dal Modulo,
 * poi escono le righe scadute la cui risposta nel Modulo non c'è più. Senza sapere cosa c'è nel Modulo nessuna riga si
 * tocca. «Prossimo incontro» non ha una scheda da pulire: «Incontri» non ha dati di persone, e resta.
 */
function cleanForm(run: CleanupRun, title: string, archive: FormArchive | null, spec: SheetSpec | null): void {
  const threshold = run.before(KEPT_MONTHS.formResponses)
  const form = `Modulo «${title}»`
  let left: Set<string> | null = null
  const answered = run.attempt(form, () => {
    if (!archive) return
    const all = archive.responses()
    const old = all.filter((response) => run.deps.toCalendarDate(response.submittedAt) < threshold)
    for (const response of old) {
      if (run.deps.enabled) archive.remove(response.id)
      run.add(form, 'responses', 1)
    }
    left = new Set(all.filter((response) => !old.includes(response)).map((response) => response.id))
  })
  if (!spec || !answered) return
  const inForm = left as Set<string> | null
  const judge = run.byDate('ora', KEPT_MONTHS.formResponses)
  run.attempt(`«${spec.name}»`, () => {
    const table = run.open(run.deps.content, spec, ['id risposta', 'ora'])
    if (!inForm) {
      if (run.sort(table, judge).expired.length)
        throw new ContentError(`il Modulo «${title}» non è collegato, e le righe scadute restano.`)
      return
    }
    run.remove(run.deps.content, table, (row) => {
      const verdict = judge(row)
      if (verdict !== 'expired') return verdict
      const id = text(row.get('id risposta'))
      return id && inForm.has(id) ? { doubt: 'la risposta è ancora nel Modulo' } : 'expired'
    })
  })
}

/** Da quando ogni impegno è chiuso: null se è vivo, undefined se è chiuso o respinto senza una data buona. */
function closings(run: CleanupRun, table: Table): Map<string, CalendarDate | null | undefined> {
  const closed = new Map<string, CalendarDate | null | undefined>()
  for (const row of table.rows) {
    const id = text(row.get('id'))
    const status = STATUS_WORDS.read(row.get('stato'))
    const ended = status === 'closed' || status === 'rejected'
    const date = ended ? run.date(row.get('chiuso il')) || undefined : null
    // Lo stesso id due volte: vivo se uno è vivo, in dubbio se uno è in dubbio, se no la chiusura più recente.
    const before = closed.get(id)
    if (!closed.has(id)) closed.set(id, date)
    else if (before === null || date === null) closed.set(id, null)
    else if (before === undefined || date === undefined) closed.set(id, undefined)
    else closed.set(id, before > date ? before : date)
  }
  return closed
}

/**
 * Gli impegni: le righe delle candidature, delle consegne e di «A che punto sono» 12 mesi dopo la chiusura; nome,
 * cognome e mail di chi propone 24 mesi dopo «proposto il», e il numero socio resta; la riga intera 10 anni dopo la
 * chiusura, e solo se le tre schede collegate si sono potute guardare.
 */
function cleanCommitments(run: CleanupRun): void {
  const { content } = run.deps
  const spec = SHEETS.commitments
  const names = ['proposto da (nome)', 'proposto da (cognome)', 'proposto da (mail)'] as const
  let table: Table | null = null
  run.attempt(`«${spec.name}»`, () => {
    table = run.open(content, spec, ['id', 'stato', 'chiuso il', 'proposto il', ...names])
  })
  const commitments = table as Table | null
  if (!commitments) return
  const closed = closings(run, commitments)

  const threshold = run.before(KEPT_MONTHS.commitmentActivity)
  const linked = [SHEETS.applications, SHEETS.deliveries, SHEETS.progressNotes].map((activity) =>
    run.sheet(content, activity, ['impegno'], (row) => {
      const id = text(row.get('impegno'))
      const closedOn = closed.get(id)
      if (!closed.has(id)) return { doubt: 'l’impegno non è in «Impegni»' }
      if (closedOn === null) return 'fresh'
      if (closedOn === undefined)
        return { doubt: 'l’impegno è chiuso o respinto, e la data in «chiuso il» manca o non torna' }
      return closedOn < threshold ? 'expired' : 'fresh'
    }),
  )

  run.attempt(`«${spec.name}»`, () => {
    const tenYears = run.before(KEPT_MONTHS.commitments)
    const over = (row: TableRow) => {
      const closedOn = STATUS_WORDS.read(row.get('stato')) === 'closed' ? run.date(row.get('chiuso il')) : null
      return typeof closedOn === 'string' && closedOn < tenYears
    }
    const old = commitments.rows.filter(over)
    const gone = linked.every(Boolean) ? old : []
    const proposed = run.byDate('proposto il', KEPT_MONTHS.proposer)
    const { expired, doubts } = run.sort(commitments, (row) =>
      names.some((name) => text(row.get(name))) ? proposed(row) : 'fresh',
    )
    // Prima le celle, che non spostano le righe; una riga che se ne va intera non si svuota.
    const columns = names.map((name) => columnOf(commitments, name))
    run.clear(
      content,
      commitments,
      expired.filter((row) => !gone.includes(row)),
      () => columns,
    )
    run.remove(content, commitments, (row) => {
      if (!old.includes(row)) return 'fresh'
      return gone.length ? 'expired' : { doubt: 'le schede collegate non si sono potute guardare tutte' }
    })
    for (const [why, rows] of doubts)
      doubts.set(
        why,
        rows.filter((row) => !gone.includes(row)),
      )
    run.doubts(spec.name, doubts, run.deps.enabled ? gone : [])
  })
}

/** «Richieste GdL»: 12 mesi, e solo se il conto di quel mese è in «Uso», che resta (usage.ts). */
function cleanJoinRequests(run: CleanupRun): void {
  const { content } = run.deps
  const spec = SHEETS.joinRequests
  run.attempt(`«${spec.name}»`, () => {
    const table = run.open(content, spec, ['quando'])
    const counted = new Set(
      run
        .open(content, SHEETS.usage, ['mese', 'area'])
        .rows.filter((row) => text(row.get('area')) === JOIN_REQUESTS_AREA)
        .map((row) => text(row.get('mese'))),
    )
    const judge = run.byDate('quando', KEPT_MONTHS.joinRequests)
    run.remove(content, table, (row) => {
      const verdict = judge(row)
      const month = monthOf(run.date(row.get('quando')) ?? '')
      return verdict === 'expired' && !counted.has(month) ? { doubt: 'il conto del mese non è in «Uso»' } : verdict
    })
  })
}

/** Uno stato salvato, se ha la forma giusta; null se non c'è o non si legge. */
export function readCleanupState(state: Pick<PublishState, 'get'>): CleanupState | null {
  try {
    const saved: unknown = JSON.parse(state.get(CLEANUP_STATE_KEY) ?? 'null')
    if (typeof saved !== 'object' || saved === null) return null
    const { month, ranOn, applied, counts, kept, failed } = saved as Record<string, unknown>
    const isPhrases = (value: unknown): value is string[] =>
      Array.isArray(value) && value.every((item) => typeof item === 'string')
    const isCounts = (value: unknown): value is CleanupCount[] =>
      Array.isArray(value) &&
      value.every((item: unknown) => {
        if (typeof item !== 'object' || item === null) return false
        const { name, removed, cleared, responses } = item as Record<string, unknown>
        return typeof name === 'string' && [removed, cleared, responses].every((count) => typeof count === 'number')
      })
    if (typeof month !== 'string' || typeof ranOn !== 'string' || typeof applied !== 'boolean') return null
    if (!isCounts(counts) || !isPhrases(kept) || !isPhrases(failed)) return null
    return { month, ranOn, applied, counts, kept, failed }
  } catch {
    return null
  }
}

/** Una volta al mese; di nuovo se è stata accesa dopo, o se qualcosa non è riuscito o è in dubbio. */
function isDue(previous: CleanupState | null, month: string, enabled: boolean): boolean {
  if (!previous || previous.month !== month) return true
  if (enabled !== previous.applied) return enabled
  return previous.failed.length > 0 || previous.kept.length > 0
}

export function runCleanup(deps: CleanupDeps): { ran: boolean; lines: string[] } {
  const month = monthOf(deps.today)
  const previous = readCleanupState(deps.state)
  if (!month || !isDue(previous, month, deps.enabled)) return { ran: false, lines: [] }
  const run = new CleanupRun(deps)
  // Ciò che ha già tolto questo mese: quello di stanotte si somma. Un conto a vuoto invece si rifà da capo.
  if (previous?.month === month && previous.applied && deps.enabled)
    run.counts.push(...previous.counts.map((part) => ({ ...part })))

  const { soci } = deps
  cleanLeftContacts(run)
  run.sheet(
    soci,
    SOCI_SHEETS.payments,
    ['data', 'registrato il', 'contanti ricevuti il', "vale per l'anno"],
    paymentVerdict(run),
  )
  run.sheet(soci, SOCI_SHEETS.bank, ['data'], bankVerdict(run))
  run.sheet(soci, SOCI_SHEETS.dispatch, ['mandato il'], run.byDate('mandato il', KEPT_MONTHS.dispatch))
  cleanForm(run, UPDATE_FORM.title, deps.forms.updates, SHEETS.updates)
  cleanForm(run, MEETING_FORM.title, deps.forms.meetings, null)
  cleanForm(run, COMMITMENT_FORM.title, deps.forms.commitments, SHEETS.commitmentResponses)
  run.sheet(soci, SOCI_SHEETS.accessLog, ['quando'], run.byDate('quando', KEPT_MONTHS.accessLog), (removed) =>
    forgetLogRows(deps.state, removed),
  )
  run.sheet(
    soci,
    SOCI_SHEETS.privacyLog,
    ['chiuso il'],
    run.byDate('chiuso il', KEPT_MONTHS.privacyLog, { openIfBlank: true }),
  )
  run.sheet(soci, SOCI_SHEETS.links, ['scade il', 'ritirato il'], linkVerdict(run))
  cleanCommitments(run)
  cleanJoinRequests(run)

  const state: CleanupState = {
    month,
    ranOn: deps.today,
    applied: deps.enabled,
    counts: run.counts,
    kept: run.kept.slice(0, MAX_PHRASES).map(shorten),
    failed: run.failed.slice(0, MAX_PHRASES).map(shorten),
  }
  deps.state.set(CLEANUP_STATE_KEY, JSON.stringify(state))
  const view = cleanupView(state, deps.enabled)
  return {
    ran: true,
    lines: [`Pulizia dei dati scaduti. ${view.text}`, ...view.parts, ...view.problems, ...state.kept],
  }
}

/** La pulizia come la mostra «Oggi». Le righe in dubbio vanno in «Da controllare». */
export type OfficeCleanup = {
  /** «Ultimo giro, 01/12/2026: nel mese ha tolto 9 righe…». */
  text: string
  /** Una voce per scheda o Modulo, con quanto ha tolto o toglierebbe. */
  parts: string[]
  /** Ciò che non è riuscito: riprova ogni notte. */
  problems: string[]
}

const several = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const rowCount = (count: number) => several(count, 'riga', 'righe')

/** «a», «a e b», «a, b e c». */
const listText = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}` : (items[0] ?? '')

/** Le celle che la pulizia svuota senza togliere la riga, per scheda. */
const CLEARED_WORDS: Record<string, string> = {
  [`«${SOCI_SHEETS.members.name}»`]: 'mail e telefono',
  [`«${SHEETS.commitments.name}»`]: 'nome, cognome e mail di chi propone',
}

/** Ciò che «Oggi» scrive dell'ultimo giro. `enabled` è l'interruttore di adesso, che può essere cambiato dopo. */
export function cleanupView(state: CleanupState | null, enabled: boolean): OfficeCleanup {
  const off = 'spenta: conta e non toglie niente. La accende chi cura la Bussola.'
  if (!state)
    return { text: `${enabled ? 'È accesa.' : `È ${off}`} Il primo giro è stanotte.`, parts: [], problems: [] }
  const { applied, counts } = state
  const total = (what: 'removed' | 'cleared' | 'responses') => counts.reduce((sum, part) => sum + part[what], 0)
  const [removed, cleared, responses] = [total('removed'), total('cleared'), total('responses')]
  const deeds = [
    removed && `${applied ? 'tolto' : 'toglierebbe'} ${rowCount(removed)}`,
    cleared && `${applied ? 'svuotato' : 'svuoterebbe'} i contatti in ${rowCount(cleared)}`,
    responses && `${applied ? 'cancellato' : 'cancellerebbe'} ${several(responses, 'risposta', 'risposte')} dai Moduli`,
  ].filter((deed): deed is string => typeof deed === 'string')
  const done = deeds.length ? `${applied ? 'nel mese ha ' : ''}${listText(deeds)}.` : 'niente da togliere.'
  const now = enabled ? (applied ? '' : 'È accesa: toglie da stanotte. ') : `${applied ? 'Adesso è' : 'È'} ${off} `
  return {
    text: `${now}Ultimo giro, ${italianDate(state.ranOn)}: ${done}`,
    parts: counts.map((part) => {
      const pieces = [
        part.removed && rowCount(part.removed),
        part.cleared && `${CLEARED_WORDS[part.name] ?? 'celle svuotate'} in ${rowCount(part.cleared)}`,
        part.responses && several(part.responses, 'risposta', 'risposte'),
      ].filter((piece): piece is string => typeof piece === 'string')
      return `${part.name}: ${pieces.join('; ')}`
    }),
    problems: state.failed,
  }
}
