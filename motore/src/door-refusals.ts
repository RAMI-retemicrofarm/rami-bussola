// I rifiuti della porta di servizio (T9c), contati per giorno e per motivo, per «Salute». Porta e motore sono due
// progetti Apps Script senza proprietà in comune (ADR 0003): il conto nasce nella cache della porta, senza lucchetto
// come il freno e i nonce, e al più una volta al minuto passa nella scheda «Rifiuti della porta» del Foglio soci, che il
// motore legge a ogni giro. Della richiesta non resta niente: solo il giorno, il motivo e il numero.
// Perché non altrove: su KV ogni scrittura consuma le 1.000 al giorno dell'account, che servono al motore per
// pubblicare; le proprietà dello script hanno una scorta al giorno, di tutto l'account, che una raffica toglierebbe al
// motore; la cache della porta il motore non la vede. Il Foglio soci è l'unico posto in comune senza scorta al giorno.
import type { CalendarDate } from '@bussola/condiviso'
import { columnOf, readCalendarDate, readTable, rowValues, type ToCalendarDate, type Workbook } from './content.ts'
import type { HealthRow } from './cycle.ts'
import { DOOR_REFUSAL_WORDS, SOCI_SHEETS, type DoorRefusal } from './members.ts'

/** I motivi, nell'ordine in cui la porta li guarda. */
export const DOOR_REFUSALS = Object.keys(DOOR_REFUSAL_WORDS) as DoorRefusal[]

/** Quanto resta nella cache il conto di un giorno, dall'ultimo rifiuto: 6 ore, il massimo che la cache di Google tiene. */
export const REFUSAL_SECONDS = 21_600

/** Ogni quanto, al più, la porta scrive il conto nel Foglio: sotto una raffica lo apre una volta al minuto, non sempre. */
export const REFUSALS_WRITE_MS = 60_000

/**
 * Oltre questi rifiuti in un giorno, «Salute» dice «da guardare». La vetrina, coi segreti uguali, non ne fa quasi mai:
 * una richiesta scaduta o ripetuta capita qualche volta, con una rete lenta. Più di 20 in un giorno vogliono dire che
 * qualcuno prova la porta da fuori, o inonda le sue azioni (le «troppe», oltre il freno di un minuto o, da T10, quello
 * di un socio: door.ts, DOOR_MEMBER_ACTIONS). I rifiuti dei controlli di T10 (il socio, l'impegno, il gruppo) capitano
 * quando il sito è indietro sul Foglio: pochi sono a posto, e contano nei 20 come gli altri.
 */
export const DOOR_REFUSALS_WATCH = 20

const SHEET = SOCI_SHEETS.doorRefusals
const DAY_COLUMN = 'giorno'
const WRITTEN_COLUMN = 'scritto alle'
const DAY_MS = 86_400_000

/** Il giorno prima, sul calendario: anche un giorno col cambio dell'ora è un giorno solo. */
export const dayBefore = (day: CalendarDate): CalendarDate =>
  new Date(Date.parse(day) - DAY_MS).toISOString().slice(0, 10)

/** Il conto di un giorno e di un motivo, nella cache della porta. */
const refusalKey = (day: CalendarDate, why: DoorRefusal) => `rifiuti:${day}:${why}`

const emptyCounts = (): Record<DoorRefusal, number> =>
  Object.fromEntries(DOOR_REFUSALS.map((why) => [why, 0])) as Record<DoorRefusal, number>

export type RefusalDeps = {
  now: Date
  toCalendarDate: ToCalendarDate
  /** La cache dello script della porta, senza lucchetto: due rifiuti nello stesso istante possono contare per uno. */
  counter: { get: (key: string) => number; set: (key: string, value: number, seconds: number) => void }
  /**
   * Il lucchetto della porta, senza aspettare: se un'altra esecuzione lo tiene, non esegue. È il lucchetto del progetto
   * della porta, non quello del motore: il motore non aspetta mai la porta, e un rifiuto non aspetta mai nessuno.
   */
  withLockNow: <T>(run: () => T) => { locked: true; value: T } | { locked: false }
  /** Il Foglio soci, aperto solo per scrivere il conto: le schede dei soci non si leggono. */
  openRefusals: () => Workbook
  /** Manda al Foglio le scritture in attesa (in Apps Script, SpreadsheetApp.flush): un errore di Google arriva qui. */
  saveRefusals: () => void
  log: (line: string) => void
}

