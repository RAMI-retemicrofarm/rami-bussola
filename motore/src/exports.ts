// Le esportazioni di ogni mese (T8): i contenuti della Bussola in formato aperto, per il giorno del trasloco. Una
// cartella al mese dentro «Esportazioni», nella cartella «Bussola» del Drive, così la legge solo chi legge già i Fogli:
// un CSV per scheda del Foglio contenuti, l'istantanea del sito e quella riservata in JSON, un Markdown per GdL e per
// cantiere, che si chiamano come il loro id.
// Non sono una copia di sicurezza, e restano fuori: il Foglio soci, che qui non entra nemmeno come parametro, l'elenco
// degli ingressi e le impronte dei link, che non si leggono; nei file niente mail, telefoni e colonne coi nomi, salvo i
// referenti che hanno dato il consenso. Resta il numero socio. Esce solo ciò che è scritto qui: una colonna o una
// scheda in più nel Foglio non esce da sola.
// Si tengono le ultime due, e al più 59 giorni: coi 30 del cestino di Drive fanno meno dei 90 che l'informativa dice
// per le copie (scelta del titolare del 25/11/2026). Tutto entra come parametro.
import {
  daysBetween,
  isCalendarDate,
  isLinkUrl,
  isMemberNumber,
  parseReservedSnapshot,
  parseSiteSnapshot,
  RESERVED_KEY,
  SITE_KEY,
  type CalendarDate,
} from '@bussola/condiviso'
import { monthOf } from './agenda.ts'
import {
  ContentError,
  groupResolver,
  readCalendarDate,
  readRole,
  readTable,
  referentRoleProblem,
  roleWords,
  SHEETS,
  text,
  type SheetSpec,
  type Table,
  type TableRow,
  type ToCalendarDate,
  type ToLocalTime,
  type Workbook,
} from './content.ts'
import { HEALTH, type HealthRow } from './cycle.ts'
import type { KvStore } from './kv.ts'
import { maskContacts } from './personal-data.ts'
import type { PublishState } from './publish.ts'
import { italianDate } from './receipt.ts'
import { NOT_APPLIED } from './updates.ts'

/** Quanto resta un'esportazione fuori dal cestino, e quante se ne tengono. */
export const EXPORT_DAYS = 59
export const KEPT_EXPORTS = 2

export const EXPORT_STATE_KEY = 'bussola:esportazioni'

export type ExportFile = { name: string; type: 'text/csv' | 'application/json' | 'text/markdown'; content: string }

/** La cartella «Esportazioni» del Drive: le cartelle dei mesi, per nome. */
export type ExportStore = {
  folders(): string[]
  create(name: string): void
  /** I nomi dei file che ci sono già. */
  files(folder: string): string[]
  write(folder: string, file: ExportFile): void
  rename(folder: string, name: string): void
  /** Nel cestino di Drive, che si svuota da solo dopo 30 giorni. */
  trash(folder: string): void
}

export type ExportDeps = {
  content: Pick<Workbook, 'values'>
  kv: Pick<KvStore, 'get'>
  store: ExportStore
  state: PublishState
  today: CalendarDate
  toCalendarDate: ToCalendarDate
  toLocalTime: ToLocalTime
  /** Falso quando il giro della notte deve fermarsi: si riprende la notte dopo. */
  hasTime: () => boolean
}

/** Ciò che serve a scrivere i file: i nomi dei gruppi si leggono una volta, e valgono nei ruoli. */
type Writing = ExportDeps & { groupNames: readonly string[] }

/**
 * Le colonne che non escono: nomi e mail di persone, o dove una persona può scriverne uno, e il codice del gruppo, che
 * apre i Moduli.
 */
const PRIVATE_COLUMNS: Record<string, readonly string[]> = {
  [SHEETS.groups.name]: ['codice del gruppo'],
  [SHEETS.projects.name]: ['referente'],
  [SHEETS.updates.name]: ['codice del gruppo', 'chi sei'],
  [SHEETS.deadlines.name]: ['sostituto'],
  [SHEETS.people.name]: ['mail'],
  [SHEETS.measures.name]: ['chi conta'],
  [SHEETS.referents.name]: ['mail per la Riservata'],
  [SHEETS.commitments.name]: ['proposto da (nome)', 'proposto da (cognome)', 'proposto da (mail)'],
  [SHEETS.commitmentResponses.name]: ['proposto da (nome)', 'proposto da (cognome)', 'proposto da (mail)'],
}

