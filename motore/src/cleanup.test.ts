import { romeDate, SESSION_DAYS, type CalendarDate } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { ACCESS_COPY_KEY, logAccessEdit, rememberAccess } from './access-log.ts'
import {
  CLEANUP_STATE_KEY,
  cleanupView,
  isContactColumn,
  monthsBefore,
  readCleanupState,
  removeRows,
  runCleanup,
  type CleanupDeps,
} from './cleanup.ts'
import { readTable, SHEETS, type SheetSpec } from './content.ts'
import { COMMITMENT_FORM, MEETING_FORM, UPDATE_FORM } from './form.ts'
import { SOCI_SHEETS } from './members.ts'
import { memoryArchive, memoryState, memoryWorkbook, type MemoryArchive } from './memory.ts'

const TODAY = '2027-06-15'

const shift = (date: CalendarDate, days: number): CalendarDate =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
/** Mezzogiorno di Roma, come le ore che Google scrive: lo stesso giorno d'inverno e d'estate. */
const at = (date: CalendarDate) => new Date(`${date}T10:00:00Z`)

type Cells = Record<string, unknown>
const rowOf = (spec: SheetSpec, cells: Cells) => spec.columns.map((name) => cells[name] ?? '')
const sheetOf = (spec: SheetSpec, ...rows: Cells[]) => [[...spec.columns], ...rows.map((cells) => rowOf(spec, cells))]

/** Le schede coi soli titoli, come le lasciano le preparazioni. */
const headers = (specs: Record<string, SheetSpec>) =>
  Object.fromEntries(Object.values(specs).map((spec) => [spec.name, sheetOf(spec)]))

type Setup = {
  /** Le schede con qualcosa dentro; le altre ci sono, vuote. Con `missing` quelle schede non ci sono. */
  soci?: Record<string, unknown[][]>
  content?: Record<string, unknown[][]>
  missing?: readonly SheetSpec[]
  forms?: Partial<Record<'updates' | 'meetings' | 'commitments', MemoryArchive | null>>
  enabled?: boolean
}

function setup({ soci = {}, content = {}, missing = [], forms = {}, enabled = true }: Setup = {}) {
  const state = memoryState()
  const sheets = { soci: { ...headers(SOCI_SHEETS), ...soci }, content: { ...headers(SHEETS), ...content } }
  for (const spec of missing) for (const book of Object.values(sheets)) delete book[spec.name]
  const books = { soci: memoryWorkbook(sheets.soci), content: memoryWorkbook(sheets.content) }
  const archives = { updates: memoryArchive([]), meetings: memoryArchive([]), commitments: memoryArchive([]), ...forms }
  const deps = (today = TODAY, on = enabled): CleanupDeps => ({
    ...books,
    forms: archives,
    state,
    today,
    toCalendarDate: romeDate,
    enabled: on,
  })
  const rows = (spec: SheetSpec) => {
    const book = Object.values(SHEETS).some((sheet) => sheet === spec) ? books.content : books.soci
    return readTable(book, { ...spec, required: [] }).rows.map((row) => (column: string) => row.get(column))
  }
  const run = (today = TODAY, on = enabled) => runCleanup(deps(today, on))
  const saved = () => readCleanupState(state)
  /** Le righe tolte da una scheda o da un Modulo, com'è scritto nello stato. */
  const count = (name: string) => saved()?.counts.find((part) => part.name === name)
  return { state, books, archives, deps, rows, run, saved, count }
}

const closedCommitment = (closedOn: CalendarDate, cells: Cells = {}): Cells => ({
  id: 'IMP-1',
  titolo: 'La guida',
  stato: 'chiuso',
  esito: 'completato',
  'proposto da (numero socio)': 34,
  'proposto il': at(shift(closedOn, -60)),
  'chiuso il': closedOn,
  ...cells,
})
const usageRow = (month: string): Cells => ({ mese: month, area: 'richieste GdL', 'persone distinte': 1, richieste: 1 })

describe('monthsBefore', () => {
  it.each([
    ['2027-06-15', 12, '2026-06-15'],
    ['2027-06-15', 24, '2025-06-15'],
    ['2027-01-31', 1, '2026-12-31'],
    ['2027-03-31', 1, '2027-02-28'],
    ['2028-03-31', 1, '2028-02-29'],
    ['2028-02-29', 12, '2027-02-28'],
    ['2027-01-01', 1, '2026-12-01'],
    ['2027-06-15', 120, '2017-06-15'],
  ])('%s, %i mesi prima: %s', (date, months, expected) => {
    expect(monthsBefore(date, months)).toBe(expected)
  })
})

describe('ogni soglia: il giorno prima resta tutto, il giorno stesso pure, il giorno dopo si toglie', () => {
  type Case = {
    name: string
    months: number
    spec: SheetSpec
    soci?: (day: CalendarDate) => Record<string, unknown[][]>
    content?: (day: CalendarDate) => Record<string, unknown[][]>
  }
  const linked = (spec: SheetSpec) => (day: CalendarDate) => ({
    [SHEETS.commitments.name]: sheetOf(SHEETS.commitments, closedCommitment(day)),
    [spec.name]: sheetOf(spec, { impegno: 'IMP-1', 'numero socio': 7, quando: at(shift(day, -10)) }),
  })
  const cases: Case[] = [
    {
      name: '«Invii», 24 mesi da «mandato il»',
      months: 24,
      spec: SOCI_SHEETS.dispatch,
      soci: (day) => ({
        [SOCI_SHEETS.dispatch.name]: sheetOf(SOCI_SHEETS.dispatch, {
          'numero socio': 3,
          tipo: 'sollecito',
          'mandato il': at(day),
        }),
      }),
    },
    {
      name: '«Registro di Accessi», 24 mesi da «quando»',
      months: 24,
      spec: SOCI_SHEETS.accessLog,
      soci: (day) => ({
        [SOCI_SHEETS.accessLog.name]: sheetOf(SOCI_SHEETS.accessLog, { quando: at(day), 'quali celle': 'B2' }),
      }),
    },
    {
      name: '«Registro privacy», 60 mesi da «chiuso il»',
      months: 60,
      spec: SOCI_SHEETS.privacyLog,
      soci: (day) => ({
        [SOCI_SHEETS.privacyLog.name]: sheetOf(SOCI_SHEETS.privacyLog, {
          data: shift(day, -30),
          tipo: 'richiesta',
          'chiuso il': day,
        }),
      }),
    },
    {
      name: '«Link personali» scaduti, 12 mesi da «scade il»',
      months: 12,
      spec: SOCI_SHEETS.links,
      soci: (day) => ({
        [SOCI_SHEETS.links.name]: sheetOf(SOCI_SHEETS.links, {
          impronta: 'a'.repeat(64),
          'numero socio': 3,
          'creato il': at(shift(day, -730)),
          'scade il': day,
        }),
      }),
    },
    {
      name: '«Link personali» ritirati, 12 mesi da «ritirato il»',
      months: 12,
      spec: SOCI_SHEETS.links,
      soci: (day) => ({
        [SOCI_SHEETS.links.name]: sheetOf(SOCI_SHEETS.links, {
          impronta: 'b'.repeat(64),
          'numero socio': 3,
          'creato il': at(shift(day, -10)),
          'scade il': shift(day, 720),
          'ritirato il': at(day),
        }),
      }),
    },
    {
      name: '«Pagamenti», 10 anni',
      months: 120,
      spec: SOCI_SHEETS.payments,
      soci: (day) => ({
        // L'anno della quota è quello prima: conta la data, che è la più recente.
        [SOCI_SHEETS.payments.name]: sheetOf(SOCI_SHEETS.payments, {
          id: 'P-1',
          "vale per l'anno": Number(day.slice(0, 4)) - 1,
          data: day,
          'registrato il': day,
        }),
      }),
    },
    { name: '«Candidature»', months: 12, spec: SHEETS.applications, content: linked(SHEETS.applications) },
    { name: '«Consegne»', months: 12, spec: SHEETS.deliveries, content: linked(SHEETS.deliveries) },
    { name: '«A che punto sono»', months: 12, spec: SHEETS.progressNotes, content: linked(SHEETS.progressNotes) },
    {
      name: '«Richieste GdL», 12 mesi da «quando»',
      months: 12,
      spec: SHEETS.joinRequests,
      content: (day) => ({
        [SHEETS.joinRequests.name]: sheetOf(SHEETS.joinRequests, { GdL: 'GDL-orti', quando: at(day) }),
        [SHEETS.usage.name]: sheetOf(SHEETS.usage, usageRow(day.slice(0, 7))),
      }),
    },
    {
      name: '«Impegni», la riga, 10 anni da «chiuso il»',
      months: 120,
      spec: SHEETS.commitments,
      content: (day) => ({ [SHEETS.commitments.name]: sheetOf(SHEETS.commitments, closedCommitment(day)) }),
    },
    {
      name: '«Aggiornamenti», 24 mesi da «ora»',
      months: 24,
      spec: SHEETS.updates,
      content: (day) => ({
        [SHEETS.updates.name]: sheetOf(SHEETS.updates, { 'id risposta': 'R-1', ora: at(day), 'chi sei': 'Ada' }),
      }),
    },
    {
      name: '«Proposte di impegno», 24 mesi da «ora»',
      months: 24,
      spec: SHEETS.commitmentResponses,
      content: (day) => ({
        [SHEETS.commitmentResponses.name]: sheetOf(SHEETS.commitmentResponses, { 'id risposta': 'R-1', ora: at(day) }),
      }),
    },
  ]
  const left = (test: Case, day: CalendarDate, today = TODAY) => {
    const bench = setup({ soci: test.soci?.(day) ?? {}, content: test.content?.(day) ?? {} })
    bench.run(today)
    expect(bench.saved()?.failed, 'niente errori').toEqual([])
    expect(bench.saved()?.kept, 'niente righe in dubbio').toEqual([])
    const rows = bench.rows(test.spec).length
    expect(bench.count(`«${test.spec.name}»`)?.removed ?? 0, 'il conto è quello delle righe').toBe(1 - rows)
    return rows
  }

  it.each(cases)('$name', (test) => {
    const threshold = monthsBefore(TODAY, test.months)
    expect(left(test, shift(threshold, 1)), 'il giorno prima di compiere i mesi').toBe(1)
    expect(left(test, threshold), 'il giorno in cui li compie').toBe(1)
    expect(left(test, shift(threshold, -1)), 'il giorno dopo').toBe(0)
  })

  it.each(cases)('$name: un mese dopo si toglie, un mese prima resta (i criteri)', (test) => {
    expect(left(test, monthsBefore(TODAY, test.months + 1))).toBe(0)
    expect(left(test, monthsBefore(TODAY, test.months - 1))).toBe(1)
  })
})