/** Un rifiuto in più nel conto di oggi: il giorno, il motivo, un numero. */
export function countRefusal(deps: Pick<RefusalDeps, 'now' | 'toCalendarDate' | 'counter'>, why: DoorRefusal): void {
  const key = refusalKey(deps.toCalendarDate(deps.now), why)
  deps.counter.set(key, deps.counter.get(key) + 1, REFUSAL_SECONDS)
}

type Taken = { day: CalendarDate; why: DoorRefusal; count: number }

/**
 * Il conto della cache nella scheda, al più una volta al minuto: ci prova il primo rifiuto del minuto. Col lucchetto
 * della porta libero prende il conto di ieri e di oggi, lo toglie dalla cache e lo aggiunge alle righe del Foglio; se il
 * Foglio non si apre, o manca la scheda, il conto torna nella cache, per la volta dopo. I rifiuti dell'ultimo minuto di
 * una raffica arrivano nel Foglio col rifiuto che viene dopo: se per 6 ore non ne arriva nessuno, si perdono.
 */
export function writeRefusals(deps: RefusalDeps): void {
  const gate = `rifiuti:scritti:${Math.floor(deps.now.getTime() / REFUSALS_WRITE_MS)}`
  if (deps.counter.get(gate) > 0) return
  deps.counter.set(gate, 1, (2 * REFUSALS_WRITE_MS) / 1000)
  deps.withLockNow(() => moveToSheet(deps))
}

function moveToSheet(deps: RefusalDeps): void {
  const today = deps.toCalendarDate(deps.now)
  const taken = take(deps, [dayBefore(today), today])
  if (!taken.length) return
  const unwritten = new Set(taken)
  let saving = false
  try {
    const workbook = deps.openRefusals()
    if (!workbook.values(SHEET.name)) {
      giveBack(deps, taken)
      deps.log(
        `porta: nel Foglio soci manca la scheda «${SHEET.name}»: la crea setupSoci, dal motore. Il conto resta nella cache`,
      )
      return
    }
    writeRows(workbook, unwritten, deps)
    saving = true
    deps.saveRefusals()
  } catch {
    // A metà scrittura torna nella cache solo ciò che non è entrato. Se a non riuscire è il salvataggio, non si sa cosa
    // è entrato: torna tutto, perché un minuto contato due volte dice di più di un minuto perso. Il messaggio d'errore
    // di Google può citare l'id del Foglio o un indirizzo: nel registro va un testo fisso.
    giveBack(deps, saving ? taken : [...unwritten])
    deps.log('porta: il conto dei rifiuti non si è scritto nel Foglio soci: resta nella cache, per il minuto dopo')
  }
}

/** Il conto di ieri e di oggi, tolto subito dalla cache: i rifiuti che arrivano intanto restano lì, per la volta dopo. */
function take(deps: RefusalDeps, days: readonly CalendarDate[]): Taken[] {
  const taken: Taken[] = []
  for (const day of days)
    for (const why of DOOR_REFUSALS) {
      const count = deps.counter.get(refusalKey(day, why))
      if (count > 0) taken.push({ day, why, count })
    }
  for (const { day, why, count } of taken) {
    const key = refusalKey(day, why)
    deps.counter.set(key, Math.max(0, deps.counter.get(key) - count), REFUSAL_SECONDS)
  }
  return taken
}

function giveBack(deps: RefusalDeps, taken: readonly Taken[]): void {
  for (const { day, why, count } of taken) {
    const key = refusalKey(day, why)
    deps.counter.set(key, deps.counter.get(key) + count, REFUSAL_SECONDS)
  }
}

/**
 * Le righe dei giorni del conto: quella che c'è prende in più il conto, una che manca si aggiunge in fondo. Da
 * `unwritten` toglie ciò che ha scritto, così dopo un errore a metà si sa cosa rimettere nella cache.
 */
function writeRows(workbook: Workbook, unwritten: Set<Taken>, deps: Pick<RefusalDeps, 'now' | 'toCalendarDate'>) {
  const table = readTable(workbook, SHEET)
  const taken = [...unwritten]
  for (const day of [...new Set(taken.map((item) => item.day))]) {
    const counts = taken.filter((item) => item.day === day)
    const row = table.rows.find((candidate) => readCalendarDate(candidate.get(DAY_COLUMN), deps.toCalendarDate) === day)
    if (!row) {
      workbook.appendRow(SHEET.name, rowValues(table, dayRow(day, deps.now, counts)))
      for (const item of counts) unwritten.delete(item)
      continue
    }
    for (const item of counts) {
      const column = DOOR_REFUSAL_WORDS[item.why]
      workbook.setCell(SHEET.name, row.index, columnOf(table, column), cellCount(row.get(column)) + item.count)
      unwritten.delete(item)
    }
    workbook.setCell(SHEET.name, row.index, columnOf(table, WRITTEN_COLUMN), deps.now)
  }
}

