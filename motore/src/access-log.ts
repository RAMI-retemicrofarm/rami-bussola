// Il «Registro di Accessi»: un trigger installabile onEdit, creato dall'account della Bussola, scrive ogni cambio della
// scheda «Accessi» (cartamodello, «Accessi»). Nessuno script scrive in «Accessi»: qui si scrive solo nel registro,
// che è protetto. «Oggi» del segretario mostra i cambi degli ultimi 30 giorni; il registro li tiene tutti.
// Google dà il valore di prima e quello di dopo solo per una cella sola scritta a mano. Per un valore incollato e per
// più celle insieme, il dopo si legge dal Foglio, e il prima da «Accessi» com'era: il motore se la ricorda nelle
// proprietà dello script, dopo ogni cambio e ogni giorno. Ciò che ricorda vale solo se nel frattempo non è cambiato
// altro: la griglia della scheda, le righe del registro e le celle fuori dal cambio devono essere quelle di allora.
// Se no, il prima è «non si sa»: in un registro degli accessi un nome sbagliato è peggio di nessun nome.
import { daysBetween, type CalendarDate } from '@bussola/condiviso'
import {
  readCalendarDate,
  readTable,
  rowValues,
  text,
  type Table,
  type ToCalendarDate,
  type Workbook,
} from './content.ts'
import { SOCI_SHEETS } from './members.ts'
import type { AccessChange } from './office-api.ts'
import type { PublishState } from './publish.ts'

/**
 * Quante righe e colonne ha la scheda, vuote comprese. Scrivere nelle celle non la cambia; «Elimina riga» e
 * «Inserisci riga», che il registro non vede, sì.
 */
export type Grid = { rows: number; columns: number }

/** L'evento onEdit come oggetto semplice: la colla in google.ts lo legge da `e`. */
export type AccessEdit = {
  sheet: string
  /** Le celle in notazione A1: «D3», «A4:C4». */
  cells: string
  /** Dove comincia l'intervallo: riga e colonna contano da 0, con l'intestazione nella riga 0. */
  row: number
  column: number
  /** Quanto è grande: una riga o una colonna intera arrivano fino in fondo alla scheda. */
  rows: number
  columns: number
  /**
   * `e.oldValue` e `e.value`: Google li dà solo per una cella sola scritta a mano. Il primo manca se la cella era
   * vuota; il secondo, se è cancellata, manca o è un oggetto. Per un valore incollato mancano tutti e due.
   */
  oldValue?: unknown
  value?: unknown
  /** La mail, se Google la dà. */
  user: string
  when: Date
  /** La griglia di «Accessi» a cambio fatto. */
  grid: Grid
}

export const UNKNOWN_USER = 'non noto'
/** Nel registro, il «valore prima» che non si sa: la colonna vuota vuol dire che le celle erano vuote. */
export const UNKNOWN_BEFORE = 'non si sa'
export const ACCESS_LOG_DAYS = 30

/** La proprietà dello script con «Accessi» com'era all'ultimo cambio o all'ultimo controllo di ogni giorno. */
export const ACCESS_COPY_KEY = 'accessi:com-era'
/** Una proprietà dello script tiene 9 kB: «Accessi» ha poche righe, e una scheda più grande non si ricorda. */
const COPY_LIMIT_BYTES = 8_000

type Cells = string[][]
/** «Accessi» com'era, con la griglia di allora e quante righe aveva il registro: −1 se non si è potuto contarle. */
type Copy = { grid: Grid; logged: number; cells: Cells }

const readCells = (workbook: Workbook): Cells =>
  (workbook.values(SOCI_SHEETS.access.name) ?? []).map((row) => row.map(text))

