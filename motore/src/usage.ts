// La chiusura del mese dell'uso (O5), dal trigger di ogni notte: il primo del mese conta le chiavi del mese prima che
// la vetrina ha scritto in KV, una per persona e area, e le copia nella scheda «Uso»; poi cancella le chiavi e il
// sale di quel mese, così le impronte di due mesi non si possono più legare. Prepara anche il sale del mese dopo. Le
// altre notti non fa niente. Tutto entra come parametro, come nel giro (cycle.ts).
import {
  entryUntil,
  parseUsageKey,
  SALT_PREFIX,
  saltKey,
  saltMonth,
  USAGE_PREFIX,
  USAGE_TTL_SECONDS,
  usageArea,
  type CalendarDate,
  type Month,
  type UsageArea,
} from '@bussola/condiviso'
import {
  readCalendarDate,
  readOptionalTable,
  readPeople,
  readTable,
  rowValues,
  SHEETS,
  text,
  type PersonRow,
  type ToCalendarDate,
  type Workbook,
} from './content.ts'
import { HEALTH, type HealthRow } from './cycle.ts'
import type { KvStore } from './kv.ts'
import { readMembersSheets } from './members-snapshot.ts'
import type { PublishState } from './publish.ts'

export type UsageDeps = {
  kv: KvStore
  /** Il KV di destinazione, come per la pubblicazione. */
  scope: string
  workbook: Workbook
  state: PublishState
  today: CalendarDate
  /** Un sale nuovo, casuale. */
  randomSalt: () => string
  /** Da T9: il Foglio soci, per «su quante» dei soci; null, o assente, se non è collegato: resta vuoto. */
  soci?: Workbook | null
  /** Come si leggono le date del Foglio soci; serve insieme a `soci`. */
  toCalendarDate?: ToCalendarDate
}

export type UsageReport = { health: HealthRow; lines: string[] }

const nextMonth = (month: Month): Month => {
  const [year = 0, number = 1] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7)
}

/**
 * «su quante» dei soci (T9): i soci che alla chiusura del mese possono entrare, cioè quelli dell'elenco degli
 * ingressi, tolte le Persone della Riservata, che si riconoscono dal numero socio e contano nel Coordinamento. Vuoto
 * se il Foglio soci non è collegato; se non si legge, vuoto col perché.
 */
function membersWhoEnter(deps: UsageDeps, people: readonly PersonRow[]): { count: number | ''; problem: string } {
  const { soci, toCalendarDate } = deps
  if (!soci || !toCalendarDate) return { count: '', problem: '' }
  try {
    const { members, payments, settings } = readMembersSheets(soci, toCalendarDate)
    const reserved = new Set(people.flatMap((person) => (person.memberNumber ? [person.memberNumber] : [])))
    const count = members.filter((member) => {
      const own = payments.filter((payment) => payment.memberNumber === member.number)
      return !reserved.has(member.number) && entryUntil(member.leftOn, own, deps.today, settings.dues.graceUntil)
    }).length
    return { count, problem: '' }
  } catch (error) {
    return { count: '', problem: error instanceof Error ? error.message : String(error) }
  }
}