describe('«Soci»: mail e telefono di chi ha receduto', () => {
  const member = (leftOn: unknown, cells: Cells = {}): Cells => ({
    numero: 5,
    cognome: 'Esposito',
    nome: 'Anna',
    mail: 'anna@example.org',
    telefono: '333 1234567',
    tipo: 'sostenitore',
    'ammesso il': '2020-03-14',
    delibera: '12/2020',
    'receduto il': leftOn,
    note: 'ha lasciato i semi',
    ...cells,
  })
  const after = (leftOn: unknown, cells: Cells = {}) => {
    const bench = setup({ soci: { [SOCI_SHEETS.members.name]: sheetOf(SOCI_SHEETS.members, member(leftOn, cells)) } })
    bench.run()
    return bench
  }
  const contacts = (leftOn: unknown) => {
    const get = after(leftOn).rows(SOCI_SHEETS.members)[0]
    return [get?.('mail'), get?.('telefono')]
  }

  it('receduto da 13 mesi: mail e telefono vuoti, il resto della riga com’era', () => {
    const bench = after('2026-05-15')
    expect(bench.books.soci.sheets[SOCI_SHEETS.members.name]?.[1]).toEqual(
      rowOf(SOCI_SHEETS.members, member('2026-05-15', { mail: '', telefono: '' })),
    )
    expect(bench.count('«Soci»')).toEqual({ name: '«Soci»', removed: 0, cleared: 1, responses: 0 })
  })

  it('receduto da 11 mesi: non cambia niente', () => {
    const bench = after('2026-07-15')
    expect(bench.books.soci.sheets[SOCI_SHEETS.members.name]?.[1]).toEqual(
      rowOf(SOCI_SHEETS.members, member('2026-07-15')),
    )
    expect(bench.count('«Soci»')).toBeUndefined()
  })

  it('i confini: il giorno in cui compie 12 mesi resta, il giorno dopo no', () => {
    expect(contacts('2026-06-15')).toEqual(['anna@example.org', '333 1234567'])
    expect(contacts('2026-06-14')).toEqual(['', ''])
    expect(contacts(at('2026-06-14'))).toEqual(['', ''])
    expect(contacts('14/06/2026')).toEqual(['', ''])
  })

  it('chi non ha receduto, o recede in futuro, resta', () => {
    expect(contacts('')).toEqual(['anna@example.org', '333 1234567'])
    expect(contacts('2027-12-31')).toEqual(['anna@example.org', '333 1234567'])
    // E non è in dubbio: «Da controllare» non elenca tutti i soci.
    expect(after('').saved()?.kept).toEqual([])
  })

  it('se «Soci» cambia fra la lettura e lo svuotamento, non tocca niente e riprova', () => {
    const rows = [member('2025-01-10'), member('', { numero: 6, mail: 'bruno@example.org' })]
    const bench = setup({ soci: { [SOCI_SHEETS.members.name]: sheetOf(SOCI_SHEETS.members, ...rows) } })
    const { soci } = bench.books
    const values = soci.values.bind(soci)
    let reads = 0
    soci.values = (name) => {
      if (name === SOCI_SHEETS.members.name && ++reads === 2)
        (soci.sheets[name] as unknown[][]).splice(1, 0, rowOf(SOCI_SHEETS.members, member('', { numero: 4 })))
      return values(name)
    }
    bench.run()
    expect(bench.rows(SOCI_SHEETS.members).map((get) => get('mail'))).toEqual([
      'anna@example.org',
      'anna@example.org',
      'bruno@example.org',
    ])
    expect(bench.saved()?.failed).toEqual(['«Soci» è cambiata mentre la pulizia lavorava: non ha tolto niente.'])
    soci.values = values
    bench.run(shift(TODAY, 1))
    expect(bench.rows(SOCI_SHEETS.members).map((get) => get('mail'))).toEqual([
      'anna@example.org',
      '',
      'bruno@example.org',
    ])
  })

  it('una riga già vuota non si conta', () => {
    const bench = after('2020-01-10', { mail: '', telefono: '' })
    expect(bench.count('«Soci»')).toBeUndefined()
    expect(bench.saved()?.counts).toEqual([])
  })

  it('una data che non si legge, o di prima del 2015, non svuota niente e si dice', () => {
    const unreadable = after('a fine 2024')
    expect(unreadable.rows(SOCI_SHEETS.members)[0]?.('mail')).toBe('anna@example.org')
    expect(unreadable.saved()?.kept).toEqual([
      '«Soci», riga 2: la data in «receduto il» manca o non torna. La pulizia non la tocca.',
    ])
    // Un'ora scritta al posto di un giorno arriva da Google come il 30/12/1899.
    const hour = after(new Date('1899-12-30T09:30:00Z'))
    expect(hour.rows(SOCI_SHEETS.members)[0]?.('mail')).toBe('anna@example.org')
    expect(hour.saved()?.kept).toHaveLength(1)
    // Senza contatti da svuotare non c'è niente da dire, e senza una data buona le note non si guardano.
    expect(after('a fine 2024', { mail: '', telefono: '' }).saved()?.kept).toEqual([])
    expect(after('a fine 2024', { mail: '', telefono: '', note: 'a@example.org' }).saved()?.kept).toEqual([])
  })

  it('svuota anche le colonne di contatti in più, che la migrazione mette in fondo', () => {
    const spec = { ...SOCI_SHEETS.members, columns: [...SOCI_SHEETS.members.columns, 'telefono (2)', 'PEC', 'comune'] }
    const bench = setup({
      soci: {
        [spec.name]: sheetOf(
          spec,
          member('2026-01-10', { 'telefono (2)': '0823 1', PEC: 'a@pec.example', comune: 'Aosta' }),
        ),
      },
    })
    bench.run()
    const get = bench.rows(spec)[0]
    expect(['mail', 'telefono', 'telefono (2)', 'PEC'].map((name) => get?.(name))).toEqual(['', '', '', ''])
    expect(get?.('comune')).toBe('Aosta')
    expect(get?.('cognome')).toBe('Esposito')
  })

  /** Un socio che ha receduto, con una colonna in più che porta la migrazione: cosa resta in quella cella. */
  const extra = (column: string, value: unknown, leftOn = '2026-01-10') => {
    const spec = { ...SOCI_SHEETS.members, columns: [...SOCI_SHEETS.members.columns, column] }
    const bench = setup({
      soci: { [spec.name]: sheetOf(spec, member(leftOn, { mail: '', telefono: '', [column]: value })) },
    })
    bench.run()
    return { bench, left: bench.rows(spec)[0]?.(column) }
  }

  it.each([
    ['telefono (2)', '0823 1'],
    ['Cellulare', '333 - 123 - 45 - 67'],
    ['Cellulare', 3331234567],
    ['WhatsApp', 'lo stesso'],
    ['Telegram', '@gino'],
    ['Recapiti telefonici', 'casa 0823 123456'],
    ['PEC', 'xenia@pec.example'],
  ] as [string, unknown][])('in «%s» svuota %j', (column, value) => {
    const { bench, left } = extra(column, value)
    expect(left).toBe('')
    expect(bench.count('«Soci»')?.cleared).toBe(1)
    expect(bench.saved()?.kept).toEqual([])
  })

  it.each([
    ['Mail inviata il', '12/03/2024'],
    ['Mail inviata il', new Date('2024-03-12T09:00:00Z')],
    ['Mail inviata il', new Date('una data rotta')],
    ['Consenso mail', 'sì'],
    ['Consenso mail', 'Si'],
    ['Consenso mail', 'vero'],
    ['Consenso mail', 'FALSO'],
    ['Gruppo WhatsApp', 'NO'],
    ['Gruppo WhatsApp', 'x'],
    ['Gruppo WhatsApp', true],
    ['Gruppo WhatsApp', false],
    ['Cellulare', ''],
  ] as [string, unknown][])('in «%s» resta %s: non è un contatto, e ciò che toglie non torna', (column, value) => {
    const { bench, left } = extra(column, value)
    expect(left).toEqual(value)
    expect(bench.saved()).toMatchObject({ counts: [], kept: [] })
  })

  it.each(['Partita IVA', 'IBAN', 'comune'])('le altre colonne, come «%s», non si guardano', (column) => {
    for (const value of ['01234567890', 'a@example.org']) {
      const { bench, left } = extra(column, value)
      expect(left).toBe(value)
      expect(bench.saved()).toMatchObject({ counts: [], kept: [] })
    }
  })

  it('«mail» e «telefono» si svuotano sempre, qualunque cosa ci sia scritto', () => {
    const bench = after('2026-01-10', { mail: 'no', telefono: '12/03/2024' })
    const get = bench.rows(SOCI_SHEETS.members)[0]
    expect([get?.('mail'), get?.('telefono')]).toEqual(['', ''])
  })

  it('della stessa riga svuota le celle dei contatti e lascia la data che sta accanto', () => {
    const spec = { ...SOCI_SHEETS.members, columns: [...SOCI_SHEETS.members.columns, 'Mail inviata il', 'Cellulare'] }
    const row = member('2026-01-10', { 'Mail inviata il': '12/03/2024', Cellulare: '333 1234567' })
    const bench = setup({ soci: { [spec.name]: sheetOf(spec, row) } })
    bench.run()
    const get = bench.rows(spec)[0]
    expect(['mail', 'telefono', 'Mail inviata il', 'Cellulare'].map((name) => get?.(name))).toEqual([
      '',
      '',
      '12/03/2024',
      '',
    ])
    expect(bench.count('«Soci»')?.cleared).toBe(1)
  })

  it.each(['mail', 'E-mail', 'Email', 'telefono', 'telefono (2)', 'Cellulare', 'Tel. casa', 'tel', 'cell', 'PEC'])(
    '«%s» è un contatto',
    (name) => expect(isContactColumn(name)).toBe(true),
  )
  it('una mail o un telefono nelle note non si tocca, perché lì può esserci altro, e «Da controllare» lo dice', () => {
    const told =
      '«Soci», riga 2: in «note» c’è una mail o un telefono di chi ha receduto da più di 12 mesi. Si toglie a mano.'
    const bench = after('2026-01-10', { note: 'meglio WhatsApp 333 7654321' })
    const get = bench.rows(SOCI_SHEETS.members)[0]
    expect([get?.('mail'), get?.('note')]).toEqual(['', 'meglio WhatsApp 333 7654321'])
    expect(bench.saved()?.kept).toEqual([told])
    // Anche quando le colonne dei contatti sono già vuote: la dice ogni notte, finché qualcuno la toglie.
    bench.run(shift(TODAY, 1))
    expect(bench.saved()?.kept).toEqual([told])
    bench.books.soci.setCell(SOCI_SHEETS.members.name, 1, SOCI_SHEETS.members.columns.indexOf('note'), 'ha i semi')
    bench.run(shift(TODAY, 2))
    expect(bench.saved()?.kept).toEqual([])
  })

  it('le note di chi è socio, o ha receduto da meno di 12 mesi, o senza contatti, non si dicono', () => {
    const note = 'scrivere a gino@example.org'
    for (const leftOn of ['', '2026-06-15', '2027-12-31'])
      expect(after(leftOn, { note }).saved()?.kept, leftOn).toEqual([])
    expect(after('2026-01-10', { note: 'ricevuta 12/2020, socio dal 14/03/2020' }).saved()?.kept).toEqual([])
    expect(after('2026-06-14', { note }).saved()?.kept).toHaveLength(1)
  })

  it.each([
    ...['nota', 'Note interne', 'osservazioni', 'Annotazioni', 'commenti'],
    ...['Contatti', 'contatto', 'Ultimo contatto', 'recapito', 'Recapito postale'],
  ])('un contatto in «%s», che porta la migrazione, resta e si dice: lì può esserci altro', (column) => {
    const { bench, left } = extra(column, 'via Roma 12, cell 333 1234567')
    expect(left).toBe('via Roma 12, cell 333 1234567')
    expect(bench.saved()).toMatchObject({
      counts: [],
      kept: [
        `«Soci», riga 2: in «${column.toLowerCase()}» c’è una mail o un telefono di chi ha receduto da più di 12 mesi. ` +
          'Si toglie a mano.',
      ],
    })
    // Senza una mail o un telefono non c’è niente da dire, e chi è socio o ha receduto da poco non si guarda.
    for (const value of ['12/03/2024', 'via Roma 12, 47921 Rimini', 'sì', new Date('2024-03-12T09:00:00Z')])
      expect(extra(column, value).bench.saved(), String(value)).toMatchObject({ counts: [], kept: [] })
    for (const leftOn of ['', '2026-06-15'])
      expect(extra(column, 'a@example.org', leftOn).bench.saved(), leftOn).toMatchObject({ counts: [], kept: [] })
  })

  it('le righe con un contatto nelle note si dicono insieme', () => {
    const spec = { ...SOCI_SHEETS.members, columns: [...SOCI_SHEETS.members.columns, 'Note (2)', 'osservazioni'] }
    const bench = setup({
      soci: {
        [spec.name]: sheetOf(
          spec,
          member('2026-01-10', { 'Note (2)': 'cell 333 1234567' }),
          member('2026-01-10', { numero: 6, osservazioni: 'b@example.org' }),
          member('2026-01-10', { numero: 7 }),
        ),
      },
    })
    bench.run()
    expect(bench.saved()?.kept).toEqual([
      '«Soci», righe 2 e 3: in «note (2)» e «osservazioni» c’è una mail o un telefono di chi ha receduto da più di ' +
        '12 mesi. Si toglie a mano.',
    ])
  })

  it.each(['seconda mail', 'mail 2', 'posta elettronica', 'WhatsApp', 'Telegram', 'Recapiti telefonici'])(
    '«%s» è un contatto',
    (name) => expect(isContactColumn(name)).toBe(true),
  )
  it.each([
    ...SOCI_SHEETS.members.columns.filter((name) => name !== 'mail' && name !== 'telefono'),
    'comune',
    'specie',
    'pecore',
    'cella frigo',
    'telaio',
    'codice fiscale',
    'Contatti',
    'Ultimo contatto',
    'recapito',
    '',
    12,
  ])('«%s» non è un contatto', (name) => expect(isContactColumn(name)).toBe(false))
})