/** Quanti byte occupa il testo in UTF-8: una lettera accentata due, un ideogramma tre. */
export function utf8Length(value: string): number {
  let bytes = 0
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

/** Ciò che è ricordato; null se non c'è, se era troppo grande o se non si legge. Non ferma mai il registro. */
function rememberedCopy(state: Pick<PublishState, 'get'>): Copy | null {
  try {
    const saved = state.get(ACCESS_COPY_KEY)
    if (!saved) return null
    const copy: unknown = JSON.parse(saved)
    if (typeof copy !== 'object' || copy === null) return null
    const { grid, logged, cells } = copy as Record<string, unknown>
    const [rows, columns] = Array.isArray(grid) && grid.length === 2 ? (grid as unknown[]) : []
    const isCells =
      Array.isArray(cells) &&
      cells.every((row) => Array.isArray(row) && row.every((value) => typeof value === 'string'))
    if (typeof rows !== 'number' || typeof columns !== 'number' || typeof logged !== 'number' || !isCells) return null
    return { grid: { rows, columns }, logged, cells: cells as Cells }
  } catch {
    return null
  }
}

function remember(state: Pick<PublishState, 'set'>, copy: Copy): void {
  const saved = JSON.stringify({ grid: [copy.grid.rows, copy.grid.columns], logged: copy.logged, cells: copy.cells })
  state.set(ACCESS_COPY_KEY, utf8Length(saved) <= COPY_LIMIT_BYTES ? saved : '')
}

/** Dopo un errore ciò che era ricordato non vale più. Se nemmeno questo si scrive, lo dice già l'errore di prima. */
function forget(state: Pick<PublishState, 'set'>): void {
  try {
    state.set(ACCESS_COPY_KEY, '')
  } catch {
    // Le proprietà dello script non si scrivono: l'errore che esce è quello che ha portato qui.
  }
}

/**
 * Ricorda «Accessi» com'è ora: ogni giorno, col controllo delle condivisioni. Prima conta le righe del registro, poi
 * legge le celle: un cambio che arriva in mezzo aggiunge una riga, e ciò che è ricordato qui smette di valere.
 */
export function rememberAccess(workbook: Workbook, state: Pick<PublishState, 'set'>, grid: Grid): void {
  let logged = -1
  try {
    logged = readTable(workbook, SOCI_SHEETS.accessLog).rows.length
  } catch {
    // Senza il registro si ricorda lo stesso, ma con −1 righe: non varrà per nessun cambio.
  }
  remember(state, { grid, logged, cells: readCells(workbook) })
}

/**
 * La pulizia ha tolto dal registro `removed` righe (T8, cleanup.ts): il conto di ciò che è ricordato scende con loro,
 * se no il primo cambio dopo avrebbe un «valore prima» che non si sa. Un conto che non torna più non vale per nessuno.
 */
export function forgetLogRows(state: PublishState, removed: number): void {
  const copy = rememberedCopy(state)
  if (!copy) return
  remember(state, { ...copy, logged: copy.logged >= removed ? copy.logged - removed : -1 })
}

const cell = (cells: Cells, row: number, column: number) => cells[row]?.[column] ?? ''
const width = (cells: Cells) => Math.max(0, ...cells.map((row) => row.length))

/** Le celle dell'intervallo, riga per riga, fin dove una delle due schede ha dati. */
function rangeCells(edit: AccessEdit, now: Cells, before: Cells | null): { row: number; column: number }[] {
  const lastRow = Math.min(edit.row + edit.rows, Math.max(now.length, before?.length ?? 0))
  const lastColumn = Math.min(edit.column + edit.columns, Math.max(width(now), before ? width(before) : 0))
  const cells: { row: number; column: number }[] = []
  for (let row = edit.row; row < lastRow; row++)
    for (let column = edit.column; column < lastColumn; column++) cells.push({ row, column })
  return cells
}

/** Fuori dall'intervallo cambiato le due schede sono uguali. */
function sameOutside(edit: AccessEdit, now: Cells, before: Cells): boolean {
  const inside = (row: number, column: number) =>
    row >= edit.row && row < edit.row + edit.rows && column >= edit.column && column < edit.column + edit.columns
  const rows = Math.max(now.length, before.length)
  const columns = Math.max(width(now), width(before))
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++)
      if (!inside(row, column) && cell(now, row, column) !== cell(before, row, column)) return false
  return true
}

/**
 * Ciò che è ricordato è davvero «Accessi» com'era prima di questo cambio, se:
 * - la griglia è la stessa: nessuna riga o colonna tolta o aggiunta, che il registro non vede;
 * - il registro ha le righe di allora: nessun altro cambio è passato dopo, nemmeno uno che non è riuscito a ricordare;
 * - fuori dalle celle cambiate le due schede sono uguali.
 */