/** Le colonne dove sta un numero socio: ciò che non lo è, di solito un nome scritto a mano, non esce. */
const MEMBER_COLUMNS = new Set([
  'numero socio',
  'chi verifica (numero socio)',
  'proposto da (numero socio)',
  'incaricato (numero socio)',
  'sostituto (numero socio)',
  'chi verifica',
  'proposto da',
])

/** Le colonne con un ruolo, mai un nome, di cui il sito non mostra ciò che sembra un nome (readRole, content.ts). */
const ROLE_COLUMNS: Record<string, string> = {
  [SHEETS.deadlines.name]: 'chi segue (ruolo)',
  [SHEETS.issues.name]: 'chi (ruolo)',
  [SHEETS.commitments.name]: 'ruolo di chi lo prende',
}

/** Gli id non hanno contatti, e una fila di cifre non è un telefono. */
const ID_COLUMNS = new Set(['id', 'id risposta'])

/**
 * Le schede che restano fuori: «Salute» è lo stato del motore, e nelle note può avere nomi; «Controlli a mano» (T11b)
 * sono i numeri dei servizi di oggi, che dopo un trasloco non valgono più.
 */
const NOT_EXPORTED: readonly SheetSpec[] = [SHEETS.health, SHEETS.manualChecks]

/** Le schede che si esportano, con le loro colonne. */
export const exportedColumns = (): { sheet: SheetSpec; columns: string[] }[] =>
  Object.values(SHEETS)
    .filter((sheet) => !NOT_EXPORTED.includes(sheet))
    .map((sheet: SheetSpec) => ({
      sheet,
      columns: sheet.columns.filter((column) => !(PRIVATE_COLUMNS[sheet.name] ?? []).includes(column)),
    }))

/** Un testo che comincia così un foglio di calcolo lo prende per una formula. Un trattino da solo, o un numero, no. */
const FORMULA_START = /^(?!-(?:\d+(?:\.\d+)?)?$)[=+\-@\t\r]/

/** CSV secondo RFC 4180: virgole, CRLF, virgolette doppie. */
export function csvText(rows: readonly (readonly string[])[]): string {
  const cell = (value: string) => {
    const safe = FORMULA_START.test(value) ? `'${value}` : value
    return /[",\r\n\t]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return rows.map((row) => `${row.map(cell).join(',')}\r\n`).join('')
}

/** Una cella come testo: date AAAA-MM-GG, con l'ora di Roma se c'è; senza mail né telefoni. */
function cellText(value: unknown, column: string, deps: ExportDeps): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    const local = deps.toLocalTime(value)
    return local.endsWith('T00:00') ? local.slice(0, 10) : local
  }
  if (typeof value === 'boolean') return value ? 'sì' : 'no'
  const written = text(value)
  if (MEMBER_COLUMNS.has(column)) return !written || isMemberNumber(written) ? written : '[nome tolto]'
  return ID_COLUMNS.has(column) || isLinkUrl(written) ? written : maskContacts(written)
}

/** Il referente ha dato il consenso, e vale già: come nell'istantanea del sito (snapshots.ts). */
function hasConsent(row: TableRow, deps: ExportDeps): boolean {
  const since = readCalendarDate(row.get('consenso dal'), deps.toCalendarDate)
  return typeof since === 'string' && since <= deps.today
}

/** Un ruolo che il sito non mostrerebbe, perché sembra portare un nome, o non sa cos'è. */
function namesSomeone(sheet: SheetSpec, row: TableRow, column: string, { groupNames }: Writing): boolean {
  const written = text(row.get(column))
  if (!written) return false
  if (sheet === SHEETS.people && column === 'ruoli') return roleWords(written).some(({ role }) => !role)
  if (sheet === SHEETS.referents && column === 'ruolo') return referentRoleProblem(written, groupNames) !== null
  return ROLE_COLUMNS[sheet.name] === column && readRole(written, column, groupNames).warning !== null
}