describe('«Registro privacy»', () => {
  it('una richiesta ancora aperta resta, per quanto vecchia, e non è in dubbio', () => {
    const open = { data: '2018-01-10', tipo: 'richiesta', 'socio o fatto': 'n. 3' }
    const bench = setup({ soci: { [SOCI_SHEETS.privacyLog.name]: sheetOf(SOCI_SHEETS.privacyLog, open) } })
    bench.run()
    expect(bench.rows(SOCI_SHEETS.privacyLog)).toHaveLength(1)
    expect(bench.saved()).toMatchObject({ counts: [], kept: [] })
  })

  it('chiusa con una data che non si legge, resta e si dice', () => {
    const closed = { data: '2018-01-10', tipo: 'richiesta', 'chiuso il': 'sì' }
    const bench = setup({ soci: { [SOCI_SHEETS.privacyLog.name]: sheetOf(SOCI_SHEETS.privacyLog, closed) } })
    bench.run()
    expect(bench.saved()?.kept).toEqual([
      '«Registro privacy», riga 2: la data in «chiuso il» manca o non torna. La pulizia non la tocca.',
    ])
  })
})

describe('«Pagamenti»: conta la data più recente', () => {
  const after = (...payments: Cells[]) => {
    const bench = setup({ soci: { [SOCI_SHEETS.payments.name]: sheetOf(SOCI_SHEETS.payments, ...payments) } })
    bench.run()
    return bench
  }
  const ids = (...payments: Cells[]) =>
    after(...payments)
      .rows(SOCI_SHEETS.payments)
      .map((get) => get('id'))

  it('un pagamento di 9 anni fa resta', () => {
    expect(ids({ id: 'P-1', "vale per l'anno": 2018, data: '2018-06-15', 'registrato il': '2018-06-15' })).toEqual([
      'P-1',
    ])
  })

  it('una quota portata dalla migrazione resta 10 anni da quando è scritta', () => {
    const migrated = { id: 'L-1', "vale per l'anno": 2016, data: '', 'registrato il': '2026-12-10' }
    expect(ids(migrated)).toEqual(['L-1'])
  })

  it('la quota dell’anno dopo conta fino alla fine di quell’anno', () => {
    const ahead = { data: '2016-11-20', 'registrato il': '2016-11-20', "vale per l'anno": 2017 }
    expect(ids({ id: 'P-1', ...ahead })).toEqual(['P-1'])
    expect(ids({ id: 'P-2', ...ahead, "vale per l'anno": 2016 })).toEqual([])
  })

  it('i contanti arrivati dopo contano da quando sono arrivati', () => {
    const cash = { data: '2016-05-10', 'registrato il': '2016-05-10', "vale per l'anno": 2016 }
    expect(ids({ id: 'P-1', ...cash, 'contanti ricevuti il': '2017-07-01' })).toEqual(['P-1'])
    expect(ids({ id: 'P-1', ...cash, 'contanti ricevuti il': '2016-06-01' })).toEqual([])
  })

  it('senza nessuna data, o con una che non si legge, resta e si dice', () => {
    const bench = after(
      { id: 'P-1' },
      { id: 'P-2', data: '2016-05-10', 'registrato il': 'boh', "vale per l'anno": 2016 },
      { id: 'P-3', data: '2016-05-10', 'registrato il': '2016-05-10', "vale per l'anno": 2016 },
    )
    expect(bench.rows(SOCI_SHEETS.payments).map((get) => get('id'))).toEqual(['P-1', 'P-2'])
    expect(bench.saved()?.kept).toEqual([
      '«Pagamenti», righe 2 e 3: le date del pagamento mancano o non tornano. La pulizia non le tocca.',
    ])
    // L'anno da solo conta, ma non uno di prima del 2015.
    expect(ids({ id: 'P-4', "vale per l'anno": 2016 }, { id: 'P-5', "vale per l'anno": 1999 })).toEqual(['P-5'])
  })
})

describe('«Estratto conto»: l’anno in corso e quello prima', () => {
  const lines = (today: CalendarDate, ...dates: unknown[]) => {
    const bench = setup({
      soci: {
        [SOCI_SHEETS.bank.name]: sheetOf(
          SOCI_SHEETS.bank,
          ...dates.map((date) => ({ data: date, importo: 30, causale: 'quota' })),
        ),
      },
    })
    bench.run(today)
    return bench
  }
  const dates = (today: CalendarDate, ...cells: unknown[]) =>
    lines(today, ...cells)
      .rows(SOCI_SHEETS.bank)
      .map((get) => get('data'))

  it('alla pulizia del 2027 le righe del 2025 non ci sono più, quelle del 2026 restano', () => {
    const all = ['2025-01-02', '2025-12-31', '2026-01-01', '2026-12-31', '2027-01-02']
    expect(dates('2027-01-01', ...all)).toEqual(['2026-01-01', '2026-12-31', '2027-01-02'])
    expect(dates('2027-12-31', ...all)).toEqual(['2026-01-01', '2026-12-31', '2027-01-02'])
    expect(dates('2026-12-31', ...all)).toEqual(all)
    expect(dates('2028-01-01', ...all)).toEqual(['2027-01-02'])
  })

  it('una data che non si legge resta: la dice già «Da controllare»; di prima del 2015 si dice qui', () => {
    const bench = lines('2027-06-15', 'boh', '', '1999-01-02', '2025-03-03')
    expect(bench.rows(SOCI_SHEETS.bank).map((get) => get('data'))).toEqual(['boh', '', '1999-01-02'])
    expect(bench.saved()?.kept).toEqual([
      '«Estratto conto», riga 4: la data in «data» manca o non torna. La pulizia non la tocca.',
    ])
  })
})