function trustedCells(copy: Copy | null, edit: AccessEdit, logged: number, now: Cells): Cells | null {
  if (!copy) return null
  const sameGrid = copy.grid.rows === edit.grid.rows && copy.grid.columns === edit.grid.columns
  return sameGrid && copy.logged === logged && sameOutside(edit, now, copy.cells) ? copy.cells : null
}

const joined = (values: string[]) => (values.some(Boolean) ? values.join(' · ') : '')
/** Un valore che Google ha scritto davvero nell'evento: non un oggetto, e non ciò che manca. */
const given = (value: unknown) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/**
 * Scrive la riga nel registro se il cambio è in «Accessi», e ricorda la scheda com'è. Dice se l'ha scritta.
 * Il dopo è ciò che c'è nel Foglio quando il motore guarda, un secondo o due dopo il cambio; fino a 2 minuti e mezzo
 * se Google non ha dato subito l'elenco dei trigger alla guardia (callers.ts, TRIGGER_RETRY_PAUSES_MS).
 */
export function logAccessEdit(workbook: Workbook, state: PublishState, edit: AccessEdit): boolean {
  if (edit.sheet !== SOCI_SHEETS.access.name) return false
  try {
    // Prima il registro, poi «Accessi», come in rememberAccess.
    const log = readTable(workbook, SOCI_SHEETS.accessLog)
    const now = readCells(workbook)
    const trusted = trustedCells(rememberedCopy(state), edit, log.rows.length, now)
    const cells = rangeCells(edit, now, trusted)
    const after = cells.map(({ row, column }) => cell(now, row, column))
    const before = trusted ? cells.map(({ row, column }) => cell(trusted, row, column)) : null
    // Uguale al dopo: ciò che è ricordato ha già questo cambio (due cambi vicini), e il prima non si sa.
    const remembered = before && before.join('\n') !== after.join('\n') ? joined(before) : UNKNOWN_BEFORE
    const singleCell = edit.rows === 1 && edit.columns === 1
    // Scritta a mano: Google dà il dopo, e il prima manca solo se la cella era vuota. Se però ciò che è ricordato
    // dice che lì c'era un valore, le due voci non tornano, e il prima non si sa.
    const typed = singleCell && given(edit.value)
    const typedOverNothing = remembered && remembered !== UNKNOWN_BEFORE ? UNKNOWN_BEFORE : ''
    workbook.appendRow(
      log.spec.name,
      rowValues(log, {
        quando: edit.when,
        chi: edit.user.trim() || UNKNOWN_USER,
        'quali celle': edit.cells,
        'valore prima':
          singleCell && given(edit.oldValue) ? text(edit.oldValue) : typed ? typedOverNothing : remembered,
        'valore dopo': typed ? text(edit.value) : joined(after),
      }),
    )
    remember(state, { grid: edit.grid, logged: log.rows.length + 1, cells: now })
  } catch (error) {
    // Il cambio non è nel registro, o non si è potuto ricordare: il cambio dopo non deve fidarsi di ciò che c'era.
    forget(state)
    throw error
  }
  return true
}

/** I cambi degli ultimi 30 giorni, dal più recente. `formatInstant` scrive data e ora nel fuso di Roma. */
export function recentAccessChanges(
  table: Table,
  today: CalendarDate,
  toCalendarDate: ToCalendarDate,
  formatInstant: (instant: Date) => string,
): AccessChange[] {
  const changes: { at: number; change: AccessChange }[] = []
  for (const row of table.rows) {
    const value = row.get('quando')
    const day = readCalendarDate(value, toCalendarDate)
    if (!day || daysBetween(day, today) > ACCESS_LOG_DAYS) continue
    changes.push({
      at: value instanceof Date ? value.getTime() : Date.parse(day),
      change: {
        when: value instanceof Date ? formatInstant(value) : text(value),
        who: text(row.get('chi')),
        cells: text(row.get('quali celle')),
        before: text(row.get('valore prima')),
        after: text(row.get('valore dopo')),
      },
    })
  }
  return changes.sort((a, b) => b.at - a.at).map(({ change }) => change)
}