/** Il valore di una colonna, come esce. */
function exported(sheet: SheetSpec, row: TableRow, column: string, deps: Writing): string {
  if (sheet === SHEETS.referents && column === 'nome da mostrare' && !hasConsent(row, deps)) return ''
  return namesSomeone(sheet, row, column, deps) ? '[nome tolto]' : cellText(row.get(column), column, deps)
}

/** La scheda, con ogni colonna facoltativa; null se non c'è. */
function open(sheet: SheetSpec, deps: ExportDeps): Table | null {
  const values = deps.content.values(sheet.name)
  return values ? readTable({ values: () => values }, { ...sheet, required: [] }) : null
}

/** Un testo dentro un Markdown: una riga sola, e i segni che il Markdown leggerebbe come suoi sono lettere. */
const md = (value: string) =>
  value
    .trim()
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/[\\`*_{}[\]<>#|~]/g, '\\$&')

const list = (items: readonly string[]) => items.map((item) => `- ${item}\n`).join('')
const section = (title: string, items: readonly string[]) => (items.length ? `\n## ${title}\n\n${list(items)}` : '')

/** Il nome del file di un id: solo lettere, cifre, trattini e trattini bassi. */
const fileId = (id: string) => id.replace(/[^\p{L}\d_-]+/gu, '-')

/** I Markdown dei GdL e dei cantieri. */
function markdownFiles(tables: ReadonlyMap<SheetSpec, Table>, deps: Writing): ExportFile[] {
  const rows = (sheet: SheetSpec) => tables.get(sheet)?.rows ?? []
  const columnsOf = new Map(exportedColumns().map(({ sheet, columns }) => [sheet, columns]))
  const value = (sheet: SheetSpec, row: TableRow, column: string) => {
    const written = exported(sheet, row, column, deps)
    return isLinkUrl(written) ? `<${written}>` : md(written)
  }
  /** I campi della riga, uno per voce, saltando quelli vuoti e quelli detti altrove. */
  const fields = (sheet: SheetSpec, row: TableRow, said: readonly string[]) =>
    (columnsOf.get(sheet) ?? []).flatMap((column) => {
      const written = said.includes(column) ? '' : value(sheet, row, column)
      return written ? [`${column}: ${written}`] : []
    })

  const names = new Set<string>()
  const file = (id: string, content: string): ExportFile => {
    let name = fileId(id)
    for (let n = 2; names.has(name); n++) name = `${fileId(id)} (${n})`
    names.add(name)
    return { name: `${name}.md`, type: 'text/markdown', content }
  }

  const groups = rows(SHEETS.groups)
    .map((row) => ({
      row,
      id: text(row.get('id')),
      name: text(row.get('nome')),
      shown: exported(SHEETS.groups, row, 'nome', deps),
    }))
    .filter((group) => group.id)
  const groupOf = groupResolver(groups)
  const projects = rows(SHEETS.projects)
    .map((row) => ({ row, id: text(row.get('id')), groupId: groupOf(row.get('GdL')) }))
    .filter((project) => project.id)
  const link = (id: string, shown: string) => `[${md(shown)}](${fileId(id)}.md)`

  const groupFiles = groups.map(({ row, id, shown }) =>
    file(
      id,
      `# ${md(shown || id)}\n\n` +
        list([`id: ${md(id)}`, ...fields(SHEETS.groups, row, ['id', 'nome'])]) +
        section(
          'Referenti',
          rows(SHEETS.referents)
            .filter((referent) => groupOf(referent.get('GdL')) === id)
            .map((referent) =>
              [
                value(SHEETS.referents, referent, 'nome da mostrare'),
                value(SHEETS.referents, referent, 'ruolo') || 'referente',
              ]
                .filter(Boolean)
                .join(', '),
            ),
        ) +
        section(
          'Cantieri',
          projects
            .filter((project) => project.groupId === id)
            .map((project) =>
              [
                `${link(project.id, project.id)} ${value(SHEETS.projects, project.row, 'titolo')}`.trim(),
                value(SHEETS.projects, project.row, 'stato'),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
        ) +
        section(
          'Incontri',
          rows(SHEETS.meetings)
            .filter((meeting) => groupOf(meeting.get('GdL')) === id)
            .filter((meeting) => !text(meeting.get('esito del controllo')).startsWith(NOT_APPLIED))
            .map((meeting) =>
              [value(SHEETS.meetings, meeting, 'data e ora'), value(SHEETS.meetings, meeting, 'link Meet')]
                .filter(Boolean)
                .join(' · '),
            ),
        ),
    ),
  )

  const projectFiles = projects.map(({ row, id, groupId }) => {
    const group = groups.find((candidate) => candidate.id === groupId)
    const said = value(SHEETS.projects, row, 'GdL')
    return file(
      id,
      `# ${value(SHEETS.projects, row, 'titolo') || md(id)}\n\n` +
        list([
          `id: ${md(id)}`,
          ...(group ? [`GdL: ${link(group.id, group.shown || group.id)}`] : said ? [`GdL: ${said}`] : []),
          ...fields(SHEETS.projects, row, ['id', 'GdL', 'titolo']),
        ]) +
        section(
          'Aggiornamenti',
          rows(SHEETS.updates)
            .filter((update) => appliedTo(text(update.get('esito del controllo'))) === id)
            .map((update) =>
              [
                value(SHEETS.updates, update, 'ora'),
                value(SHEETS.updates, update, 'a che punto è'),
                value(SHEETS.updates, update, 'cosa è successo'),
                ...['prossimo passo', 'per quando', 'serve aiuto'].map((column) => {
                  const written = value(SHEETS.updates, update, column)
                  return written && `${column}: ${written}`
                }),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
        ),
    )
  })
  return [...groupFiles, ...projectFiles]
}

/** Il cantiere a cui una risposta si è applicata, dall'esito che scrive il giro (updates.ts); vuoto se nessuno. */
const appliedTo = (outcome: string) => /^(?:applicata a|nuovo cantiere) (\S+)$/.exec(outcome)?.[1] ?? ''

/** Un'istantanea pubblicata, riletta con la forma che ha sul sito. */
function snapshot<T>(key: string, parse: (value: unknown) => T | null, deps: ExportDeps): T {
  const saved = deps.kv.get(key)
  if (saved === null) throw new ContentError(`l’istantanea ${key} non c’è su Cloudflare.`)
  let parsed: T | null = null
  try {
    parsed = parse(JSON.parse(saved))
  } catch {
    // Non è JSON: lo dice la riga dopo.
  }
  if (!parsed) throw new ContentError(`l’istantanea ${key} non si legge.`)
  return parsed
}

/**
 * Le due istantanee in JSON. Della riservata restano fuori le impronte delle mail, che non sono contenuti, e i link
 * precompilati dei Moduli, che portano il codice del gruppo.
 */
function jsonFiles(deps: ExportDeps): ExportFile[] {
  const json = (name: string, content: object): ExportFile => ({
    name,
    type: 'application/json',
    content: `${JSON.stringify(content, null, 2)}\n`,
  })
  const site = snapshot(SITE_KEY, parseSiteSnapshot, deps)
  const reserved = snapshot(RESERVED_KEY, parseReservedSnapshot, deps)
  return [
    json('sito.json', site),
    json('riservata.json', {
      ...reserved,
      people: reserved.people.map(({ memberNumber, roles, groupId }) => ({ memberNumber, roles, groupId })),
      groups: reserved.groups.map(({ id, name }) => ({ id, name })),
      projects: reserved.projects.map((project) => ({ ...project, updateUrl: undefined })),
    }),
  ]
}

const readme = (deps: ExportDeps): ExportFile => ({
  name: 'LEGGIMI.md',
  type: 'text/markdown',
  content: `# Bussola di RAMI · esportazione del ${italianDate(deps.today)}

I contenuti della Bussola in formato aperto, da portare su un’altra piattaforma:

- un file CSV per scheda del Foglio «Bussola · contenuti»: testo UTF-8, colonne separate da virgole, date AAAA-MM-GG;
- \`sito.json\` e \`riservata.json\`: ciò che il sito mostra ai soci e nella Riservata;
- un file Markdown per GdL e per cantiere: il nome del file è il suo id, che non cambia.

Qui non ci sono, apposta:

- il Foglio soci, l’elenco di chi entra e i link personali;
- le mail, i telefoni e le colonne coi nomi delle persone, salvo i referenti che hanno dato il consenso; resta il
  numero socio;
- il codice dei gruppi, la scheda «Salute» e le colonne aggiunte a mano.

Nei testi «[mail tolta]», «[numero tolto]» e «[nome tolto]» dicono cosa mancava.
Un nome scritto dentro un testo resta com’è: non si riconosce.
`,
})

/** Tutti i file dell'esportazione: si preparano tutti prima di scriverne uno. */
export function exportFiles(input: ExportDeps): ExportFile[] {
  // Una riga senza id non è un gruppo, come sul sito (readGroups): il suo nome nei ruoli non vale.
  const groups = (open(SHEETS.groups, input)?.rows ?? []).filter((group) => text(group.get('id')))
  const groupNames = groups.map((group) => text(group.get('nome')))
  const deps: Writing = { ...input, groupNames }
  const tables = new Map<SheetSpec, Table>()
  const csv = exportedColumns().flatMap(({ sheet, columns }): ExportFile[] => {
    const table = open(sheet, deps)
    if (!table) return []
    tables.set(sheet, table)
    const there = columns.filter((column) => table.header.has(column.toLowerCase()))
    const rows = table.rows.map((row) => there.map((column) => exported(sheet, row, column, deps)))
    return [{ name: `${sheet.name}.csv`, type: 'text/csv', content: csvText([there, ...rows]) }]
  })
  return [...csv, ...jsonFiles(deps), ...markdownFiles(tables, deps), readme(deps)]
}

const IN_PROGRESS = ' (in corso)'

/** Il giorno di una cartella d'esportazione, e se è ancora in corso; null se è un'altra cartella. */
function exportFolder(name: string): { date: CalendarDate; done: boolean } | null {
  const done = !name.endsWith(IN_PROGRESS)
  const date = done ? name : name.slice(0, -IN_PROGRESS.length)
  return isCalendarDate(date) ? { date, done } : null
}

/**
 * Le cartelle da mettere nel cestino: quelle finite oltre le ultime due, o di 59 giorni e più, e quelle rimaste a metà
 * un altro mese. Le altre cartelle, fatte a mano, non si toccano.
 */
export function foldersToTrash(names: readonly string[], today: CalendarDate): string[] {
  const folders = names.flatMap((name) => {
    const folder = exportFolder(name)
    return folder ? [{ name, ...folder }] : []
  })
  const done = folders.filter((folder) => folder.done).sort((a, b) => b.date.localeCompare(a.date))
  return [
    ...done.filter((folder, at) => at >= KEPT_EXPORTS || daysBetween(folder.date, today) >= EXPORT_DAYS),
    ...folders.filter((folder) => !folder.done && monthOf(folder.date) !== monthOf(today)),
  ].map((folder) => folder.name)
}

export type ExportState = {
  /** Il mese e il giorno dell'ultima esportazione finita, coi suoi file. */
  month: string
  doneOn: CalendarDate | ''
  files: number
  /** Il giorno in cui la più vecchia va nel cestino. */
  trashOn: CalendarDate | ''
  /** Ciò che non è riuscito, o è rimasto a metà: la notte dopo riprova. */
  error: string
}

export function readExportState(state: Pick<PublishState, 'get'>): ExportState {
  const empty: ExportState = { month: '', doneOn: '', files: 0, trashOn: '', error: '' }
  try {
    const saved: unknown = JSON.parse(state.get(EXPORT_STATE_KEY) ?? 'null')
    if (typeof saved !== 'object' || saved === null) return empty
    const { month, doneOn, files, trashOn, error } = saved as Record<string, unknown>
    const known =
      [month, doneOn, trashOn, error].every((value) => typeof value === 'string') && typeof files === 'number'
    return known ? (saved as ExportState) : empty
  } catch {
    return empty
  }
}

/** Crea o riprende la cartella del mese, e scrive ciò che manca. Dice quanti file ci sono, e se è finita. */
function exportMonth(deps: ExportDeps, month: string): { date: CalendarDate; files: number; left: number } {
  const { store, today } = deps
  const mine = store.folders().flatMap((name) => {
    const folder = exportFolder(name)
    return folder && monthOf(folder.date) === month ? [{ name, ...folder }] : []
  })
  const finished = mine.find((folder) => folder.done)
  if (finished) return { date: finished.date, files: store.files(finished.name).length, left: 0 }
  const files = exportFiles(deps)
  const started = mine[0]
  const date = started?.date ?? today
  const folder = `${date}${IN_PROGRESS}`
  if (!started) store.create(folder)
  const there = new Set(started ? store.files(folder) : [])
  const missing = files.filter((file) => !there.has(file.name))
  let written = 0
  for (const file of missing) {
    if (!deps.hasTime()) break
    store.write(folder, file)
    written++
  }
  if (written === missing.length) store.rename(folder, date)
  return { date, files: files.length, left: missing.length - written }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sentence = (message: string) => (/[.!?…]$/.test(message) ? message : `${message}.`)

/** Il giro di ogni notte: l'esportazione del mese se non c'è, e quelle vecchie nel cestino. */
export function runExports(deps: ExportDeps): { health: HealthRow; lines: string[] } {
  const before = readExportState(deps.state)
  const next: ExportState = { ...before, error: '' }
  const lines: string[] = []
  const month = monthOf(deps.today)
  let updated = false
  if (month && before.month !== month) {
    try {
      const { date, files, left } = exportMonth(deps, month)
      if (left) next.error = `Quella di questo mese è a ${files - left} file su ${files}: riprende la notte dopo.`
      else {
        Object.assign(next, { month, doneOn: date, files })
        updated = true
        lines.push(`Esportazione del ${italianDate(date)} nel Drive: ${files} file.`)
      }
    } catch (error) {
      next.error = `Quella di questo mese non è riuscita: ${sentence(messageOf(error))} Riprova la notte dopo.`
    }
  }
  // Le vecchie si guardano quando ne nasce una, o quando la più vecchia compie i suoi giorni.
  if (updated || (before.trashOn && deps.today >= before.trashOn)) {
    try {
      const names = deps.store.folders()
      const gone = foldersToTrash(names, deps.today)
      // Anche se il cestino non risponde, la notte dopo si riguarda.
      next.trashOn = deps.today
      for (const name of gone) {
        deps.store.trash(name)
        lines.push(`Esportazioni nel cestino di Drive: «${name}».`)
      }
      next.trashOn = nextTrash(names.filter((name) => !gone.includes(name)))
    } catch (error) {
      next.error ||= `Le esportazioni vecchie non sono andate nel cestino di Drive: ${sentence(messageOf(error))} Riprova la notte dopo.`
    }
  }
  if (next.error) lines.push(`Esportazioni: ${next.error}`)
  if (JSON.stringify(next) !== JSON.stringify(before)) deps.state.set(EXPORT_STATE_KEY, JSON.stringify(next))
  const last = next.doneOn
    ? `L’ultima è del ${italianDate(next.doneOn)}: ${next.files} file.`
    : 'Non ce n’è ancora una.'
  return {
    health: {
      piece: HEALTH.exports,
      status: next.error ? 'da guardare' : 'a posto',
      note: next.error || last,
      updated,
    },
    lines,
  }
}

/** Il giorno in cui la più vecchia di queste compie i suoi 59 giorni; vuoto se non ce n'è. */
function nextTrash(names: readonly string[]): CalendarDate | '' {
  const dates = names.flatMap((name) => {
    const folder = exportFolder(name)
    return folder?.done ? [folder.date] : []
  })
  const oldest = dates.sort()[0]
  return oldest ? new Date(Date.parse(oldest) + EXPORT_DAYS * 86_400_000).toISOString().slice(0, 10) : ''
}