describe('«Link personali» e il telefono che si ricorda', () => {
  const links = (...rows: Cells[]) => ({ [SOCI_SHEETS.links.name]: sheetOf(SOCI_SHEETS.links, ...rows) })

  it('un link scaduto e poi ritirato conta dal ritiro; la riga segnaposto del ritiro pure', () => {
    const bench = setup({
      soci: links(
        { impronta: 'a'.repeat(64), 'scade il': '2025-12-01', 'ritirato il': at('2026-12-01') },
        { impronta: 'ritiro', 'ritirato il': at('2026-12-01') },
        { impronta: 'ritiro', 'ritirato il': at('2026-05-01') },
      ),
    })
    bench.run()
    expect(bench.rows(SOCI_SHEETS.links)).toHaveLength(2)
    expect(bench.saved()?.kept).toEqual([])
  })

  it('senza una data buona la riga resta e si dice', () => {
    const bench = setup({
      soci: links(
        { impronta: 'a'.repeat(64), 'scade il': '' },
        { impronta: 'b'.repeat(64), 'scade il': '2025-12-01', 'ritirato il': 'sì' },
      ),
    })
    bench.run()
    expect(bench.rows(SOCI_SHEETS.links)).toHaveLength(2)
    expect(bench.saved()?.kept).toEqual([
      '«Link personali», riga 2: la data in «scade il» manca o non torna. La pulizia non la tocca.',
      '«Link personali», riga 3: la data in «ritirato il» manca o non torna. La pulizia non la tocca.',
    ])
  })

  it('quando la riga di un ritiro si toglie, ogni telefono che si ricordava da prima del ritiro è già scaduto', () => {
    // Un giorno alla volta su quattro anni, coi bisestili: il primo giorno in cui la riga si toglie viene dopo l'ultimo
    // in cui un cookie messo il giorno del ritiro può ancora valere.
    for (let day = 0; day < 1500; day += 13) {
      const retiredOn = shift('2026-01-01', day)
      const lastCookieDay = shift(retiredOn, SESSION_DAYS)
      const on = (today: CalendarDate) => {
        const bench = setup({ soci: links({ impronta: 'ritiro', 'ritirato il': at(retiredOn) }) })
        bench.run(today)
        return bench.rows(SOCI_SHEETS.links).length
      }
      expect(on(lastCookieDay), `${retiredOn}: l’ultimo giorno del cookie la riga c’è`).toBe(1)
      expect(on(shift(lastCookieDay, 2)), `${retiredOn}: due giorni dopo non c’è più`).toBe(0)
    }
  })
})

describe('gli impegni', () => {
  const names = ['proposto da (nome)', 'proposto da (cognome)', 'proposto da (mail)'] as const
  const proposed = (proposedOn: unknown, cells: Cells = {}): Cells => ({
    id: 'IMP-1',
    titolo: 'La guida',
    stato: 'aperto',
    'proposto da (numero socio)': 34,
    'proposto da (nome)': 'Ada',
    'proposto da (cognome)': 'Bruni',
    'proposto da (mail)': 'ada@example.org',
    'proposto il': proposedOn,
    note: 'una nota',
    ...cells,
  })
  const commitments = (...rows: Cells[]) => ({
    [SHEETS.commitments.name]: sheetOf(SHEETS.commitments, ...rows),
  })
  const after = (...rows: Cells[]) => {
    const bench = setup({ content: commitments(...rows) })
    bench.run()
    return bench
  }

  it('proposto 25 mesi fa: nome, cognome e mail vuoti, il numero socio e il resto restano', () => {
    const bench = after(proposed(at('2025-05-15')))
    expect(bench.books.content.sheets[SHEETS.commitments.name]?.[1]).toEqual(
      rowOf(
        SHEETS.commitments,
        proposed(at('2025-05-15'), {
          'proposto da (nome)': '',
          'proposto da (cognome)': '',
          'proposto da (mail)': '',
        }),
      ),
    )
    expect(bench.count('«Impegni»')).toEqual({ name: '«Impegni»', removed: 0, cleared: 1, responses: 0 })
  })

  it('proposto 23 mesi fa: non cambia niente', () => {
    const bench = after(proposed(at('2025-07-15')))
    expect(bench.books.content.sheets[SHEETS.commitments.name]?.[1]).toEqual(
      rowOf(SHEETS.commitments, proposed(at('2025-07-15'))),
    )
    expect(bench.saved()?.counts).toEqual([])
  })

  it('i confini dei 24 mesi: il giorno in cui li compie resta, il giorno dopo si svuota', () => {
    const name = (day: CalendarDate) => after(proposed(at(day))).rows(SHEETS.commitments)[0]?.('proposto da (nome)')
    expect(name('2025-06-15')).toBe('Ada')
    expect(name('2025-06-14')).toBe('')
  })

  it('senza «proposto il» resta e si dice, se c’è un nome; senza nomi non c’è niente da dire', () => {
    const bench = after(proposed(''), proposed('boh', Object.fromEntries(names.map((name) => [name, '']))))
    expect(bench.rows(SHEETS.commitments)[0]?.('proposto da (nome)')).toBe('Ada')
    expect(bench.saved()?.kept).toEqual([
      '«Impegni», riga 2: la data in «proposto il» manca o non torna. La pulizia non la tocca.',
    ])
  })

  it('la riga intera resta 10 anni dalla chiusura: vuota di nomi, col numero socio', () => {
    const bench = after(proposed(at('2018-01-10'), { stato: 'chiuso', esito: 'completato', 'chiuso il': '2018-06-14' }))
    const get = bench.rows(SHEETS.commitments)[0]
    expect(names.map((name) => get?.(name))).toEqual(['', '', ''])
    expect(get?.('proposto da (numero socio)')).toBe(34)
  })

  it('una riga che se ne va intera si conta una volta sola, e non si svuota prima', () => {
    const bench = after(proposed(at('2016-01-10'), { stato: 'chiuso', esito: 'completato', 'chiuso il': '2016-06-14' }))
    const { content } = bench.books
    expect(bench.rows(SHEETS.commitments)).toEqual([])
    expect(content.sheets[SHEETS.commitments.name]).toHaveLength(1)
    expect(bench.saved()?.counts).toEqual([{ name: '«Impegni»', removed: 1, cleared: 0, responses: 0 }])
  })

  it('un impegno aperto, o respinto, non si toglie mai, nemmeno con una data vecchia', () => {
    const bench = after(
      proposed('2016-01-10', { 'chiuso il': '2016-02-02' }),
      proposed('2016-01-10', { id: 'IMP-2', stato: 'respinto' }),
      proposed('2016-01-10', { id: 'IMP-3', stato: 'respinto', 'chiuso il': '2016-02-02' }),
    )
    expect(bench.rows(SHEETS.commitments)).toHaveLength(3)
  })

  describe('candidature, consegne e «A che punto sono»', () => {
    const applications = (...ids: string[]) => ({
      [SHEETS.applications.name]: sheetOf(
        SHEETS.applications,
        ...ids.map((id) => ({ impegno: id, 'numero socio': 7, quando: at('2020-02-02') })),
      ),
    })
    const kept = (rows: Cells[], ...ids: string[]) => {
      const bench = setup({ content: { ...commitments(...rows), ...applications(...ids) } })
      bench.run()
      return { left: bench.rows(SHEETS.applications).map((get) => get('impegno')), saved: bench.saved() }
    }

    it('si guarda la chiusura dell’impegno, non la data della riga', () => {
      const { left } = kept(
        [
          closedCommitment('2026-05-15', { id: 'IMP-1' }),
          closedCommitment('2026-07-15', { id: 'IMP-2' }),
          { id: 'IMP-3', stato: 'in corso' },
        ],
        'IMP-1',
        'IMP-2',
        'IMP-3',
      )
      expect(left).toEqual(['IMP-2', 'IMP-3'])
    })

    it('di un impegno che non c’è, o chiuso senza una data buona, restano e si dice', () => {
      const { left, saved } = kept(
        [closedCommitment('2026-05-15', { id: 'IMP-1', 'chiuso il': '' }), { id: 'IMP-2', stato: 'respinto' }],
        'IMP-9',
        'IMP-1',
        'IMP-2',
      )
      expect(left).toEqual(['IMP-9', 'IMP-1', 'IMP-2'])
      expect(saved?.kept).toEqual([
        '«Candidature», riga 2: l’impegno non è in «Impegni». La pulizia non la tocca.',
        '«Candidature», righe 3 e 4: l’impegno è chiuso o respinto, e la data in «chiuso il» manca o non torna. La pulizia non le tocca.',
      ])
    })

    it('un respinto con la data scritta a mano conta da quella', () => {
      const { left } = kept([{ id: 'IMP-1', stato: 'respinto', 'chiuso il': '10/01/2026' }], 'IMP-1')
      expect(left).toEqual([])
    })

    it('con lo stesso id due volte si toglie solo se sono chiusi tutti e due, dalla chiusura più recente', () => {
      const old = closedCommitment('2020-05-15')
      expect(kept([old, { id: 'IMP-1', stato: 'in corso' }], 'IMP-1').left).toEqual(['IMP-1'])
      expect(kept([old, closedCommitment('2027-01-10')], 'IMP-1').left).toEqual(['IMP-1'])
      expect(kept([old, closedCommitment('2021-01-10')], 'IMP-1').left).toEqual([])
      expect(kept([old, closedCommitment('2021-01-10', { 'chiuso il': '' })], 'IMP-1').left).toEqual(['IMP-1'])
      // L'ordine delle due righe non conta.
      expect(kept([{ id: 'IMP-1', stato: 'in corso' }, old], 'IMP-1').left).toEqual(['IMP-1'])
      expect(kept([closedCommitment('2027-01-10'), old], 'IMP-1').left).toEqual(['IMP-1'])
      expect(kept([closedCommitment('2021-01-10', { 'chiuso il': '' }), old], 'IMP-1').left).toEqual(['IMP-1'])
    })

    it('la riga dell’impegno, a 10 anni, non si toglie se una delle tre schede collegate non si è potuta pulire', () => {
      const bench = setup({
        content: {
          ...commitments(closedCommitment('2016-05-15')),
          ...applications('IMP-1'),
          [SHEETS.deliveries.name]: [['impegno sbagliato', 'numero socio', 'quando', 'confermata il']],
        },
      })
      bench.run()
      expect(bench.rows(SHEETS.applications)).toEqual([])
      expect(bench.rows(SHEETS.commitments)).toHaveLength(1)
      expect(bench.saved()?.failed).toEqual(['«Consegne»: manca la colonna «impegno».'])
      // La notte dopo, con la scheda a posto, si toglie.
      bench.books.content.sheets[SHEETS.deliveries.name] = sheetOf(SHEETS.deliveries)
      bench.run(shift(TODAY, 1))
      expect(bench.rows(SHEETS.commitments)).toEqual([])
    })

    it('senza la scheda «Impegni» le righe collegate restano, e si dice', () => {
      const bench = setup({ content: applications('IMP-1'), missing: [SHEETS.commitments] })
      bench.run()
      expect(bench.rows(SHEETS.applications)).toHaveLength(1)
      expect(bench.saved()).toMatchObject({ kept: [], failed: ['«Impegni»: la scheda non c’è.'] })
    })

    it.each([SHEETS.applications, SHEETS.deliveries, SHEETS.progressNotes])(
      'senza la scheda «$name» la riga dell’impegno, a 10 anni, resta: le sue righe starebbero altrove',
      (spec) => {
        const bench = setup({ content: commitments(closedCommitment('2016-05-15')), missing: [spec] })
        bench.run()
        expect(bench.rows(SHEETS.commitments)).toHaveLength(1)
        expect(bench.saved()).toMatchObject({
          counts: [],
          kept: ['«Impegni», riga 2: le schede collegate non si sono potute guardare tutte. La pulizia non la tocca.'],
          failed: [`«${spec.name}»: la scheda non c’è.`],
        })
      },
    )
  })
})