export function closeUsageMonth(deps: UsageDeps): UsageReport {
  const month = deps.today.slice(0, 7)
  const done = `uso:${deps.scope}:mese`
  const piece = HEALTH.usage
  if (deps.state.get(done) === month)
    return { health: { piece, status: 'a posto', note: `Il mese ${month} è aperto.` }, lines: [] }

  const warnings: string[] = []
  const table = readOptionalTable(deps.workbook, SHEETS.usage, warnings)
  if (!table) return { health: { piece, status: 'da guardare', note: warnings.join(' ') }, lines: warnings }
  try {
    const keys = deps.kv.list(USAGE_PREFIX)
    const salts = deps.kv.list(SALT_PREFIX)
    const counts = new Map<Month, Map<UsageArea, number>>()
    const count = (closed: Month) => counts.get(closed) ?? counts.set(closed, new Map()).get(closed) ?? new Map()
    const old: string[] = []
    for (const key of keys) {
      const parsed = parseUsageKey(key)
      if (!parsed || parsed.month >= month) continue
      const areas = count(parsed.month)
      areas.set(parsed.area, (areas.get(parsed.area) ?? 0) + 1)
      old.push(key)
    }
    // Un mese col sale ma senza chiavi è un mese in cui nessuno del Coordinamento è entrato: si scrive lo zero.
    for (const salt of salts) {
      const closed = saltMonth(salt)
      if (!closed || closed >= month) continue
      count(closed)
      old.push(salt)
    }

    // «su quante»: le Persone della Riservata che entrano nel conteggio del Coordinamento, oggi. Chi sta su due
    // righe conta una volta (readPeople); il gruppo qui non serve.
    const people = readPeople(readTable(deps.workbook, SHEETS.people), [], null)
    const eligible = people.filter((person) => usageArea(person, 'riservata') === 'coordinamento').length
    const written = new Set(table.rows.map((row) => `${text(row.get('mese'))} ${text(row.get('area'))}`))
    const lines: string[] = []
    // Il Foglio soci si legge una volta, e solo se c'è una riga dei soci da scrivere.
    let entering: ReturnType<typeof membersWhoEnter> | null = null
    for (const closed of [...counts.keys()].sort()) {
      const areas = count(closed)
      const rows: [UsageArea, number, number | ''][] = [['coordinamento', areas.get('coordinamento') ?? 0, eligible]]
      // I soci contano dall'entrata dei soci: finché non c'è, la loro riga non si scrive.
      if (areas.get('soci')) {
        entering ??= membersWhoEnter(deps, people)
        rows.push(['soci', areas.get('soci') ?? 0, entering.count])
      }
      for (const [area, people, of] of rows) {
        if (written.has(`${closed} ${area}`)) continue
        deps.workbook.appendRow(
          SHEETS.usage.name,
          rowValues(table, { mese: closed, area, 'persone distinte': people, 'su quante': of }),
        )
        lines.push(`${closed}, ${area}: ${people}${of === '' ? '' : ` su ${of}`}.`)
      }
    }
    // Prima si scrive «Uso», poi si cancella: se la cancellazione si ferma, la notte dopo non scrive doppioni.
    if (old.length) deps.kv.delete(old)
    const next = nextMonth(month)
    if (!salts.includes(saltKey(next)))
      deps.kv.put(saltKey(next), deps.randomSalt(), { expirationTtl: USAGE_TTL_SECONDS })
    deps.state.set(done, month)
    const closedNote = lines.length ? `Mese chiuso. ${lines.join(' ')}` : `Il mese ${month} è aperto.`
    return {
      health: entering?.problem
        ? {
            piece,
            status: 'da guardare',
            note: `${closedNote} «su quante» dei soci è rimasto vuoto: ${entering.problem}`,
            updated: lines.length > 0,
          }
        : { piece, status: 'a posto', note: closedNote, updated: lines.length > 0 },
      lines,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      health: { piece, status: 'da guardare', note: `Il mese non è chiuso: ${message}. Riprovo la notte dopo.` },
      lines: [message],
    }
  }
}

/** L'area di «Uso» delle richieste di partecipare a un GdL (T10, seconda parte). */
export const JOIN_REQUESTS_AREA = 'richieste GdL'

const previousMonth = (month: Month): Month => {
  const [year = 0, number = 1] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7)
}

/**
 * Le richieste di «Voglio partecipare» del mese prima in «Uso» (scelta s7), dall'automatismo mensile (monthly.ts): le
 * righe di «Richieste GdL» con «quando» in quel mese, in «richieste», e i soci distinti in «persone distinte»; «su
 * quante» resta vuoto. Una riga che c'è già per quel mese non si riscrive, così la notte dopo un tentativo fermo non
 * scrive doppioni. Senza «Richieste GdL» o senza «Uso» non c'è niente da scrivere; senza la colonna «richieste», che
 * arriva con setupBussola, la riga non si scrive e lo si dice. Le righe col giorno che non si legge non contano.
 */
export function writeJoinRequestsUsage(
  content: Workbook,
  today: CalendarDate,
  toCalendarDate: ToCalendarDate,
): string[] {
  if (!content.values(SHEETS.joinRequests.name) || !content.values(SHEETS.usage.name)) return []
  const usage = readTable(content, SHEETS.usage)
  if (!usage.header.has('richieste'))
    return ['In «Uso» manca la colonna «richieste»: le richieste GdL non si contano. Lancia setupBussola.']
  const month = previousMonth(today.slice(0, 7))
  if (
    usage.rows.some((row) => `${text(row.get('mese'))} ${text(row.get('area'))}` === `${month} ${JOIN_REQUESTS_AREA}`)
  )
    return []
  let requests = 0
  const members = new Set<string>()
  for (const row of readTable(content, SHEETS.joinRequests).rows) {
    const day = readCalendarDate(row.get('quando'), toCalendarDate)
    if (typeof day !== 'string' || day.slice(0, 7) !== month) continue
    requests++
    const member = text(row.get('numero socio'))
    if (member) members.add(member)
  }
  content.appendRow(
    SHEETS.usage.name,
    rowValues(usage, {
      mese: month,
      area: JOIN_REQUESTS_AREA,
      'persone distinte': members.size,
      'su quante': '',
      richieste: requests,
    }),
  )
  return [
    `Richieste GdL di ${month} in «Uso»: ${requests}, da ${members.size === 1 ? '1 socio' : `${members.size} soci`}.`,
  ]
}