/** Una riga nuova: il giorno, i motivi (a zero quelli senza rifiuti) e l'ora. */
function dayRow(day: CalendarDate, now: Date, counts: readonly Taken[]): Record<string, unknown> {
  const values: Record<string, unknown> = { [DAY_COLUMN]: day, [WRITTEN_COLUMN]: now }
  for (const why of DOOR_REFUSALS) values[DOOR_REFUSAL_WORDS[why]] = counts.find((item) => item.why === why)?.count ?? 0
  return values
}

/** Una cella del conto: un numero intero da zero in su; il resto vale zero. */
function cellCount(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(typeof value === 'string' ? value.trim() : NaN)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

/**
 * Da setupPorta: la riga di oggi, a zero, se non c'è. Da lì «Salute» sa che la porta conta: una scheda vuota vuol dire
 * una porta di prima di T9c, che non conta. Lancia se la scheda non si legge.
 */
export function startRefusals(
  workbook: Workbook,
  deps: Pick<RefusalDeps, 'now' | 'toCalendarDate'>,
): 'started' | 'already' | 'missing' {
  if (!workbook.values(SHEET.name)) return 'missing'
  const table = readTable(workbook, SHEET)
  const today = deps.toCalendarDate(deps.now)
  if (table.rows.some((row) => readCalendarDate(row.get(DAY_COLUMN), deps.toCalendarDate) === today)) return 'already'
  workbook.appendRow(SHEET.name, rowValues(table, dayRow(today, deps.now, [])))
  return 'started'
}

export type RefusalsRead =
  | { kind: 'missing' }
  | { kind: 'unreadable'; message: string }
  | {
      kind: 'read'
      /** Il conto di ogni giorno che ha una riga, con le righe dello stesso giorno sommate. */
      days: Map<CalendarDate, Record<DoorRefusal, number>>
      /** L'ultimo giorno con una riga; null se la porta non ha mai scritto. */
      lastDay: CalendarDate | null
    }

/** La scheda, letta dal motore. Non lancia: una scheda che manca o non si legge lo dice. */
export function readRefusals(workbook: Workbook, toCalendarDate: ToCalendarDate): RefusalsRead {
  try {
    if (!workbook.values(SHEET.name)) return { kind: 'missing' }
    const days = new Map<CalendarDate, Record<DoorRefusal, number>>()
    for (const row of readTable(workbook, SHEET).rows) {
      const day = readCalendarDate(row.get(DAY_COLUMN), toCalendarDate)
      if (!day) continue
      const counts = days.get(day) ?? emptyCounts()
      for (const why of DOOR_REFUSALS) counts[why] += cellCount(row.get(DOOR_REFUSAL_WORDS[why]))
      days.set(day, counts)
    }
    const sorted = [...days.keys()].sort()
    return { kind: 'read', days, lastDay: sorted[sorted.length - 1] ?? null }
  } catch (error) {
    return { kind: 'unreadable', message: error instanceof Error ? error.message : String(error) }
  }
}

/** Come si dice un motivo nella nota: per uno, per più di uno. */
const LABELS: Record<DoorRefusal, readonly [string, string]> = {
  noSecret: ['col segreto della porta che manca', 'col segreto della porta che manca'],
  shortSecret: ['col segreto della porta troppo corto', 'col segreto della porta troppo corto'],
  shape: ['fatta male', 'fatte male'],
  expired: ['scaduta', 'scadute'],
  signature: ['con la firma sbagliata', 'con la firma sbagliata'],
  tooMany: ['arrivata troppo in fretta', 'arrivate troppo in fretta'],
  repeated: ['ripetuta', 'ripetute'],
  content: ['col contenuto sbagliato', 'col contenuto sbagliato'],
  cannotEnter: ['da un socio che non può entrare', 'da soci che non possono entrare'],
  notOpen: ['per un impegno non aperto', 'per impegni non aperti'],
  noGroup: ['per un gruppo che non c’è', 'per gruppi che non ci sono'],
  notAssignee: ['da chi non è l’incaricato', 'da chi non è l’incaricato'],
  notVerifier: ['da chi non verifica la consegna', 'da chi non verifica la consegna'],
}

const total = (counts: Record<DoorRefusal, number>, whys: readonly DoorRefusal[] = DOOR_REFUSALS) =>
  whys.reduce((sum, why) => sum + counts[why], 0)

/** «nessuna», «3 con la firma sbagliata», «231 (200 arrivate troppo in fretta, 30 fatte male, 1 scaduta)». */
function described(counts: Record<DoorRefusal, number>): string {
  const parts = DOOR_REFUSALS.filter((why) => counts[why] > 0)
    .sort((a, b) => counts[b] - counts[a])
    .map((why) => `${counts[why]} ${LABELS[why][counts[why] === 1 ? 0 : 1]}`)
  if (parts.length < 2) return parts[0] ?? 'nessuna'
  return `${total(counts)} (${parts.join(', ')})`
}

/** Dove si rimette il segreto: nelle istruzioni, che chi legge «Oggi» ha. */
const SITE = '(istruzioni «La porta di servizio», «Il segreto e le proprietà»)'
const FIXED = 'È di ieri: se è già sistemato, domani la riga torna a posto da sola.'
/** Da T10, ciò che si ferma insieme al link nuovo quando la porta rifiuta tutto. */
const NOTHING = 'né può candidarsi o chiedere di entrare in un gruppo'

/** Ciò che fa dire «da guardare», nell'ordine: un segreto che manca, la firma, una raffica. */
const PROBLEMS: readonly { found: (counts: Record<DoorRefusal, number>) => boolean; note: string; past: string }[] = [
  {
    found: (counts) => total(counts, ['noSecret', 'shortSecret']) > 0,
    note:
      'Alla porta manca il suo segreto, o è troppo corto: così rifiuta anche le richieste del sito, e nessun socio ' +
      `riceve il link nuovo, ${NOTHING}. Va rimesso, uguale nella porta e su Cloudflare ${SITE}.`,
    past: FIXED,
  },
  {
    found: (counts) => counts.signature > 0,
    note:
      'Le firme non tornano: di solito il segreto della porta e quello su Cloudflare non sono uguali, e nessun socio ' +
      `riceve il link nuovo, ${NOTHING}. Va rifatto, uguale nei due posti ${SITE}.`,
    past: FIXED,
  },
  {
    found: (counts) => total(counts) > DOOR_REFUSALS_WATCH,
    note:
      'Sono tante per un giorno: qualcuno manda richieste a raffica. La porta regge, e per queste non manda mail; se ' +
      'dura più di un giorno, avvisa lo sviluppatore (istruzioni «La porta di servizio»).',
    past: 'È di ieri: se è finita, domani la riga torna a posto da sola.',
  },
]

/**
 * La riga di «Salute», col conto di oggi e di ieri. «da guardare» con un rifiuto anche solo per il segreto o per la
 * firma, che vogliono dire una porta che rifiuta anche le richieste buone del sito, e con più di 20 rifiuti in un
 * giorno. Un problema di oggi conta prima di uno di ieri.
 */
export function refusalsHealth(
  read: RefusalsRead,
  today: CalendarDate,
): Pick<HealthRow, 'status' | 'note' | 'updatedOn'> {
  if (read.kind === 'missing')
    return {
      status: 'da collegare',
      note: `Nel Foglio soci manca la scheda «${SHEET.name}»: la crea setupSoci, dall’editor.`,
    }
  if (read.kind === 'unreadable')
    return { status: 'ferma', note: `La scheda «${SHEET.name}» non si legge: ${read.message}` }
  if (!read.lastDay)
    return {
      status: 'da collegare',
      note: 'La porta non ha ancora scritto il conto: comincia quando, dopo averla ricaricata, lanci setupPorta dal suo editor.',
    }
  const updatedOn = read.lastDay
  const counts = read.days.get(today) ?? emptyCounts()
  const before = read.days.get(dayBefore(today)) ?? emptyCounts()
  if (!total(counts) && !total(before))
    return { status: 'a posto', note: 'Né oggi né ieri la porta ha rifiutato richieste.', updatedOn }
  const counted = `Richieste rifiutate oggi: ${described(counts)}; ieri: ${described(before)}.`
  const now = PROBLEMS.find((problem) => problem.found(counts))
  if (now) return { status: 'da guardare', note: `${counted} ${now.note}`, updatedOn }
  const past = PROBLEMS.find((problem) => problem.found(before))
  if (past) return { status: 'da guardare', note: `${counted} ${past.note} ${past.past}`, updatedOn }
  return {
    status: 'a posto',
    // Da T10 anche il sito indietro sul Foglio: pubblica ogni 10 minuti, e un impegno appena preso vi resta aperto.
    note:
      `${counted} Poche così capitano, per esempio con una rete lenta, o con un impegno appena preso che il sito ` +
      'mostrava ancora aperto: niente da fare.',
    updatedOn,
  }
}