describe('«Richieste GdL» e il conto in «Uso»', () => {
  const content = (...months: string[]) => ({
    [SHEETS.joinRequests.name]: sheetOf(
      SHEETS.joinRequests,
      { GdL: 'GDL-orti', 'numero socio': 3, quando: at('2026-05-10') },
      { GdL: 'GDL-semi', 'numero socio': 4, quando: at('2026-04-10') },
      { GdL: 'GDL-semi', 'numero socio': 4, quando: at('2026-07-10') },
    ),
    [SHEETS.usage.name]: sheetOf(SHEETS.usage, ...months.map(usageRow)),
  })

  it('si toglie dopo 12 mesi; il conto del suo mese in «Uso» resta', () => {
    const bench = setup({ content: content('2026-04', '2026-05', '2026-07') })
    bench.run()
    expect(bench.rows(SHEETS.joinRequests).map((get) => romeDate(get('quando') as Date))).toEqual(['2026-07-10'])
    expect(bench.rows(SHEETS.usage).map((get) => get('mese'))).toEqual(['2026-04', '2026-05', '2026-07'])
  })

  it('se il conto del mese non è in «Uso», la riga resta e si dice', () => {
    const bench = setup({ content: content('2026-05') })
    bench.run()
    expect(bench.rows(SHEETS.joinRequests)).toHaveLength(2)
    expect(bench.saved()?.kept).toEqual([
      // La riga 2 se n'è andata: quella di aprile, che era la 3, adesso è la 2.
      '«Richieste GdL», riga 2: il conto del mese non è in «Uso». La pulizia non la tocca.',
    ])
  })

  it('in «Uso» vale solo la riga delle richieste: quella di un’altra area dello stesso mese no', () => {
    const sheets = content('2026-04')
    sheets[SHEETS.usage.name]?.push(rowOf(SHEETS.usage, { mese: '2026-05', area: 'soci', 'persone distinte': 9 }))
    const bench = setup({ content: sheets })
    bench.run()
    expect(bench.saved()?.kept).toEqual([
      '«Richieste GdL», riga 2: il conto del mese non è in «Uso». La pulizia non la tocca.',
    ])
  })
})

describe('le risposte dei Moduli', () => {
  const old = { id: 'R-vecchia', submittedAt: at('2025-05-15') }
  const fresh = { id: 'R-nuova', submittedAt: at('2025-07-15') }
  const updates = (...rows: Cells[]) => ({ [SHEETS.updates.name]: sheetOf(SHEETS.updates, ...rows) })
  const row = (response: { id: string; submittedAt: Date }): Cells => ({
    'id risposta': response.id,
    ora: response.submittedAt,
    'chi sei': 'Ada',
  })

  it('di 25 mesi fa: sparisce dal Modulo e dal Foglio, prima dal Modulo; di 23 mesi fa resta', () => {
    const archive = memoryArchive([old, fresh])
    const bench = setup({ content: updates(row(old), row(fresh)), forms: { updates: archive } })
    const deleted: number[] = []
    archive.onRemove = () => deleted.push(bench.rows(SHEETS.updates).length)
    bench.run()
    expect(archive.responses().map((response) => response.id)).toEqual(['R-nuova'])
    expect(bench.rows(SHEETS.updates).map((get) => get('id risposta'))).toEqual(['R-nuova'])
    expect(deleted, 'la riga c’era ancora quando la risposta è uscita dal Modulo').toEqual([2])
    expect(bench.count(`Modulo «${UPDATE_FORM.title}»`)?.responses).toBe(1)
    expect(bench.count('«Aggiornamenti»')?.removed).toBe(1)
  })

  it('i confini dei 24 mesi, anche nel Modulo', () => {
    const archive = memoryArchive([
      { id: 'R-prima', submittedAt: at('2025-06-14') },
      { id: 'R-giusta', submittedAt: at('2025-06-15') },
    ])
    setup({ forms: { meetings: archive } }).run()
    expect(archive.responses().map((response) => response.id)).toEqual(['R-giusta'])
  })

  it('«Proponi un impegno»: la risposta e la riga di «Proposte di impegno»', () => {
    const archive = memoryArchive([old, fresh])
    const bench = setup({
      content: {
        [SHEETS.commitmentResponses.name]: sheetOf(
          SHEETS.commitmentResponses,
          { 'id risposta': old.id, ora: old.submittedAt, 'proposto da (nome)': 'Ada' },
          { 'id risposta': fresh.id, ora: fresh.submittedAt },
        ),
      },
      forms: { commitments: archive },
    })
    bench.run()
    expect(archive.responses().map((response) => response.id)).toEqual(['R-nuova'])
    expect(bench.rows(SHEETS.commitmentResponses).map((get) => get('id risposta'))).toEqual(['R-nuova'])
    expect(bench.count(`Modulo «${COMMITMENT_FORM.title}»`)?.responses).toBe(1)
  })

  it('«Prossimo incontro»: la risposta sì, la riga di «Incontri» resta', () => {
    const archive = memoryArchive([old])
    const bench = setup({
      content: {
        [SHEETS.meetings.name]: sheetOf(SHEETS.meetings, {
          GdL: 'GDL-orti',
          'data e ora': at('2025-05-20'),
          'ora della risposta': old.submittedAt,
          'id risposta': old.id,
        }),
      },
      forms: { meetings: archive },
    })
    bench.run()
    expect(archive.responses()).toEqual([])
    expect(bench.rows(SHEETS.meetings)).toHaveLength(1)
    expect(bench.count(`Modulo «${MEETING_FORM.title}»`)?.responses).toBe(1)
  })

  it('se il Modulo non risponde la riga resta, si dice, e la notte dopo ci riprova', () => {
    const archive = memoryArchive([old])
    archive.down = true
    const bench = setup({ content: updates(row(old)), forms: { updates: archive } })
    bench.run()
    expect(bench.rows(SHEETS.updates)).toHaveLength(1)
    expect(bench.saved()?.failed).toEqual([`Modulo «${UPDATE_FORM.title}»: il Modulo non risponde.`])
    archive.down = false
    bench.run(shift(TODAY, 1))
    expect(bench.rows(SHEETS.updates)).toEqual([])
    expect(bench.saved()).toMatchObject({ ranOn: shift(TODAY, 1), failed: [] })
  })

  it('se il Modulo si ferma a metà, si conta ciò che è uscito, e la riga di chi è rimasto resta', () => {
    const older = { id: 'R-altra', submittedAt: at('2025-04-15') }
    const archive = memoryArchive([older, old])
    archive.onRemove = (id) => {
      if (id === old.id) throw new Error('Servizio sovraccarico')
    }
    const bench = setup({ content: updates(row(older), row(old)), forms: { updates: archive } })
    bench.run()
    expect(bench.count(`Modulo «${UPDATE_FORM.title}»`)?.responses).toBe(1)
    expect(bench.rows(SHEETS.updates), 'senza sapere cosa è rimasto nel Modulo, nessuna riga si tocca').toHaveLength(2)
    archive.onRemove = () => undefined
    bench.run(shift(TODAY, 1))
    expect(bench.rows(SHEETS.updates)).toEqual([])
    expect(bench.count(`Modulo «${UPDATE_FORM.title}»`)?.responses).toBe(2)
  })

  it('se il Modulo non è collegato, le righe scadute restano e si dice; senza righe scadute non c’è niente da dire', () => {
    const bench = setup({ content: updates(row(old)), forms: { updates: null } })
    bench.run()
    expect(bench.rows(SHEETS.updates)).toHaveLength(1)
    expect(bench.saved()?.failed).toEqual([
      `«Aggiornamenti»: il Modulo «${UPDATE_FORM.title}» non è collegato, e le righe scadute restano.`,
    ])
    const quiet = setup({ content: updates(row(fresh)), forms: { updates: null, meetings: null, commitments: null } })
    quiet.run()
    expect(quiet.saved()?.failed).toEqual([])
  })

  it('una riga scaduta la cui risposta è ancora nel Modulo resta, e si dice', () => {
    // L'ora della riga è stata cambiata a mano: nel Modulo la risposta è più recente.
    const archive = memoryArchive([{ id: 'R-1', submittedAt: at('2027-01-15') }])
    const bench = setup({
      content: updates({ 'id risposta': 'R-1', ora: at('2020-01-15') }),
      forms: { updates: archive },
    })
    bench.run()
    expect(bench.rows(SHEETS.updates)).toHaveLength(1)
    expect(bench.saved()?.kept).toEqual([
      '«Aggiornamenti», riga 2: la risposta è ancora nel Modulo. La pulizia non la tocca.',
    ])
  })

  it('una riga senza id, scritta a mano, si toglie come le altre; senza un’ora buona resta e si dice', () => {
    const bench = setup({ content: updates({ ora: at('2025-05-15') }, { 'id risposta': 'R-1', ora: 'ieri' }) })
    bench.run()
    expect(bench.rows(SHEETS.updates).map((get) => get('ora'))).toEqual(['ieri'])
    expect(bench.saved()?.kept).toEqual([
      '«Aggiornamenti», riga 2: la data in «ora» manca o non torna. La pulizia non la tocca.',
    ])
  })
})

describe('spenta, la pulizia conta e non tocca niente', () => {
  const soci = () => ({
    [SOCI_SHEETS.members.name]: sheetOf(SOCI_SHEETS.members, {
      numero: 5,
      mail: 'anna@example.org',
      telefono: '333',
      'receduto il': '2025-01-10',
    }),
    [SOCI_SHEETS.dispatch.name]: sheetOf(
      SOCI_SHEETS.dispatch,
      { 'numero socio': 3, 'mandato il': at('2025-01-10') },
      { 'numero socio': 4, 'mandato il': at('2027-01-10') },
    ),
  })
  const content = () => ({
    [SHEETS.updates.name]: sheetOf(SHEETS.updates, { 'id risposta': 'R-1', ora: at('2025-01-10') }),
  })
  const archive = () => memoryArchive([{ id: 'R-1', submittedAt: at('2025-01-10') }])
  const counts = [
    { name: '«Soci»', removed: 0, cleared: 1, responses: 0 },
    { name: '«Invii»', removed: 1, cleared: 0, responses: 0 },
    { name: `Modulo «${UPDATE_FORM.title}»`, removed: 0, cleared: 0, responses: 1 },
    { name: '«Aggiornamenti»', removed: 1, cleared: 0, responses: 0 },
  ]

  it('Fogli e Moduli restano uguali; il conto è quello di ciò che toglierebbe', () => {
    const form = archive()
    const bench = setup({ soci: soci(), content: content(), forms: { updates: form }, enabled: false })
    const before = JSON.stringify([bench.books.soci.sheets, bench.books.content.sheets])
    expect(bench.run().ran).toBe(true)
    expect(JSON.stringify([bench.books.soci.sheets, bench.books.content.sheets])).toBe(before)
    expect(form.responses()).toHaveLength(1)
    expect(bench.saved()).toEqual({ month: '2027-06', ranOn: TODAY, applied: false, counts, kept: [], failed: [] })
  })

  it('accesa, toglie esattamente ciò che aveva contato', () => {
    const bench = setup({ soci: soci(), content: content(), forms: { updates: archive() }, enabled: false })
    bench.run()
    const counted = bench.saved()?.counts
    bench.run(shift(TODAY, 1), true)
    expect(bench.saved()?.counts).toEqual(counted)
    expect(bench.saved()).toMatchObject({ applied: true, ranOn: shift(TODAY, 1) })
    expect(bench.rows(SOCI_SHEETS.dispatch).map((get) => get('numero socio'))).toEqual([4])
    expect(bench.rows(SHEETS.updates)).toEqual([])
  })
})

describe('quando gira', () => {
  const soci = () => ({
    [SOCI_SHEETS.dispatch.name]: sheetOf(
      SOCI_SHEETS.dispatch,
      { 'numero socio': 3, 'mandato il': at('2025-05-10') },
      { 'numero socio': 4, 'mandato il': at('2025-06-20') },
      { 'numero socio': 5, 'mandato il': at('2027-01-10') },
    ),
  })

  it('una volta al mese; la prima notte dopo il caricamento non aspetta il primo del mese', () => {
    const bench = setup({ soci: soci() })
    expect(bench.run('2027-06-15').ran).toBe(true)
    expect(bench.run('2027-06-16')).toEqual({ ran: false, lines: [] })
    expect(bench.run('2027-06-30').ran).toBe(false)
    expect(bench.rows(SOCI_SHEETS.dispatch)).toHaveLength(2)
    expect(bench.run('2027-07-01').ran).toBe(true)
    expect(bench.rows(SOCI_SHEETS.dispatch)).toHaveLength(1)
    expect(bench.count('«Invii»')?.removed, 'il conto è quello del mese, non la somma').toBe(1)
  })

  it('accesa a metà mese, toglie dalla notte dopo senza aspettare il mese nuovo', () => {
    const bench = setup({ soci: soci() })
    bench.run('2027-06-15', false)
    expect(bench.run('2027-06-16', false).ran).toBe(false)
    expect(bench.run('2027-06-17', true).ran).toBe(true)
    expect(bench.rows(SOCI_SHEETS.dispatch)).toHaveLength(2)
    expect(bench.run('2027-06-18', true).ran).toBe(false)
  })

  it('spenta dopo aver tolto, nello stesso mese non gira più; il mese dopo conta e basta', () => {
    const bench = setup({ soci: soci() })
    bench.run('2027-06-15', true)
    expect(bench.run('2027-06-16', false).ran).toBe(false)
    expect(bench.saved()?.applied).toBe(true)
    expect(bench.run('2027-07-01', false).ran).toBe(true)
    expect(bench.saved()).toMatchObject({ applied: false, month: '2027-07' })
    expect(bench.rows(SOCI_SHEETS.dispatch)).toHaveLength(2)
  })

  it('se qualcosa non è riuscito o è in dubbio, riprova ogni notte e somma ciò che toglie nel mese', () => {
    const bench = setup({ soci: soci() })
    const form = memoryArchive([{ id: 'R-1', submittedAt: at('2025-01-10') }])
    form.down = true
    bench.archives.updates = form
    bench.run('2027-06-15')
    expect(bench.count('«Invii»')?.removed).toBe(1)
    expect(bench.run('2027-06-21').ran, 'nello stesso mese, perché il Modulo non rispondeva').toBe(true)
    expect(bench.count('«Invii»')?.removed, 'intanto un altro invio è scaduto: si somma').toBe(2)
    form.down = false
    bench.run('2027-06-22')
    expect(bench.saved()?.failed).toEqual([])
    expect(bench.count(`Modulo «${UPDATE_FORM.title}»`)?.responses).toBe(1)
    expect(bench.run('2027-06-23').ran).toBe(false)
  })

  it('una riga in dubbio si riguarda ogni notte: quando è a posto, sparisce dagli avvisi', () => {
    const bench = setup({
      soci: { [SOCI_SHEETS.dispatch.name]: sheetOf(SOCI_SHEETS.dispatch, { 'mandato il': 'boh' }) },
    })
    bench.run('2027-06-15')
    expect(bench.saved()?.kept).toHaveLength(1)
    bench.books.soci.setCell(SOCI_SHEETS.dispatch.name, 1, 4, at('2027-01-10'))
    expect(bench.run('2027-06-16').ran).toBe(true)
    expect(bench.saved()?.kept).toEqual([])
    expect(bench.run('2027-06-17').ran).toBe(false)
  })

  it('spenta, i giri in più non sommano: il conto è sempre quello di ciò che toglierebbe', () => {
    const bench = setup({ soci: soci(), enabled: false })
    bench.books.soci.appendRow(SOCI_SHEETS.dispatch.name, rowOf(SOCI_SHEETS.dispatch, { 'mandato il': 'boh' }))
    bench.run('2027-06-15')
    bench.run('2027-06-16')
    expect(bench.count('«Invii»')?.removed).toBe(1)
  })

  it('uno stato rovinato vale come nessuno', () => {
    const bench = setup({ soci: soci() })
    bench.state.set(CLEANUP_STATE_KEY, '{"month":12')
    expect(readCleanupState(bench.state)).toBeNull()
    expect(bench.run().ran).toBe(true)
    bench.state.set(CLEANUP_STATE_KEY, JSON.stringify({ month: '2027-06', ranOn: TODAY, applied: true }))
    expect(readCleanupState(bench.state)).toBeNull()
  })

  it('con una data che non è una data non fa niente', () => {
    const bench = setup({ soci: soci() })
    expect(bench.run('boh')).toEqual({ ran: false, lines: [] })
    expect(bench.rows(SOCI_SHEETS.dispatch)).toHaveLength(3)
  })
})

describe('ogni scheda a sé', () => {
  it('con le schede vuote non c’è niente da togliere né da dire', () => {
    const bench = setup()
    expect(bench.run().ran).toBe(true)
    expect(bench.saved()).toMatchObject({ counts: [], kept: [], failed: [] })
  })

  it('una scheda che non c’è, o rinominata, si dice: se no i suoi dati resterebbero per sempre', () => {
    const old = { [SOCI_SHEETS.dispatch.name]: sheetOf(SOCI_SHEETS.dispatch, { 'mandato il': at('2025-01-10') }) }
    const bench = setup({ soci: old, missing: [SOCI_SHEETS.privacyLog, SHEETS.usage] })
    bench.run()
    expect(bench.saved()?.failed).toEqual([
      '«Registro privacy»: la scheda non c’è.',
      '«Richieste GdL»: «Uso»: la scheda non c’è.',
    ])
    expect(bench.count('«Invii»')?.removed, 'le altre vanno avanti').toBe(1)
  })

  it('una colonna rinominata ferma solo la sua scheda, e si dice', () => {
    const bench = setup({
      soci: {
        [SOCI_SHEETS.dispatch.name]: [
          ['numero socio', 'spedito il'],
          [3, at('2025-01-10')],
        ],
        [SOCI_SHEETS.privacyLog.name]: [['data', 'tipo', 'socio o fatto', 'cosa si è fatto', 'finito il']],
        [SOCI_SHEETS.accessLog.name]: sheetOf(SOCI_SHEETS.accessLog, { quando: at('2025-01-10') }),
      },
    })
    bench.run()
    expect(bench.saved()?.failed).toEqual([
      '«Invii»: manca la colonna «mandato il».',
      '«Registro privacy»: manca la colonna «chiuso il».',
    ])
    expect(bench.rows(SOCI_SHEETS.accessLog)).toEqual([])
    expect(bench.count('«Registro di Accessi»')?.removed).toBe(1)
  })

  it('se la scheda cambia fra la lettura e la cancellazione, non toglie niente e riprova', () => {
    const bench = setup({
      soci: {
        [SOCI_SHEETS.dispatch.name]: sheetOf(
          SOCI_SHEETS.dispatch,
          { 'numero socio': 3, 'mandato il': at('2025-01-10') },
          { 'numero socio': 4, 'mandato il': at('2027-01-10') },
        ),
      },
    })
    // Fra la prima lettura e la seconda qualcuno ordina la scheda per numero, al contrario.
    const { soci } = bench.books
    const values = soci.values.bind(soci)
    let reads = 0
    soci.values = (name) => {
      if (name === SOCI_SHEETS.dispatch.name && ++reads === 2) {
        const sheet = soci.sheets[name] as unknown[][]
        sheet.splice(1, 2, sheet[2] as unknown[], sheet[1] as unknown[])
      }
      return values(name)
    }
    bench.run()
    expect(bench.rows(SOCI_SHEETS.dispatch)).toHaveLength(2)
    expect(bench.saved()?.failed).toEqual(['«Invii» è cambiata mentre la pulizia lavorava: non ha tolto niente.'])
    soci.values = values
    bench.run(shift(TODAY, 1))
    expect(bench.rows(SOCI_SHEETS.dispatch).map((get) => get('numero socio'))).toEqual([4])
  })

  it('un errore di Google su una scheda non ferma le altre', () => {
    const bench = setup({
      soci: {
        [SOCI_SHEETS.dispatch.name]: sheetOf(SOCI_SHEETS.dispatch, { 'mandato il': at('2025-01-10') }),
        [SOCI_SHEETS.accessLog.name]: sheetOf(SOCI_SHEETS.accessLog, { quando: at('2025-01-10') }),
      },
    })
    const { soci } = bench.books
    const deleteRows = soci.deleteRows.bind(soci)
    soci.deleteRows = (name, start, count) => {
      if (name === SOCI_SHEETS.dispatch.name) throw new Error('Servizio non disponibile: Fogli')
      deleteRows(name, start, count)
    }
    bench.run()
    expect(bench.saved()?.failed).toEqual(['«Invii»: Servizio non disponibile: Fogli'])
    expect(bench.count('«Invii»')).toBeUndefined()
    expect(bench.count('«Registro di Accessi»')?.removed).toBe(1)
  })

  it('se Google si ferma a metà, conta ciò che ha già tolto, e il «Registro di Accessi» scende di quelle', () => {
    const log = (days: CalendarDate[]) => sheetOf(SOCI_SHEETS.accessLog, ...days.map((day) => ({ quando: at(day) })))
    const bench = setup({
      // Due blocchi: le righe 2 e 3 in alto, la 5 in basso, e in mezzo una che resta.
      soci: { [SOCI_SHEETS.accessLog.name]: log(['2025-01-10', '2025-02-10', '2027-01-10', '2025-03-10']) },
    })
    const { soci } = bench.books
    rememberAccess(soci, bench.state, { rows: 5, columns: 6 })
    const deleteRows = soci.deleteRows.bind(soci)
    let calls = 0
    soci.deleteRows = (name, start, count) => {
      if (++calls === 2) throw new Error('Google 500')
      deleteRows(name, start, count)
    }
    bench.run()
    expect(bench.rows(SOCI_SHEETS.accessLog)).toHaveLength(3)
    expect(bench.count('«Registro di Accessi»')?.removed).toBe(1)
    expect(JSON.parse(bench.state.get(ACCESS_COPY_KEY) ?? '{}')).toMatchObject({ logged: 3 })
    expect(bench.saved()?.failed).toEqual(['«Registro di Accessi»: Google 500'])
    // La notte dopo finisce, e il conto è la somma.
    soci.deleteRows = deleteRows
    bench.run(shift(TODAY, 1))
    expect(bench.rows(SOCI_SHEETS.accessLog)).toHaveLength(1)
    expect(bench.count('«Registro di Accessi»')?.removed).toBe(3)
    expect(JSON.parse(bench.state.get(ACCESS_COPY_KEY) ?? '{}')).toMatchObject({ logged: 1 })
  })

  it('se Google si ferma mentre svuota, conta le righe già svuotate', () => {
    const left = (numero: number) => ({ numero, mail: `${numero}@example.org`, 'receduto il': '2025-01-10' })
    const bench = setup({ soci: { [SOCI_SHEETS.members.name]: sheetOf(SOCI_SHEETS.members, left(1), left(2)) } })
    const { soci } = bench.books
    const setCell = soci.setCell.bind(soci)
    soci.setCell = (name, row, column, value) => {
      if (row === 2) throw new Error('Google 500')
      setCell(name, row, column, value)
    }
    bench.run()
    expect(bench.count('«Soci»')?.cleared).toBe(1)
    expect(bench.saved()?.failed).toEqual(['«Soci»: Google 500'])
    soci.setCell = setCell
    bench.run(shift(TODAY, 1))
    expect(bench.count('«Soci»')?.cleared).toBe(2)
  })
})

describe('removeRows', () => {
  const sheet = () =>
    memoryWorkbook({
      Prova: [
        ['a', 'b'],
        [1, 'uno'],
        [2, 'due'],
        [3, 'tre'],
        [4, 'quattro'],
      ],
    })
  const readRows = (book: ReturnType<typeof sheet>, ...indexes: number[]) =>
    indexes.map((index) => ({ index, cells: [...((book.sheets['Prova'] as unknown[][])[index] as unknown[])] }))

  it('toglie a blocchi dal basso, così gli indici delle righe sopra non cambiano', () => {
    const book = sheet()
    const calls: [number, number][] = []
    const deleteRows = book.deleteRows.bind(book)
    book.deleteRows = (name, start, count) => {
      calls.push([start, count])
      deleteRows(name, start, count)
    }
    removeRows(book, 'Prova', readRows(book, 4, 1, 2))
    expect(calls).toEqual([
      [4, 1],
      [1, 2],
    ])
    expect(book.sheets['Prova']).toEqual([
      ['a', 'b'],
      [3, 'tre'],
    ])
  })

  it('una riga cambiata, o che non c’è più, ferma tutto prima di togliere', () => {
    const book = sheet()
    const rows = readRows(book, 1, 4)
    book.setCell('Prova', 4, 1, 'altro')
    expect(() => removeRows(book, 'Prova', rows)).toThrow('«Prova» è cambiata')
    expect(book.sheets['Prova']).toHaveLength(5)
    const shorter = sheet()
    const gone = readRows(shorter, 4)
    shorter.sheets['Prova']?.pop()
    expect(() => removeRows(shorter, 'Prova', gone)).toThrow('«Prova» è cambiata')
  })

  it('due date uguali sono la stessa cella, e una colonna vuota aggiunta in fondo non conta', () => {
    const book = memoryWorkbook({ Prova: [['a'], [new Date('2025-01-10T10:00:00Z')]] })
    const rows = [{ index: 1, cells: [new Date('2025-01-10T10:00:00Z')] }]
    book.sheets['Prova']?.[1]?.push('')
    removeRows(book, 'Prova', rows)
    expect(book.sheets['Prova']).toEqual([['a']])
  })

  it('una cella in più, scritta dopo la lettura, è un cambio', () => {
    const book = memoryWorkbook({ Prova: [['a'], [1, 'scritta dopo']] })
    expect(() => removeRows(book, 'Prova', [{ index: 1, cells: [1] }])).toThrow('«Prova» è cambiata')
  })

  it('non tocca mai l’intestazione', () => {
    const book = sheet()
    expect(() => removeRows(book, 'Prova', readRows(book, 0))).toThrow()
    expect(book.sheets['Prova']).toHaveLength(5)
  })
})

describe('il «Registro di Accessi» si accorcia, e il «valore prima» si ritrova ancora', () => {
  it('il conto ricordato scende con le righe tolte', () => {
    const bench = setup({
      soci: {
        [SOCI_SHEETS.access.name]: sheetOf(SOCI_SHEETS.access, {
          persona: 'Carla',
          mail: 'carla@example.org',
          ruolo: 'segretario',
        }),
        [SOCI_SHEETS.accessLog.name]: sheetOf(
          SOCI_SHEETS.accessLog,
          { quando: at('2025-01-10'), 'quali celle': 'B2' },
          { quando: at('2025-02-10'), 'quali celle': 'B2' },
          { quando: at('2027-01-10'), 'quali celle': 'B2' },
        ),
      },
    })
    const { soci } = bench.books
    const grid = { rows: 20, columns: 6 }
    rememberAccess(soci, bench.state, grid)
    expect(JSON.parse(bench.state.get(ACCESS_COPY_KEY) ?? '{}')).toMatchObject({ logged: 3 })
    bench.run()
    expect(JSON.parse(bench.state.get(ACCESS_COPY_KEY) ?? '{}')).toMatchObject({ logged: 1 })
    // Un nome incollato: Google non dà il prima, e il registro lo ritrova da ciò che è ricordato.
    soci.setCell(SOCI_SHEETS.access.name, 1, 0, 'Rita')
    logAccessEdit(soci, bench.state, {
      sheet: SOCI_SHEETS.access.name,
      cells: 'A2',
      row: 1,
      column: 0,
      rows: 1,
      columns: 1,
      user: 'carla@example.org',
      when: at(TODAY),
      grid,
    })
    expect(bench.rows(SOCI_SHEETS.accessLog).map((get) => get('valore prima'))).toEqual(['', 'Carla'])
  })

  it('senza niente di ricordato, o spenta, non scrive niente', () => {
    const sheets = () => ({
      [SOCI_SHEETS.accessLog.name]: sheetOf(SOCI_SHEETS.accessLog, { quando: at('2025-01-10') }),
    })
    const bench = setup({ soci: sheets() })
    bench.run()
    expect(bench.state.get(ACCESS_COPY_KEY)).toBeNull()
    const off = setup({ soci: sheets(), enabled: false })
    rememberAccess(off.books.soci, off.state, { rows: 5, columns: 6 })
    off.run()
    expect(JSON.parse(off.state.get(ACCESS_COPY_KEY) ?? '{}')).toMatchObject({ logged: 1 })
  })
})

describe('cleanupView: ciò che scrive «Oggi»', () => {
  const state = (change: Partial<NonNullable<ReturnType<typeof readCleanupState>>> = {}) => ({
    month: '2026-12',
    ranOn: '2026-12-01',
    applied: true,
    counts: [],
    kept: [],
    failed: [],
    ...change,
  })
  const counts = [
    { name: '«Soci»', removed: 0, cleared: 2, responses: 0 },
    { name: '«Invii»', removed: 8, cleared: 0, responses: 0 },
    { name: '«Impegni»', removed: 1, cleared: 3, responses: 0 },
    { name: `Modulo «${UPDATE_FORM.title}»`, removed: 0, cleared: 0, responses: 4 },
  ]

  it('accesa, dice quante righe ha tolto, e da dove', () => {
    expect(cleanupView(state({ counts }), true)).toEqual({
      text: 'Ultimo giro, 01/12/2026: nel mese ha tolto 9 righe, svuotato i contatti in 5 righe e cancellato 4 risposte dai Moduli.',
      parts: [
        '«Soci»: mail e telefono in 2 righe',
        '«Invii»: 8 righe',
        '«Impegni»: 1 riga; nome, cognome e mail di chi propone in 3 righe',
        'Modulo «Aggiorna il cantiere»: 4 risposte',
      ],
      problems: [],
    })
  })

  it('il singolare, e le parti che non ci sono', () => {
    const one = [{ name: '«Invii»', removed: 1, cleared: 0, responses: 0 }]
    expect(cleanupView(state({ counts: one }), true).text).toBe('Ultimo giro, 01/12/2026: nel mese ha tolto 1 riga.')
    const cleared = [{ name: '«Soci»', removed: 0, cleared: 1, responses: 0 }]
    expect(cleanupView(state({ counts: cleared }), true)).toMatchObject({
      text: 'Ultimo giro, 01/12/2026: nel mese ha svuotato i contatti in 1 riga.',
      parts: ['«Soci»: mail e telefono in 1 riga'],
    })
    const response = [{ name: 'Modulo «Prossimo incontro»', removed: 0, cleared: 0, responses: 1 }]
    expect(cleanupView(state({ counts: response }), true)).toMatchObject({
      text: 'Ultimo giro, 01/12/2026: nel mese ha cancellato 1 risposta dai Moduli.',
      parts: ['Modulo «Prossimo incontro»: 1 risposta'],
    })
  })

  it('niente da togliere', () => {
    expect(cleanupView(state(), true).text).toBe('Ultimo giro, 01/12/2026: niente da togliere.')
  })

  it('spenta, dice quante ne toglierebbe', () => {
    expect(cleanupView(state({ applied: false, counts }), false).text).toBe(
      'È spenta: conta e non toglie niente. La accende chi cura la Bussola. Ultimo giro, 01/12/2026: toglierebbe 9 righe, svuoterebbe i contatti in 5 righe e cancellerebbe 4 risposte dai Moduli.',
    )
    expect(cleanupView(state({ applied: false }), false).text).toBe(
      'È spenta: conta e non toglie niente. La accende chi cura la Bussola. Ultimo giro, 01/12/2026: niente da togliere.',
    )
  })

  it('appena accesa, e appena spenta', () => {
    expect(cleanupView(state({ applied: false, counts }), true).text).toMatch(
      /^È accesa: toglie da stanotte\. Ultimo giro, 01\/12\/2026: toglierebbe 9 righe/,
    )
    expect(cleanupView(state({ counts }), false).text).toMatch(
      /^Adesso è spenta: conta e non toglie niente\. La accende chi cura la Bussola\. Ultimo giro, 01\/12\/2026: nel mese ha tolto 9 righe/,
    )
  })

  it('prima del primo giro', () => {
    expect(cleanupView(null, false)).toEqual({
      text: 'È spenta: conta e non toglie niente. La accende chi cura la Bussola. Il primo giro è stanotte.',
      parts: [],
      problems: [],
    })
    expect(cleanupView(null, true).text).toBe('È accesa. Il primo giro è stanotte.')
  })

  it('ciò che non è riuscito', () => {
    expect(cleanupView(state({ failed: ['«Invii»: manca la colonna «mandato il».'] }), true).problems).toEqual([
      '«Invii»: manca la colonna «mandato il».',
    ])
  })
})

describe('il registro del motore e lo stato', () => {
  it('le righe del registro dicono quanto, mai chi: né nomi, né mail, né numeri di socio', () => {
    const bench = setup({
      soci: {
        [SOCI_SHEETS.members.name]: sheetOf(SOCI_SHEETS.members, {
          numero: 4512,
          cognome: 'Esposito',
          nome: 'Anna',
          mail: 'anna@example.org',
          telefono: '3331234567',
          'receduto il': '2025-01-10',
        }),
        [SOCI_SHEETS.dispatch.name]: sheetOf(SOCI_SHEETS.dispatch, { 'numero socio': 4512, 'mandato il': 'boh' }),
      },
      content: {
        [SHEETS.commitments.name]: sheetOf(SHEETS.commitments, {
          id: 'IMP-1',
          stato: 'aperto',
          'proposto da (nome)': 'Anna',
          'proposto da (cognome)': 'Esposito',
          'proposto da (mail)': 'anna@example.org',
          'proposto il': at('2020-01-10'),
        }),
      },
    })
    const { lines } = bench.run()
    expect(lines[0]).toBe(
      'Pulizia dei dati scaduti. Ultimo giro, 15/06/2027: nel mese ha svuotato i contatti in 2 righe.',
    )
    const written = JSON.stringify([lines, bench.state.get(CLEANUP_STATE_KEY)])
    for (const secret of ['Esposito', 'Anna', 'anna@', '333', '4512']) expect(written).not.toContain(secret)
  })

  it('lo stato sta sempre in una proprietà di Google, anche con tante righe in dubbio e messaggi lunghi', () => {
    const doubtful = Array.from({ length: 400 }, () => ({ 'mandato il': 'boh', impronta: 'x', quando: 'boh' }))
    const bench = setup({
      soci: Object.fromEntries(
        [SOCI_SHEETS.dispatch, SOCI_SHEETS.links, SOCI_SHEETS.accessLog].map((spec) => [
          spec.name,
          sheetOf(spec, ...doubtful),
        ]),
      ),
    })
    bench.archives.updates = memoryArchive([])
    bench.archives.updates.down = 'x'.repeat(9000)
    bench.run()
    const saved = bench.state.get(CLEANUP_STATE_KEY) ?? ''
    expect(Buffer.byteLength(saved)).toBeLessThan(8000)
    expect(bench.saved()?.kept[0]).toBe(
      '«Invii», righe 2, 3, 4, 5, 6 e altre 395: la data in «mandato il» manca o non torna. La pulizia non le tocca.',
    )
  })

  it('con un dubbio in ogni scheda, le frasi sono al più 12', () => {
    const doubt = { numero: 1, mail: 'a@example.org', quando: 'boh', 'mandato il': 'boh', ora: 'boh', impegno: 'IMP-9' }
    const more = {
      'receduto il': 'boh',
      'chiuso il': 'boh',
      data: '1999-01-02',
      'ritirato il': 'boh',
      'proposto il': 'boh',
    }
    const names = { id: 'IMP-1', stato: 'chiuso', 'proposto da (nome)': 'Ada' }
    const sheets = (specs: Record<string, SheetSpec>) =>
      Object.fromEntries(
        Object.values(specs).map((spec) => [
          spec.name,
          sheetOf(spec, { ...doubt, ...more, ...names }, { ...doubt, ...names, impegno: 'IMP-1', 'scade il': 'boh' }),
        ]),
      )
    const bench = setup({ soci: sheets(SOCI_SHEETS), content: sheets(SHEETS) })
    const { lines } = bench.run()
    expect(bench.saved()?.kept).toHaveLength(12)
    expect(Buffer.byteLength(bench.state.get(CLEANUP_STATE_KEY) ?? '')).toBeLessThan(8000)
    expect(lines.filter((line) => line.includes('La pulizia non'))).toHaveLength(12)
  })
})
