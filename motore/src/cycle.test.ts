import {
  ENTRY_KEY,
  LINKS_KEY,
  MEMBERS_KEY,
  normalizeEmail,
  parseEntrySnapshot,
  parseLinksSnapshot,
  parseMembersSnapshot,
  parseReservedSnapshot,
  parseSiteSnapshot,
  RESERVED_KEY,
  romeDate,
  romeDateTime,
  SITE_KEY,
} from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { runCleanup } from './cleanup.ts'
import { ContentError, readTable, SHEETS, type Workbook } from './content.ts'
import { HEALTH, runCycle, writeHealth, type CycleDeps, type HealthRow } from './cycle.ts'
import { CYCLES_PIECE, OPEN_PREFIX, openTrace, UNFINISHED_KEY, type CycleTrace } from './cycle-trace.ts'
import {
  DEMO_CODES,
  DEMO_COMMITMENT_ANSWER,
  DEMO_COMMITMENT_FORM_URL,
  DEMO_EMAILS,
  DEMO_MEETING_PREFILL_URL,
  DEMO_PREFILL_URL,
  DEMO_REFERENTS,
  demoSheets,
} from './demo.ts'
import { DEMO_SOCI_COUNTS, demoSociSheets } from './demo-soci.ts'
import {
  MEETING_FORM,
  MEMBERS_URL,
  type CommitmentAnswer,
  type FormResponse,
  type MeetingAnswer,
  type UpdateAnswer,
} from './form.ts'
import { MANUAL_LIMITS } from './limits.ts'
import { MAIL_COUNT_KEY, countMail } from './mail-count.ts'
import { DOOR_SENDER, OFFICE_SETTINGS, SOCI_SHEETS } from './members.ts'
import { MEMBERS_PUBLICATION_KEY } from './members-snapshot.ts'
import { memoryCommitmentForm, memoryForm, memoryKv, memoryState, memoryWorkbook } from './memory.ts'

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const start = new Date('2026-10-31T17:00:00Z')

const response = (fields: Partial<UpdateAnswer> = {}, id = 'r1', at = '2026-10-31T17:42:00Z'): FormResponse => ({
  id,
  submittedAt: new Date(at),
  answer: {
    group: 'Orti e Suoli',
    project: 'Rete dei mercati contadini (CAN-0001)',
    code: DEMO_CODES['GDL-orti'],
    who: 'Giulia Verdi',
    stage: 'In revisione',
    news: 'Fissate le date.',
    nextStep: 'mandare gli inviti',
    dueOn: '2026-11-20',
    help: '',
    ...fields,
  },
})

const meetingResponse = (fields: Partial<MeetingAnswer> = {}, id = 'm1'): FormResponse<MeetingAnswer> => ({
  id,
  submittedAt: new Date('2026-10-31T17:45:00Z'),
  answer: {
    group: 'Semi e Biodiversità',
    code: DEMO_CODES['GDL-semi'],
    day: '2026-11-03',
    time: '18:00',
    meet: 'https://meet.google.com/semi-dal-modulo',
    visible: 'Sì',
    ...fields,
  },
})

function setup(
  initial: FormResponse[] = [],
  sheets = demoSheets(start),
  soci: Record<string, unknown[][]> | null = null,
  extra: Partial<CycleDeps> = {},
) {
  const responses = [...initial]
  const meetingResponses: FormResponse<MeetingAnswer>[] = []
  const commitmentResponses: FormResponse<CommitmentAnswer>[] = []
  const commitmentForm = memoryCommitmentForm(commitmentResponses, DEMO_COMMITMENT_FORM_URL)
  const workbook = memoryWorkbook(sheets)
  /** Le schede dove la prossima riga aggiunta fallisce, come quando il servizio dei Fogli non risponde. */
  const failNext = new Set<string>()
  const google: Workbook = {
    values: (sheet) => workbook.values(sheet),
    setCell: (sheet, row, column, value) => workbook.setCell(sheet, row, column, value),
    appendRow(sheet, values) {
      if (failNext.delete(sheet)) throw new Error('Service Spreadsheets failed while accessing document')
      workbook.appendRow(sheet, values)
    },
  }
  const kv = memoryKv()
  const state = memoryState()
  const keys = ['00112233445566778899aabbccddeeff', 'ffeeddccbbaa99887766554433221100']
  const deps = (now: Date): CycleDeps => ({
    workbook: google,
    soci: soci ? memoryWorkbook(soci) : null,
    form: memoryForm(responses, DEMO_PREFILL_URL),
    meetingForm: memoryForm(meetingResponses, DEMO_MEETING_PREFILL_URL, MEETING_FORM),
    commitmentForm,
    kv,
    state,
    scope: 'ns456',
    sha256Hex,
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    randomKey: () => keys.shift() ?? 'chiave-finita',
    now,
    ...extra,
  })
  const run = (now = new Date('2026-10-31T17:50:00Z')) => runCycle(deps(now))
  const snapshot = () => parseReservedSnapshot(JSON.parse(kv.values.get(RESERVED_KEY) ?? 'null'))
  const site = () => parseSiteSnapshot(JSON.parse(kv.values.get(SITE_KEY) ?? 'null'))
  const table = (spec: (typeof SHEETS)[keyof typeof SHEETS]) => readTable(workbook, spec)
  const health = (piece: string) => {
    const row = table(SHEETS.health).rows.find((candidate) => candidate.get('pezzo') === piece)
    return { stato: row?.get('stato'), nota: row?.get('nota'), aggiornamento: row?.get('ultimo aggiornamento') }
  }
  return {
    workbook,
    kv,
    state,
    responses,
    meetingResponses,
    commitmentResponses,
    commitmentForm,
    failNext,
    run,
    snapshot,
    site,
    table,
    health,
  }
}

describe('un giro del motore', () => {
  it('una risposta valida aggiorna il cantiere nel Foglio e nell’istantanea, con «aggiornato il» di oggi', () => {
    const { run, snapshot, table } = setup([response()])
    run()
    const row = table(SHEETS.projects).rows.find((candidate) => candidate.get('id') === 'CAN-0001')
    expect(row?.get('stato')).toBe('in revisione')
    expect(row?.get('aggiornato il')).toEqual(new Date('2026-10-31T17:42:00Z'))
    const project = snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0001')
    expect(project).toMatchObject({ stage: 'review', updatedOn: '2026-10-31', nextStep: 'mandare gli inviti' })
  })

  it('la risposta resta in «Aggiornamenti», con l’esito del controllo', () => {
    const { run, table } = setup([response()])
    run()
    const [row] = table(SHEETS.updates).rows
    expect(row?.get('id risposta')).toBe('r1')
    expect(row?.get('chi sei')).toBe('Giulia Verdi')
    expect(row?.get('esito del controllo')).toBe('applicata a CAN-0001')
  })

  it('una risposta già letta non si applica due volte', () => {
    const { run, table } = setup([response()])
    run()
    run(new Date('2026-10-31T18:00:00Z'))
    expect(table(SHEETS.updates).rows).toHaveLength(1)
  })

  it('con il codice del gruppo sbagliato il cantiere non cambia, e la risposta va in «Da controllare»', () => {
    const { run, snapshot, table, health } = setup([response({ code: 'vecchio' })])
    run()
    const row = table(SHEETS.projects).rows.find((candidate) => candidate.get('id') === 'CAN-0001')
    expect(row?.get('stato')).toBe('in corso')
    expect(snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0001')?.stage).toBe('ongoing')
    expect(table(SHEETS.updates).rows[0]?.get('esito del controllo')).toBe(
      'da controllare: codice del gruppo sbagliato',
    )
    expect(health(HEALTH.form)).toMatchObject({ stato: 'da guardare', nota: '1 risposta letta, 1 da controllare.' })
  })

  it('senza cantiere scelto nasce un cantiere nuovo nel gruppo giusto, e si vede nell’istantanea', () => {
    const { run, snapshot, table } = setup([response({ project: 'Corso di potatura' })])
    run()
    const row = table(SHEETS.projects).rows.find((candidate) => candidate.get('id') === 'CAN-0006')
    expect(row?.get('GdL')).toBe('GDL-orti')
    expect(row?.get('titolo')).toBe('Corso di potatura')
    expect(snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0006')?.groupId).toBe('GDL-orti')
  })

  it('se il giro si ferma dopo il cantiere nuovo, «Salute» lo dice e il giro dopo non ne fa un secondo', () => {
    const { run, failNext, table, health } = setup([response({ project: 'Siepi' })])
    failNext.add(SHEETS.updates.name)
    expect(() => run()).toThrow('Service Spreadsheets failed')
    expect(health(HEALTH.reserved)).toMatchObject({
      stato: 'ferma',
      nota: 'Giro interrotto: Service Spreadsheets failed while accessing document. Riprovo al giro dopo.',
    })

    run(new Date('2026-10-31T18:00:00Z'))
    const titles = table(SHEETS.projects).rows.map((row) => row.get('titolo'))
    expect(titles.filter((title) => title === 'Siepi')).toHaveLength(1)
    expect(table(SHEETS.updates).rows.map((row) => row.get('esito del controllo'))).toEqual(['applicata a CAN-0006'])
    expect(health(HEALTH.reserved).stato).toBe('a posto')
  })

  it('un cantiere nuovo non prende l’id di una riga che non si pubblica', () => {
    const { run, workbook, table } = setup([response({ project: 'Siepi' })])
    const projects = table(SHEETS.projects)
    const last = projects.rows.find((row) => row.get('id') === 'CAN-0005')
    workbook.setCell('Cantieri', last?.index ?? 0, projects.header.get('stato') ?? 0, 'sospeso')
    run()
    const ids = table(SHEETS.projects).rows.map((row) => row.get('id'))
    expect(ids).toEqual(['CAN-0001', 'CAN-0002', 'CAN-0003', 'CAN-0004', 'CAN-0005', 'CAN-0006'])
  })

  it('se due gruppi hanno lo stesso codice, il secondo ne prende uno nuovo e «Salute» lo dice', () => {
    const { run, workbook, table, health } = setup()
    const groups = table(SHEETS.groups)
    const code = groups.header.get('codice del gruppo') ?? 0
    workbook.setCell('GdL', groups.rows[1]?.index ?? 0, code, DEMO_CODES['GDL-orti'])
    run()
    const codes = table(SHEETS.groups).rows.map((row) => row.get('codice del gruppo'))
    expect(codes.slice(0, 2)).toEqual([DEMO_CODES['GDL-orti'], '00112233445566778899aabbccddeeff'])
    expect(health(HEALTH.content)).toMatchObject({
      stato: 'da guardare',
      nota: expect.stringContaining(
        '«GdL», riga 3: il codice del gruppo era uguale a quello di «Orti e Suoli»: ne ho fatto uno nuovo',
      ),
    })
  })

  it('svuotando il codice del gruppo, il motore ne crea uno nuovo e il link precompilato cambia', () => {
    const { run, snapshot, table, workbook } = setup()
    run()
    const before = snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0001')?.updateUrl
    const groups = table(SHEETS.groups)
    workbook.setCell('GdL', groups.rows[0]?.index ?? 0, groups.header.get('codice del gruppo') ?? 0, '')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(table(SHEETS.groups).rows[0]?.get('codice del gruppo')).toBe('00112233445566778899aabbccddeeff')
    const after = snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0001')?.updateUrl
    expect(after).not.toBe(before)
    expect(after).toContain('00112233445566778899aabbccddeeff')
  })

  it('un giro senza cambiamenti non scrive niente su KV', () => {
    const { run, kv, health } = setup()
    run()
    run(new Date('2026-10-31T18:00:00Z'))
    expect(kv.writes).toEqual([RESERVED_KEY, SITE_KEY])
    expect(health(HEALTH.reserved)).toMatchObject({ stato: 'a posto', nota: 'Uguale all’ultima: nessuna scrittura.' })
    expect(health(HEALTH.site)).toMatchObject({ stato: 'a posto', nota: 'Uguale all’ultima: nessuna scrittura.' })
  })

  it('un campo fuori dalla lista ammessa ferma la pubblicazione, e «Salute» dice quale', () => {
    const { run, kv, workbook, table, health } = setup()
    const projects = table(SHEETS.projects)
    const nextStep = projects.header.get('prossimo passo') ?? 0
    workbook.setCell('Cantieri', projects.rows[2]?.index ?? 0, nextStep, 'scrivere a mario.rossi@example.org')
    const report = run()
    // Ferma la Riservata; dal 22/11 il sito esce senza quel cantiere.
    expect(kv.writes).toEqual([SITE_KEY])
    expect(report.violations).toEqual(['projects[CAN-0003].nextStep: c’è una mail'])
    expect(health(HEALTH.reserved)).toMatchObject({
      stato: 'ferma',
      nota: 'Pubblicazione ferma, niente è uscito: projects[CAN-0003].nextStep: c’è una mail',
    })
    expect(health(HEALTH.site).stato).toBe('da guardare')
    expect(health(HEALTH.access).nota).toContain('Da copiare in Cloudflare Access, nella regola della Bussola: ')
  })

  it('se Cloudflare non risponde, «Salute» lo dice, il motore riprova al giro dopo e KV tiene l’ultima', () => {
    const { run, kv, snapshot, health, responses } = setup()
    run(new Date('2026-10-31T17:30:00Z'))
    const first = snapshot()?.publishedAt
    responses.push(response())
    kv.down = true
    run()
    expect(health(HEALTH.reserved).stato).toBe('da guardare')
    expect(health(HEALTH.reserved).nota).toContain('Cloudflare non risponde: riprovo al giro dopo.')
    expect(snapshot()?.publishedAt).toBe(first)
    expect(snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0001')?.stage).toBe('ongoing')
    kv.down = false
    run(new Date('2026-10-31T18:00:00Z'))
    expect(snapshot()?.projects.find((candidate) => candidate.id === 'CAN-0001')?.stage).toBe('review')
    expect(health(HEALTH.reserved).stato).toBe('a posto')
  })

  it('«Salute» ha le righe della pubblicazione, con l’ora del controllo e dell’ultimo aggiornamento', () => {
    const { run, table } = setup()
    const now = new Date('2026-10-31T17:50:00Z')
    run(now)
    const rows = table(SHEETS.health).rows
    expect(rows.map((row) => row.get('pezzo'))).toEqual([
      HEALTH.content,
      HEALTH.form,
      HEALTH.meetingForm,
      HEALTH.commitmentForm,
      HEALTH.reserved,
      HEALTH.site,
      HEALTH.officePage,
      HEALTH.members,
      HEALTH.mail,
      HEALTH.access,
      HEALTH.sociSheet,
      ...MANUAL_LIMITS.map(({ piece }) => piece),
      HEALTH.copy,
      HEALTH.domain,
    ])
    // Ciò che il giro controlla da sé ha l'ora del giro; ciò che non controlla nessuno non ha una data inventata.
    const unchecked = [...MANUAL_LIMITS.map(({ piece }) => piece), HEALTH.copy, HEALTH.domain]
    for (const row of rows)
      expect(row.get('ultimo controllo')).toEqual(unchecked.includes(String(row.get('pezzo'))) ? '' : now)
    expect(rows[4]?.get('ultimo aggiornamento')).toEqual(now)
    expect(rows[5]?.get('ultimo aggiornamento')).toEqual(now)
  })

  it('il Foglio soci ha la sua riga: non collegato, letto, o che non si legge', () => {
    const none = setup()
    none.run()
    expect(none.health(HEALTH.sociSheet)).toMatchObject({
      stato: 'da collegare',
      nota: 'Il Foglio soci non è collegato: manca la proprietà SOCI_SHEET_ID. Si rimette con lo sviluppatore.',
    })
    // La riga dei numeri dei soci dice lo stesso, con le stesse parole.
    expect(none.health(HEALTH.members).nota).toBe(
      'Il Foglio soci non è collegato: manca la proprietà SOCI_SHEET_ID. Si rimette con lo sviluppatore.',
    )
    const read = setup([], demoSheets(start), demoSociSheets())
    read.run()
    expect(read.health(HEALTH.sociSheet)).toMatchObject({ stato: 'a posto', nota: '' })
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.payments.name]
    const broken = setup([], demoSheets(start), sheets)
    broken.run()
    expect(broken.health(HEALTH.sociSheet)).toMatchObject({
      stato: 'ferma',
      nota: 'Il Foglio soci non si legge: Manca la scheda «Pagamenti».',
    })
  })

  it('i controlli a mano arrivano in «Salute» dalla loro scheda, con la data scritta da chi li ha fatti', () => {
    const sheets = demoSheets(start)
    const [requests, writes, space, minutes] = MANUAL_LIMITS
    sheets[SHEETS.manualChecks.name] = [
      [...SHEETS.manualChecks.columns],
      [requests?.label, '82.000', '14/10/2026', '18/10/2026'],
      [writes?.label, '120', '20/10/2026', '30/10/2026'],
      [space?.label, '', '', ''],
      [minutes?.label, '', '', ''],
    ]
    const { run, health, table } = setup([], sheets)
    run()
    expect(health(requests?.piece ?? '')).toMatchObject({
      stato: 'da guardare',
      nota: expect.stringContaining('82.000 su 100.000 (82%), nel giorno peggiore del mese: 14/10/2026.'),
    })
    expect(health(writes?.piece ?? '')).toMatchObject({ stato: 'a posto' })
    expect(health(space?.piece ?? '')).toMatchObject({ stato: 'da collegare' })
    const checked = (piece = '') =>
      table(SHEETS.health)
        .rows.find((row) => row.get('pezzo') === piece)
        ?.get('ultimo controllo')
    expect([requests, writes, space].map((limit) => checked(limit?.piece))).toEqual(['18/10/2026', '30/10/2026', ''])
    // E la scheda il motore non la tocca.
    expect(table(SHEETS.manualChecks).rows.map((row) => row.get('quanto'))).toEqual(['82.000', '120', '', ''])
  })

  it('prima di setupBussola la scheda «Controlli a mano» non c’è: lo dicono le sue righe, e il giro va avanti', () => {
    const sheets = demoSheets(start)
    delete sheets[SHEETS.manualChecks.name]
    const { run, health } = setup([], sheets)
    const report = run()
    expect(report.warnings).toEqual([])
    expect(health(HEALTH.reserved).stato).toBe('a posto')
    for (const { piece } of MANUAL_LIMITS)
      expect(health(piece)).toMatchObject({
        stato: 'da collegare',
        nota: 'Nel Foglio contenuti manca la scheda «Controlli a mano»: la crea setupBussola, dall’editor.',
      })
  })

  it('la copia e il dominio, che oggi non ci sono, lo dicono: da collegare, senza una data', () => {
    const { run, health, table } = setup()
    run()
    expect(health(HEALTH.copy)).toMatchObject({
      stato: 'da collegare',
      nota:
        'Prevista, non ancora accesa: la accende lo sviluppatore. Niente da fare. Intanto ogni Foglio ha la cronologia ' +
        'delle versioni.',
      aggiornamento: '',
    })
    expect(health(HEALTH.domain)).toMatchObject({
      stato: 'da collegare',
      nota:
        'Previsto, non ancora attivo: l’indirizzo bussola.retemicrofarm.it nasce quando chi gestisce il dominio di ' +
        'RAMI aggiunge la sua riga. Niente da fare. Questa riga non controlla se l’indirizzo risponde.',
      aggiornamento: '',
    })
    run(new Date('2026-11-20T09:00:00Z'))
    for (const piece of [HEALTH.copy, HEALTH.domain]) {
      const rows = table(SHEETS.health).rows.filter((row) => row.get('pezzo') === piece)
      expect(rows.map((row) => row.get('ultimo controllo'))).toEqual([''])
    }
  })

  it('il giorno che i link dei soci portano al dominio di RAMI, la riga del dominio va riscritta', () => {
    // Finché l'indirizzo dei soci è quello di prova la riga dice il vero. Se questa prova cade è il giorno del dominio:
    // la riga «Dominio e certificato» diventa un controllo, come quella del sito (docs/sviluppo.md, «T11b in locale»).
    expect(MEMBERS_URL).not.toContain('bussola.retemicrofarm.it')
  })

  it('sul Foglio finto non ha né avvisi né violazioni, e pubblica le sezioni di T2', () => {
    const { run, snapshot, health } = setup()
    const report = run()
    expect(report.warnings).toEqual([])
    expect(report.violations).toEqual([])
    expect(health(HEALTH.content).stato).toBe('a posto')
    expect(snapshot()?.resolutions).toHaveLength(7)
    expect(snapshot()?.issues).toHaveLength(3)
    expect(snapshot()?.budget.lines).toHaveLength(5)
    expect(snapshot()?.deadlines.map((deadline) => deadline.id)).toContain('SCA-0005')
  })

  it('le delibere e le scadenze si contano da oggi, nel fuso di Roma', () => {
    const { run, snapshot } = setup()
    // Un anno e un giorno dopo DEL-02 (40 giorni prima di `start`): esce dai 12 mesi.
    run(new Date(start.getTime() + 326 * 86_400_000))
    expect(snapshot()?.resolutions.map((resolution) => resolution.subject)).not.toContain(
      'Via alla prima versione della Bussola',
    )
    // L'anno nuovo: la scadenza fatta del 2026 esce, quelle aperte restano.
    const ids = snapshot()?.deadlines.map((deadline) => deadline.id)
    expect(ids).not.toContain('SCA-0006')
    expect(ids).toContain('SCA-0001')
  })

  it('senza il Modulo collegato pubblica lo stesso, e «Salute» dice che manca', () => {
    const { workbook, kv } = setup()
    const deps: CycleDeps = {
      workbook,
      form: null,
      kv,
      state: memoryState(),
      scope: 'ns456',
      sha256Hex,
      toCalendarDate: romeDate,
      toLocalTime: romeDateTime,
      randomKey: () => 'k',
      now: start,
    }
    runCycle(deps)
    expect(kv.writes).toEqual([RESERVED_KEY, SITE_KEY])
    const health = readTable(workbook, SHEETS.health).rows.find((row) => row.get('pezzo') === HEALTH.form)
    expect(health?.get('stato')).toBe('da collegare')
  })
})

describe('la lista di Access in «Salute»', () => {
  const people = (workbook: ReturnType<typeof memoryWorkbook>) => workbook.sheets[SHEETS.people.name] ?? []
  /** Scrive nella casella «nota» della riga di Access, come fa una persona nel Foglio. */
  const writeNote = ({ workbook, table }: Pick<ReturnType<typeof setup>, 'workbook' | 'table'>, note: string) => {
    const health = table(SHEETS.health)
    const row = health.rows.find((candidate) => candidate.get('pezzo') === HEALTH.access)
    workbook.setCell(SHEETS.health.name, row?.index ?? 0, health.header.get('nota') ?? 0, note)
  }
  const COPY =
    'Da copiare in Cloudflare Access, nella regola della Bussola: le 5 mail dell’elenco in fondo. Poi scrivi «fatto» ' +
    'al posto di tutto questo testo. In tutto 5 persone su 50. Elenco: direttivo@example.org, ' +
    'rappresentante.orti@example.org, segreteria@example.org, esterno.semi@example.org, cura@example.org.'

  it('la prima volta dà la lista da copiare, con chi cura la Bussola, e la segna come aggiornata', () => {
    const { run, health } = setup()
    const now = new Date('2026-10-31T17:50:00Z')
    run(now)
    expect(health(HEALTH.access)).toEqual({ stato: 'da guardare', nota: COPY, aggiornamento: now })
  })

  it('finché nessuno scrive «fatto» resta la lista intera, a ogni giro', () => {
    const { run, health } = setup()
    const first = new Date('2026-10-31T17:50:00Z')
    run(first)
    run(new Date('2026-10-31T18:00:00Z'))
    // Senza cambi «ultimo aggiornamento» resta quello del cambio, non l'ora del giro.
    expect(health(HEALTH.access)).toMatchObject({ stato: 'da guardare', nota: COPY, aggiornamento: first })
  })

  it('una riga senza ruoli non entra nella lista', () => {
    const { run, workbook, health } = setup()
    people(workbook).push(['PER-09', 'senza.ruoli@example.org', '', '', ''])
    run()
    expect(health(HEALTH.access).nota).not.toContain('senza.ruoli@example.org')
  })

  it('«fatto» nella nota la chiude al giro dopo, e il motore ricorda la lista allineata e da quando', () => {
    const bench = setup()
    const { run, health, state } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'Fatto!')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(health(HEALTH.access)).toMatchObject({
      stato: 'a posto',
      nota: 'Allineata il 31/10/2026. In tutto 5 persone su 50.',
    })
    expect(JSON.parse(state.values.get('access:ns456:allineata') ?? '[]')).toContain(DEMO_EMAILS.keeper)
    expect(state.values.get('access:ns456:allineata il')).toBe('2026-10-31')
    // E resta chiusa: il giro dopo non la riapre.
    run(new Date('2026-11-02T09:00:00Z'))
    expect(health(HEALTH.access)).toMatchObject({
      stato: 'a posto',
      nota: 'Allineata il 31/10/2026. In tutto 5 persone su 50.',
    })
  })

  it('dopo il «fatto», togliendo una persona la nota dice chi esce, e l’istantanea non ha più la sua impronta', () => {
    const bench = setup()
    const { run, workbook, snapshot, health } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    run(new Date('2026-10-31T17:55:00Z'))
    const rep = people(workbook).findIndex((row) => row[1] === DEMO_EMAILS.rep)
    people(workbook).splice(rep, 1)
    const second = new Date('2026-10-31T18:00:00Z')
    run(second)
    const note =
      'Da fare in Cloudflare Access: togli rappresentante.orti@example.org e revoca la sua sessione. Poi scrivi ' +
      '«fatto» al posto di tutto questo testo. In tutto 4 persone su 50.'
    expect(health(HEALTH.access)).toEqual({ stato: 'da guardare', nota: note, aggiornamento: second })
    const fingerprints = snapshot()?.people.map((person) => person.fingerprint)
    expect(fingerprints).not.toContain(sha256Hex(normalizeEmail(DEMO_EMAILS.rep)))
    expect(fingerprints).toContain(sha256Hex(normalizeEmail(DEMO_EMAILS.keeper)))

    // Il giro dopo, senza cambi, la nota resta quella del cambio, con la sua ora: è lì che si allinea Access.
    run(new Date('2026-10-31T18:10:00Z'))
    expect(health(HEALTH.access)).toMatchObject({ nota: note, aggiornamento: second })
    // E col «fatto» si chiude.
    writeNote(bench, 'fatto, tolto')
    run(new Date('2026-10-31T18:20:00Z'))
    expect(health(HEALTH.access)).toMatchObject({
      stato: 'a posto',
      nota: 'Allineata il 31/10/2026. In tutto 4 persone su 50.',
    })
  })

  it('una mail sbagliata corretta prima del «fatto» non lascia «togli»', () => {
    const bench = setup()
    const { run, workbook, health } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    run(new Date('2026-10-31T17:55:00Z'))
    people(workbook).push(['PER-09', 'sbagliata@example.org', '', 'Direttivo', ''])
    run(new Date('2026-10-31T18:00:00Z'))
    expect(health(HEALTH.access).nota).toContain('aggiungi sbagliata@example.org')
    const wrong = people(workbook).findIndex((row) => row[1] === 'sbagliata@example.org')
    people(workbook)[wrong]?.splice(1, 1, 'giusta@example.org')
    run(new Date('2026-10-31T18:20:00Z'))
    expect(health(HEALTH.access).nota).toContain('aggiungi giusta@example.org')
    expect(health(HEALTH.access).nota).not.toContain('sbagliata')
    expect(health(HEALTH.access).nota).not.toContain('togli')
  })

  it('se il giro si ferma prima di scrivere «Salute», il cambio non si perde: lo segna il giro dopo', () => {
    const bench = setup()
    const { run, workbook, health } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    run(new Date('2026-10-31T17:55:00Z'))
    const rep = people(workbook).findIndex((row) => row[1] === DEMO_EMAILS.rep)
    people(workbook).splice(rep, 1)
    // Come un Foglio di T1 a cui manca ancora una scheda nuova: il giro si ferma.
    const deadlines = workbook.sheets[SHEETS.deadlines.name]
    delete workbook.sheets[SHEETS.deadlines.name]
    expect(() => run(new Date('2026-10-31T18:00:00Z'))).toThrow('Manca la scheda «Scadenze».')
    if (deadlines) workbook.sheets[SHEETS.deadlines.name] = deadlines
    const after = new Date('2026-10-31T18:10:00Z')
    run(after)
    expect(health(HEALTH.access)).toMatchObject({
      nota:
        'Da fare in Cloudflare Access: togli rappresentante.orti@example.org e revoca la sua sessione. Poi scrivi ' +
        '«fatto» al posto di tutto questo testo. In tutto 4 persone su 50.',
      aggiornamento: after,
    })
  })

  it('se «Salute» si ferma a metà dopo la riga di Access, il «fatto» non si perde: niente «Da copiare» di nuovo', () => {
    const bench = setup()
    const { run, workbook, health, state } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    // Scritta la riga di Access, la cella dopo in «Salute» non si scrive: Google si ferma a metà.
    const setCell = workbook.setCell.bind(workbook)
    let accessWritten = false
    let failed = false
    workbook.setCell = (sheet, row, column, value) => {
      if (sheet === SHEETS.health.name && accessWritten && !failed) {
        failed = true
        throw new Error('Service Spreadsheets failed while accessing document.')
      }
      setCell(sheet, row, column, value)
      if (sheet === SHEETS.health.name && String(value).startsWith('Allineata il')) accessWritten = true
    }
    expect(() => run(new Date('2026-10-31T18:00:00Z'))).toThrow('Service Spreadsheets failed')
    workbook.setCell = setCell
    expect(failed).toBe(true)
    // La riga dice già «Allineata», e il motore se lo ricorda.
    expect(health(HEALTH.access).nota).toBe('Allineata il 31/10/2026. In tutto 5 persone su 50.')
    expect(state.values.get('access:ns456:allineata il')).toBe('2026-10-31')
    run(new Date('2026-10-31T18:10:00Z'))
    expect(health(HEALTH.access)).toMatchObject({
      stato: 'a posto',
      nota: 'Allineata il 31/10/2026. In tutto 5 persone su 50.',
    })
  })

  it('il «fatto» scritto mentre il giro si ferma non si perde: lo segna il giro dopo', () => {
    const bench = setup()
    const { run, workbook, health } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    const deadlines = workbook.sheets[SHEETS.deadlines.name]
    delete workbook.sheets[SHEETS.deadlines.name]
    expect(() => run(new Date('2026-10-31T18:00:00Z'))).toThrow('Manca la scheda «Scadenze».')
    if (deadlines) workbook.sheets[SHEETS.deadlines.name] = deadlines
    run(new Date('2026-10-31T18:10:00Z'))
    expect(health(HEALTH.access)).toMatchObject({
      stato: 'a posto',
      nota: 'Allineata il 31/10/2026. In tutto 5 persone su 50.',
    })
  })

  it('il «fatto» scritto mentre il giro gira vale già in quel giro, e non si perde', () => {
    const bench = setup()
    const { run, workbook, health } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    const read = workbook.values
    // La persona scrive a giro cominciato, mentre il motore legge il budget.
    workbook.values = (sheet) => {
      if (sheet === SHEETS.budget.name) writeNote(bench, 'fatto')
      return read(sheet)
    }
    run(new Date('2026-10-31T18:00:00Z'))
    workbook.values = read
    const done = { stato: 'a posto', nota: 'Allineata il 31/10/2026. In tutto 5 persone su 50.' }
    expect(health(HEALTH.access)).toMatchObject(done)
    run(new Date('2026-10-31T18:10:00Z'))
    expect(health(HEALTH.access)).toMatchObject(done)
  })

  it('con un link precompilato che manca, la riga di Access si dice lo stesso e il «fatto» si ricorda', () => {
    const bench = setup([], demoSheets(start), null, {
      form: {
        responsesSince: () => [],
        prefill: () => {
          throw new Error('Il Modulo è cambiato: manca la domanda.')
        },
      },
    })
    const { run, health } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    expect(health(HEALTH.access)).toMatchObject({ stato: 'da guardare', nota: COPY })
    writeNote(bench, 'fatto')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(health(HEALTH.access)).toMatchObject({ stato: 'a posto' })
  })

  it('ricorda la lista mostrata nelle proprietà dello script, con lo scope come la pubblicazione', () => {
    const { run, state } = setup()
    run()
    expect(JSON.parse(state.values.get('access:ns456:lista') ?? '[]')).toContain(DEMO_EMAILS.keeper)
    // Prima del primo «fatto» nessuno ha dichiarato niente.
    expect(state.values.get('access:ns456:allineata')).toBeUndefined()
  })

  it('una lista ricordata che non si legge vale come nessuna, e il «fatto» ricordato pure', () => {
    const bench = setup()
    const { run, health, state } = bench
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    run(new Date('2026-10-31T17:55:00Z'))
    state.values.set('access:ns456:allineata', 'non è un elenco')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(health(HEALTH.access)).toMatchObject({ stato: 'da guardare', nota: COPY })
  })

  it('39 persone no, 40 (l’80%) sì, 51 sono più di 50', () => {
    const withPeople = (total: number) => {
      const { run, workbook, health } = setup()
      // Nel Foglio di prova ce ne sono già 5.
      for (let i = 5; i < total; i++)
        people(workbook).push([`PER-${i + 10}`, `socio${i}@example.org`, '', 'Direttivo', ''])
      run()
      return health(HEALTH.access)
    }
    expect(withPeople(39).nota).toContain('In tutto 39 persone su 50.')
    expect(withPeople(39).nota).not.toContain('80%')
    expect(withPeople(40).stato).toBe('da guardare')
    expect(withPeople(40).nota).toContain('In tutto 40 persone su 50 (80%).')
    expect(withPeople(51).stato).toBe('da guardare')
    expect(withPeople(51).nota).toContain(
      'In tutto 51 persone su 50 (102%). Sono più di 50: Access gratis ne tiene 50.',
    )
  })

  it('la lista allineata e 40 persone: resta da guardare per i posti, e non c’è niente da fare in Cloudflare', () => {
    const bench = setup()
    const { run, workbook, health } = bench
    for (let i = 5; i < 40; i++) people(workbook).push([`PER-${i + 10}`, `socio${i}@example.org`, '', 'Direttivo', ''])
    run(new Date('2026-10-31T17:50:00Z'))
    writeNote(bench, 'fatto')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(health(HEALTH.access)).toMatchObject({
      stato: 'da guardare',
      nota:
        'Allineata il 31/10/2026. In tutto 40 persone su 50 (80%). Restano 10 posti gratuiti di Access: finiti ' +
        'quelli, chi è nuovo non entra. Niente da fare adesso.',
    })
  })
})

// TB: la scheda la scrive a mano chi cura la Bussola, per una quarantina di persone.
describe('«Persone della Riservata» scritta a mano', () => {
  const people = (workbook: ReturnType<typeof memoryWorkbook>) => workbook.sheets[SHEETS.people.name] ?? []
  const fingerprintOf = (email: string) => sha256Hex(normalizeEmail(email))

  it('dato un rappresentante col nome del gruppo al posto dell’id, nell’istantanea ha il suo gruppo: i tasti ci sono', () => {
    const { run, workbook, snapshot, health } = setup()
    people(workbook).push(['PER-09', 'nuova@example.org', '', 'rappresentante', 'Semi e Biodiversità'])
    run()
    // La vetrina dà i tasti al rappresentante il cui gruppo è l'id di un gruppo dell'istantanea.
    expect(snapshot()?.people.find((person) => person.fingerprint === fingerprintOf('nuova@example.org'))).toEqual({
      fingerprint: fingerprintOf('nuova@example.org'),
      memberNumber: null,
      roles: ['rep'],
      groupId: 'GDL-semi',
    })
    expect(snapshot()?.groups.map((group) => group.id)).toContain('GDL-semi')
    expect(health(HEALTH.content)).toMatchObject({ stato: 'a posto', nota: '' })
  })

  it('dato un rappresentante senza gruppo, con un gruppo che non esiste o con due gruppi, «Salute» lo dice, con la riga', () => {
    const { run, workbook, snapshot, health } = setup()
    people(workbook).push(
      ['PER-09', 'senza.gruppo@example.org', '', 'rappresentante', ''],
      ['PER-10', 'gruppo.sbagliato@example.org', '', 'rappresentante', 'Orti e Suolo'],
      ['PER-11', 'due.gruppi@example.org', '', 'rappresentante', 'GDL-orti, GDL-semi'],
    )
    run()
    const { stato, nota } = health(HEALTH.content)
    expect(stato).toBe('da guardare')
    expect(nota).toContain('«Persone della Riservata», riga 7: è rappresentante ma il GdL è vuoto')
    expect(nota).toContain('«Persone della Riservata», riga 8: il GdL «Orti e Suolo» non c’è nella scheda «GdL»')
    expect(nota).toContain('«Persone della Riservata», riga 9: nel GdL c’è più di un gruppo')
    // Entrano tutti e tre lo stesso, e la Riservata esce: l'avviso basta, un rifiuto li lascerebbe fuori.
    const groupOf = (email: string) =>
      snapshot()?.people.find((person) => person.fingerprint === fingerprintOf(email))?.groupId
    expect(groupOf('senza.gruppo@example.org')).toBeNull()
    expect(groupOf('gruppo.sbagliato@example.org')).toBeNull()
    expect(groupOf('due.gruppi@example.org')).toBe('GDL-orti')
    expect(health(HEALTH.reserved).stato).toBe('a posto')
    expect(health(HEALTH.access).nota).toContain('In tutto 8 persone su 50.')
  })

  it('una mail senza «@» non entra: «Salute» lo dice con la riga, e la lista di Access non la porta', () => {
    const { run, workbook, snapshot, health } = setup()
    people(workbook).push(['PER-09', 'senza.chiocciola.example.org', '', 'Direttivo', ''])
    run()
    expect(health(HEALTH.content)).toEqual({
      stato: 'da guardare',
      nota:
        '«Persone della Riservata», riga 7: la mail non si legge: manca la «@», o non è una mail sola. ' +
        'Questa persona non entra.',
      aggiornamento: '',
    })
    expect(snapshot()?.people).toHaveLength(5)
    expect(health(HEALTH.access).nota).not.toContain('senza.chiocciola')
    expect(health(HEALTH.access).nota).toContain('In tutto 5 persone su 50.')
  })

  it('data la stessa mail su due righe, la persona entra una volta, coi ruoli di tutte e due', () => {
    const { run, workbook, snapshot, health } = setup()
    // Il rappresentante degli Orti è anche del Direttivo, su una seconda riga, con le maiuscole diverse.
    people(workbook).push(['PER-09', ' Rappresentante.Orti@Example.org', '', 'Direttivo', ''])
    run()
    const found = snapshot()?.people.filter((person) => person.fingerprint === fingerprintOf(DEMO_EMAILS.rep))
    expect(found).toEqual([
      { fingerprint: fingerprintOf(DEMO_EMAILS.rep), memberNumber: '34', roles: ['rep', 'board'], groupId: 'GDL-orti' },
    ])
    expect(snapshot()?.people).toHaveLength(5)
    expect(health(HEALTH.content)).toMatchObject({ stato: 'a posto', nota: '' })
    expect(health(HEALTH.access).nota).toContain('In tutto 5 persone su 50.')
  })
})

describe('l’istantanea del sito nel giro', () => {
  it('si pubblica con quella riservata, e «Salute» ha la sua riga', () => {
    const { run, site, health } = setup()
    run()
    expect(site()?.groups).toHaveLength(4)
    expect(health(HEALTH.site)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
  })

  it('tolto il consenso, il giro dopo toglie il nome dal sito: al più 10 minuti col trigger', () => {
    const { run, workbook, site, kv } = setup()
    run(new Date('2026-10-31T17:50:00Z'))
    expect(JSON.stringify(site())).toContain('Lia Prova')
    // La segreteria svuota «consenso dal» di Lia Prova alle 17:51; il trigger dei 10 minuti gira alle 18:00.
    const referents = workbook.sheets[SHEETS.referents.name] ?? []
    const row = referents.findIndex((cells) => cells.includes('Lia Prova'))
    workbook.setCell(SHEETS.referents.name, row, SHEETS.referents.columns.indexOf('consenso dal'), '')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(JSON.stringify(site())).not.toContain('Lia Prova')
    expect(site()?.publishedAt).toBe('2026-10-31T18:00:00.000Z')
    expect(kv.writes.filter((key) => key === SITE_KEY)).toHaveLength(2)
    for (const name of DEMO_REFERENTS.withoutConsent) expect(kv.values.get(SITE_KEY)).not.toContain(name)
  })

  it('una mail in un testo del sito ferma solo il sito: la riservata esce lo stesso', () => {
    const { run, workbook, kv, health } = setup()
    workbook.setCell(SHEETS.groups.name, 1, SHEETS.groups.columns.indexOf('missione'), 'Scrivi a x@example.org')
    run()
    expect(kv.writes).toEqual([RESERVED_KEY])
    expect(health(HEALTH.site)).toMatchObject({ stato: 'ferma' })
    expect(health(HEALTH.site).nota).toContain('groups[GDL-orti].mission: c’è una mail')
  })

  it('senza le schede di T7 la riservata esce lo stesso, e «Salute» dice quale manca', () => {
    const sheets = demoSheets(start)
    delete sheets[SHEETS.referents.name]
    delete sheets[SHEETS.meetings.name]
    const { run, kv, health, site } = setup([], sheets)
    run()
    expect(kv.writes).toEqual([RESERVED_KEY, SITE_KEY])
    expect(site()?.groups.every((group) => group.referents.length === 0)).toBe(true)
    expect(health(HEALTH.content).stato).toBe('da guardare')
    expect(health(HEALTH.content).nota).toContain('Manca la scheda «Referenti»')
  })
})

describe('una scheda del sito scritta male', () => {
  it('una colonna che manca in «Referenti» non ferma la Riservata, e dal sito non esce nessun nome', () => {
    const sheets = demoSheets(start)
    const referents = sheets[SHEETS.referents.name] ?? []
    const at = SHEETS.referents.columns.indexOf('consenso dal')
    sheets[SHEETS.referents.name] = referents.map((cells) => cells.filter((_, i) => i !== at))
    const { run, kv, site, health } = setup([], sheets)
    run()
    expect(kv.writes).toEqual([RESERVED_KEY, SITE_KEY])
    expect(JSON.stringify(site())).not.toContain('Lia Prova')
    expect(health(HEALTH.content).nota).toContain('«Referenti»: manca la colonna «consenso dal».')
  })
})

describe('il Modulo «Prossimo incontro» nel giro', () => {
  it('una risposta valida diventa una riga di «Incontri», e l’incontro va sul sito', () => {
    const { run, meetingResponses, table, site, health } = setup()
    meetingResponses.push(meetingResponse())
    run()
    const row = table(SHEETS.meetings).rows.find((candidate) => candidate.get('id risposta') === 'm1')
    expect(row?.get('GdL')).toBe('GDL-semi')
    expect(row?.get('data e ora')).toBe('2026-11-03 18:00')
    expect(row?.get('esito del controllo')).toBe('aggiunto')
    expect(site()?.meetings.map((meeting) => meeting.meetUrl)).toContain('https://meet.google.com/semi-dal-modulo')
    expect(health(HEALTH.meetingForm).stato).toBe('a posto')
  })

  // Rammendo del 6/12/2026, il sintomo come l'ha visto chi rappresenta il gruppo: tutto l'invito di Meet nel campo del
  // link, e l'incontro non arrivava sul sito. L'invito è inventato: link, telefono e PIN finti.
  it('un invito di Meet incollato intero arriva sul sito col solo link, e «Salute» resta a posto', () => {
    const { run, meetingResponses, table, site, snapshot, health } = setup()
    const link = 'https://meet.google.com/abc-defg-hij'
    const invite =
      'Informazioni per partecipare a Google Meet\n' +
      `Link alla videochiamata: ${link}\n` +
      'Oppure componi: (IT) +39 02 0000 0000 PIN: 000 000 000#\n' +
      'Altri numeri di telefono: https://tel.meet/abc-defg-hij?pin=0000000000'
    meetingResponses.push(meetingResponse({ meet: invite }))
    run()
    const row = table(SHEETS.meetings).rows.find((candidate) => candidate.get('id risposta') === 'm1')
    expect(row?.get('esito del controllo')).toBe('aggiunto')
    expect(row?.get('link Meet')).toBe(link)
    expect(site()?.meetings.find((meeting) => meeting.groupId === 'GDL-semi')).toEqual({
      groupId: 'GDL-semi',
      startsAt: '2026-11-03T18:00',
      meetUrl: link,
    })
    for (const published of [JSON.stringify(site()), JSON.stringify(snapshot())])
      expect(published).not.toMatch(/PIN|tel\.meet|0000 0000/)
    expect(health(HEALTH.meetingForm)).toMatchObject({ stato: 'a posto', nota: '1 risposta letta, 0 da controllare.' })
  })

  it('non visibile ai soci: nella riservata sì, sul sito no', () => {
    const { run, meetingResponses, site, snapshot } = setup()
    meetingResponses.push(meetingResponse({ visible: 'No' }))
    run()
    const url = 'https://meet.google.com/semi-dal-modulo'
    expect(site()?.meetings.map((meeting) => meeting.meetUrl)).not.toContain(url)
    expect(snapshot()?.meetings.find((meeting) => meeting.meetUrl === url)?.membersCanSee).toBe(false)
  })

  it('con il codice sbagliato la riga resta «da controllare», non esce, e «Salute» lo dice', () => {
    const { run, meetingResponses, table, site, health } = setup()
    meetingResponses.push(meetingResponse({ code: 'sbagliato' }))
    run()
    const row = table(SHEETS.meetings).rows.find((candidate) => candidate.get('id risposta') === 'm1')
    expect(row?.get('esito del controllo')).toBe('da controllare: codice del gruppo sbagliato')
    expect(JSON.stringify(site())).not.toContain('semi-dal-modulo')
    expect(health(HEALTH.meetingForm)).toMatchObject({
      stato: 'da guardare',
      nota: '1 risposta letta, 1 da controllare.',
    })
  })

  it('una risposta già letta non si scrive due volte', () => {
    const { run, meetingResponses, table } = setup()
    meetingResponses.push(meetingResponse())
    run()
    run(new Date('2026-10-31T18:00:00Z'))
    expect(table(SHEETS.meetings).rows.filter((row) => row.get('id risposta') === 'm1')).toHaveLength(1)
  })

  it('senza la scheda «Incontri» le risposte aspettano, e «Salute» lo dice', () => {
    const sheets = demoSheets(start)
    delete sheets[SHEETS.meetings.name]
    const { run, meetingResponses, health } = setup([], sheets)
    meetingResponses.push(meetingResponse())
    run()
    expect(health(HEALTH.meetingForm)).toMatchObject({ stato: 'da guardare' })
    expect(health(HEALTH.meetingForm).nota).toContain('Manca la scheda «Incontri»')
  })

  it('il gruppo riservato ha il link «Aggiungi un incontro»', () => {
    const { run, snapshot } = setup()
    run()
    const url = snapshot()?.groups.find((group) => group.id === 'GDL-semi')?.newMeetingUrl ?? ''
    expect(new URL(url).searchParams.get('entry.2002')).toBe(DEMO_CODES['GDL-semi'])
  })

  it('senza il Modulo collegato, «Salute» dice che manca e il resto esce', () => {
    const { workbook, kv } = setup()
    runCycle({
      workbook,
      form: null,
      kv,
      state: memoryState(),
      scope: 'ns456',
      sha256Hex,
      toCalendarDate: romeDate,
      toLocalTime: romeDateTime,
      randomKey: () => 'k',
      now: start,
    })
    const health = readTable(workbook, SHEETS.health).rows.find((row) => row.get('pezzo') === HEALTH.meetingForm)
    expect(health?.get('stato')).toBe('da collegare')
    expect(kv.writes).toEqual([RESERVED_KEY, SITE_KEY])
  })
})

describe('i numeri dei soci nel giro', () => {
  const soci = () => setup([], demoSheets(start), demoSociSheets())
  const members = (kv: ReturnType<typeof memoryKv>) =>
    parseMembersSnapshot(JSON.parse(kv.values.get(MEMBERS_KEY) ?? 'null'))

  it('col Foglio soci collegato pubblica v1/soci.json, solo numeri, e «Salute» ha le sue due righe', () => {
    const { run, kv, health, table } = soci()
    const now = new Date('2026-11-05T09:00:00Z')
    const report = run(now)
    expect(report.published.map((item) => item.key)).toContain(MEMBERS_KEY)
    expect(members(kv)).toMatchObject({ asOf: '2026-11-05', counts: DEMO_SOCI_COUNTS, renewals: null })
    expect(kv.values.get(MEMBERS_KEY)).not.toContain('@')
    expect(kv.values.get(MEMBERS_KEY)).not.toContain('Abate')
    expect(health(HEALTH.members)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
    // Di una registrazione si sa il giorno, non l'ora: in «ultimo aggiornamento» va il giorno solo, come testo. Con
    // una data a mezzogiorno, il 13/11/2026 «Salute» mostrava un'ora che nessuno aveva scritto, le 13:00.
    expect(health(HEALTH.lastPayment)).toEqual({
      stato: 'a posto',
      nota: 'P-2026-0007, registrato il 30/10/2026 da Paola Ricci: 6 giorni fa.',
      aggiornamento: '30/10/2026',
    })
    const pieces = table(SHEETS.health).rows.map((row) => row.get('pezzo'))
    expect(pieces).toContain(HEALTH.members)
    expect(pieces).toContain(HEALTH.lastPayment)
  })

  it('oltre 7 giorni dall’ultima registrazione la riga è da guardare', () => {
    const { run, health } = soci()
    run(new Date('2026-11-10T09:00:00Z'))
    expect(health(HEALTH.lastPayment)).toMatchObject({
      stato: 'da guardare',
      nota: expect.stringContaining('11 giorni fa'),
    })
  })

  it('con KV irraggiungibile la pubblicazione dei numeri riprova al giro dopo, e lo stato lo ricorda per «Oggi»', () => {
    const { run, kv, state, health } = soci()
    kv.down = true
    expect(() => run(new Date('2026-11-05T09:00:00Z'))).not.toThrow()
    expect(health(HEALTH.members).stato).toBe('da guardare')
    expect(JSON.parse(state.get(MEMBERS_PUBLICATION_KEY) ?? '{}')).toMatchObject({ pendingSince: '2026-11-05' })
    kv.down = false
    run(new Date('2026-11-05T09:10:00Z'))
    expect(members(kv)).not.toBeNull()
    expect(health(HEALTH.members).stato).toBe('a posto')
    expect(state.get(MEMBERS_PUBLICATION_KEY) ?? '').toBe('')
  })

  it('senza il Foglio soci la riga dice che manca, e il resto esce', () => {
    const { run, kv, health } = setup()
    run()
    expect(kv.values.has(MEMBERS_KEY)).toBe(false)
    expect(health(HEALTH.members)).toMatchObject({ stato: 'da collegare' })
    expect(kv.values.has(RESERVED_KEY)).toBe(true)
  })

  it('un Foglio soci scritto male ferma solo i numeri dei soci', () => {
    const sociSheets = demoSociSheets()
    delete sociSheets['Pagamenti']
    const { run, kv, health } = setup([], demoSheets(start), sociSheets)
    run()
    expect(health(HEALTH.members)).toMatchObject({
      stato: 'ferma',
      nota: 'Il Foglio soci non si legge: Manca la scheda «Pagamenti».',
    })
    expect(kv.values.has(RESERVED_KEY)).toBe(true)
    expect(kv.values.has(MEMBERS_KEY)).toBe(false)
  })
})

// T9: il giro pubblica anche ciò che serve alla vetrina per far entrare un socio.
describe('l’entrata dei soci nel giro', () => {
  const NOW = new Date('2026-11-05T09:00:00Z')
  const print = (seed: string) => sha256Hex(seed)
  /** Il Foglio soci inventato, con due link: uno di Lucia Abate (1, in regola) e uno di Paolo Donati (4, non in regola). */
  const sociSheets = () => {
    const sheets = demoSociSheets()
    sheets[SOCI_SHEETS.links.name]?.push(
      [print('di 1'), 1, new Date('2026-11-01T10:00:00Z'), '2028-11-01', ''],
      [print('di 4'), 4, new Date('2026-11-02T10:00:00Z'), '2028-11-02', ''],
    )
    return sheets
  }
  const withSoci = (sheets = sociSheets(), extra: Partial<CycleDeps> = {}) => {
    const soci = memoryWorkbook(sheets)
    return { ...setup([], demoSheets(start), null, { soci, ...extra }), soci, sheets }
  }
  const entry = (kv: ReturnType<typeof memoryKv>) => parseEntrySnapshot(JSON.parse(kv.values.get(ENTRY_KEY) ?? 'null'))
  const links = (kv: ReturnType<typeof memoryKv>) => parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))
  const numbers = (kv: ReturnType<typeof memoryKv>) => entry(kv)?.members.map((member) => member.memberNumber)
  const cell =
    (sheets: Record<string, unknown[][]>, spec: { name: string; columns: readonly string[] }, row: number) =>
    (column: string, value: unknown) => {
      const cells = sheets[spec.name]?.[row]
      if (cells) cells[spec.columns.indexOf(column)] = value
    }

  it('pubblica l’elenco degli ingressi e le impronte dei link, e «Salute» ha una riga per ciascuna', () => {
    const { run, kv, health } = withSoci()
    const report = run(NOW)
    expect(report.violations).toEqual([])
    expect(report.published.filter((item) => [ENTRY_KEY, LINKS_KEY].includes(item.key))).toEqual([
      { key: ENTRY_KEY, status: 'written' },
      { key: LINKS_KEY, status: 'written' },
    ])
    // In regola 11, già per il 2027 due: entrano in 13. Chi è da rinnovare entrava fino al 31/3: il 5/11 no, come
    // chi non è in regola e il receduto.
    expect(numbers(kv)).toHaveLength(13)
    expect(numbers(kv)).toContain('1')
    for (const out of ['4', '5', '17', '18']) expect(numbers(kv)).not.toContain(out)
    expect(entry(kv)?.members.find((member) => member.memberNumber === '1')).toEqual({
      memberNumber: '1',
      until: '2027-03-31',
      linkVersion: 0,
    })
    // Anche il link di chi non è in regola: la vetrina gli dice «La tua quota non risulta».
    expect(
      links(kv)
        ?.links.map((link) => link.memberNumber)
        .sort(),
    ).toEqual(['1', '4'])
    expect(health(HEALTH.entry)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
    expect(health(HEALTH.links)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
  })

  it('nelle due istantanee non c’è un nome, una mail o un telefono', () => {
    const { run, kv } = withSoci()
    run(NOW)
    for (const key of [ENTRY_KEY, LINKS_KEY]) {
      const written = kv.values.get(key) ?? ''
      expect(written).not.toContain('@')
      expect(written).not.toMatch(/Abate|Lucia|Donati/)
    }
  })

  it('un giro senza cambiamenti non le riscrive', () => {
    const { run, kv, health } = withSoci()
    run(NOW)
    run(new Date('2026-11-05T09:10:00Z'))
    expect(kv.writes.filter((key) => key === ENTRY_KEY || key === LINKS_KEY)).toEqual([ENTRY_KEY, LINKS_KEY])
    expect(health(HEALTH.entry)).toMatchObject({ stato: 'a posto', nota: 'Uguale all’ultima: nessuna scrittura.' })
    expect(health(HEALTH.links)).toMatchObject({ stato: 'a posto', nota: 'Uguale all’ultima: nessuna scrittura.' })
  })

  /** Il Foglio soci con una riga della porta in «Invii», mandata alle `iso`. */
  const withDoorRow = (iso: string) => {
    const sheets = sociSheets()
    sheets[SOCI_SHEETS.dispatch.name]?.push([1, 'link', '', 'mail', new Date(iso), DOOR_SENDER])
    return sheets
  }

  it('con una riga della porta di 5 minuti prima, il giro dopo riscrive le impronte dei link, e solo quelle', () => {
    const { run, kv, health } = withSoci(withDoorRow('2026-11-05T09:05:00Z'))
    run(NOW)
    const report = run(new Date('2026-11-05T09:10:00Z'))
    expect(kv.writes.filter((key) => key === ENTRY_KEY || key === LINKS_KEY)).toEqual([ENTRY_KEY, LINKS_KEY, LINKS_KEY])
    expect(report.published.filter((item) => [ENTRY_KEY, LINKS_KEY].includes(item.key))).toEqual([
      { key: ENTRY_KEY, status: 'unchanged' },
      { key: LINKS_KEY, status: 'written' },
    ])
    expect(health(HEALTH.entry)).toMatchObject({ stato: 'a posto', nota: 'Uguale all’ultima: nessuna scrittura.' })
  })

  it('con una riga della porta di 61 minuti prima, un giro senza cambiamenti non riscrive niente', () => {
    const { run, kv } = withSoci(withDoorRow('2026-11-05T08:09:00Z'))
    run(NOW)
    run(new Date('2026-11-05T09:10:00Z'))
    expect(kv.writes.filter((key) => key === ENTRY_KEY || key === LINKS_KEY)).toEqual([ENTRY_KEY, LINKS_KEY])
  })

  it('dopo un recesso, al giro dopo il socio non entra più', () => {
    const { run, kv, sheets } = withSoci()
    run(NOW)
    expect(numbers(kv)).toContain('1')
    cell(sheets, SOCI_SHEETS.members, 1)('receduto il', '2026-11-05')
    run(new Date('2026-11-05T09:10:00Z'))
    expect(numbers(kv)).not.toContain('1')
    expect(links(kv)?.links.map((link) => link.memberNumber)).toEqual(['4'])
  })

  it('dopo un «Ritira i link», al giro dopo il suo link non c’è più e la versione è cambiata', () => {
    const { run, kv, sheets } = withSoci()
    run(NOW)
    const retiredAt = new Date('2026-11-05T09:05:00Z')
    cell(sheets, SOCI_SHEETS.links, 1)('ritirato il', retiredAt)
    run(new Date('2026-11-05T09:10:00Z'))
    expect(links(kv)?.links.map((link) => link.memberNumber)).toEqual(['4'])
    expect(entry(kv)?.members.find((member) => member.memberNumber === '1')?.linkVersion).toBe(
      retiredAt.getTime() / 1000,
    )
  })

  it('in un Foglio soci di prima di T9 manca «Link personali»: «Salute» dice di rilanciare setupSoci, e i numeri escono', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.links.name]
    const { run, kv, health } = withSoci(sheets)
    run(NOW)
    expect(kv.values.has(ENTRY_KEY)).toBe(false)
    expect(kv.values.has(LINKS_KEY)).toBe(false)
    for (const piece of [HEALTH.entry, HEALTH.links])
      expect(health(piece)).toEqual({
        stato: 'da collegare',
        nota: 'Nel Foglio soci manca la scheda «Link personali»: la crea setupSoci, dall’editor.',
        aggiornamento: '',
      })
    expect(health(HEALTH.members).stato).toBe('a posto')
  })

  it('se Cloudflare non risponde lo dice, e al giro dopo riprova', () => {
    const { run, kv, health } = withSoci()
    kv.down = true
    run(NOW)
    expect(health(HEALTH.entry).stato).toBe('da guardare')
    expect(health(HEALTH.links).nota).toContain('Cloudflare non risponde: riprovo al giro dopo.')
    kv.down = false
    run(new Date('2026-11-05T09:10:00Z'))
    expect(numbers(kv)).toContain('1')
    expect(health(HEALTH.entry).stato).toBe('a posto')
  })

  it('un numero socio che è una mail ferma solo l’elenco degli ingressi, e «Salute» dice quale', () => {
    const sheets = sociSheets()
    cell(sheets, SOCI_SHEETS.members, 1)('numero', 'lucia.abate@example.org')
    for (const row of sheets[SOCI_SHEETS.payments.name] ?? []) if (row[1] === 1) row[1] = 'lucia.abate@example.org'
    const { run, kv, health } = withSoci(sheets)
    const report = run(NOW)
    expect(kv.values.has(ENTRY_KEY)).toBe(false)
    expect(kv.values.has(LINKS_KEY)).toBe(true)
    expect(report.violations).toEqual([`${ENTRY_KEY}: members[12].memberNumber: non è un identificativo`])
    expect(health(HEALTH.entry)).toMatchObject({
      stato: 'ferma',
      nota: 'Pubblicazione ferma, niente è uscito: members[12].memberNumber: non è un identificativo',
    })
    expect(kv.values.has(RESERVED_KEY)).toBe(true)
  })

  it('un Foglio soci che non si legge ferma anche le due righe dell’entrata', () => {
    const sheets = sociSheets()
    delete sheets[SOCI_SHEETS.payments.name]
    const { run, kv, health } = withSoci(sheets)
    run(NOW)
    expect(kv.values.has(ENTRY_KEY)).toBe(false)
    for (const piece of [HEALTH.entry, HEALTH.links])
      expect(health(piece)).toMatchObject({
        stato: 'ferma',
        nota: 'Il Foglio soci non si legge: Manca la scheda «Pagamenti».',
      })
  })

  describe('come si paga la quota, nell’istantanea del sito', () => {
    const withIban = (value: unknown) => {
      const sheets = demoSociSheets()
      const rows = sheets[SOCI_SHEETS.settings.name] ?? []
      const row = rows.find((candidate) => candidate[0] === OFFICE_SETTINGS.iban.voce)
      if (row) row[1] = value
      return withSoci(sheets)
    }

    it('importo e IBAN vengono dalle «Impostazioni della segreteria», l’IBAN di seguito e in maiuscolo', () => {
      const { run, site, health } = withIban('it60 x054 2811 1010 0000 0123 456')
      run(NOW)
      expect(site()?.dues).toEqual({ amount: 30, iban: 'IT60X0542811101000000123456' })
      expect(health(HEALTH.dues)).toMatchObject({ stato: 'a posto', nota: '' })
    })

    it('senza IBAN non c’è, e «Salute» dice dove scriverlo', () => {
      const { run, site, health } = withIban('')
      run(NOW)
      expect(site()?.dues).toBeNull()
      expect(health(HEALTH.dues)).toMatchObject({
        stato: 'da guardare',
        nota: 'Manca l’IBAN: scrivilo nel Foglio soci, in «Impostazioni della segreteria». Finché manca, «La tua quota non risulta» non dice come pagare.',
      })
    })

    it('una voce che non è un IBAN non esce e non ferma il sito', () => {
      const { run, site, health, kv } = withIban('lo chiedo al tesoriere')
      run(NOW)
      expect(site()?.dues).toBeNull()
      expect(kv.values.has(SITE_KEY)).toBe(true)
      expect(health(HEALTH.site).stato).toBe('a posto')
      expect(health(HEALTH.dues)).toMatchObject({
        stato: 'da guardare',
        nota: 'L’IBAN nel Foglio soci, in «Impostazioni della segreteria», non sembra un IBAN: controllalo. Finché non va, «La tua quota non risulta» non dice come pagare.',
      })
    })

    it('senza il Foglio soci non c’è, e la riga non si scrive', () => {
      const { run, site, table } = setup()
      run()
      expect(site()?.dues).toBeNull()
      expect(table(SHEETS.health).rows.map((row) => row.get('pezzo'))).not.toContain(HEALTH.dues)
    })
  })

  describe('l’indirizzo della pagina della segreteria, nell’istantanea riservata', () => {
    const PAGE = 'https://script.google.com/macros/s/AKfycbx-prova_123/exec'

    it('viene dalla proprietà OFFICE_PAGE_URL', () => {
      const { run, snapshot, health } = setup([], demoSheets(start), null, { officePageUrl: PAGE })
      run()
      expect(snapshot()?.officePageUrl).toBe(PAGE)
      expect(health(HEALTH.officePage)).toMatchObject({ stato: 'a posto', nota: '' })
    })

    it('se la proprietà manca vale null, e «Salute» lo dice', () => {
      for (const missing of [undefined, null, '']) {
        const { run, snapshot, health } = setup([], demoSheets(start), null, { officePageUrl: missing })
        run()
        expect(snapshot()?.officePageUrl).toBeNull()
        expect(health(HEALTH.officePage)).toMatchObject({
          stato: 'da collegare',
          nota: 'Manca la proprietà OFFICE_PAGE_URL, l’indirizzo /exec della pagina della segreteria: senza, in Io il tasto «Segreteria» non c’è.',
        })
      }
    })

    it('un indirizzo che non è di Apps Script non esce e non ferma la Riservata', () => {
      const { run, snapshot, health } = setup([], demoSheets(start), null, {
        officePageUrl: 'https://example.org/exec',
      })
      const report = run()
      expect(report.violations).toEqual([])
      expect(snapshot()?.officePageUrl).toBeNull()
      expect(health(HEALTH.reserved).stato).toBe('a posto')
      expect(health(HEALTH.officePage)).toMatchObject({
        stato: 'da guardare',
        nota: 'La proprietà OFFICE_PAGE_URL non è l’indirizzo di una pagina di Apps Script: deve cominciare con https://script.google.com/ e finire con /exec.',
      })
    })
  })

  describe('la riga «Mail del giorno»', () => {
    it('dice quante mail sono partite oggi', () => {
      const { run, state, health } = setup()
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi non ne è partita nessuna.' })
      countMail(state, '2026-10-31', { to: 'uno@example.org' })
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi ne è partita 1.' })
      countMail(state, '2026-10-31', { to: 'due@example.org, tre@example.org' })
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi ne sono partite 3.' })
    })

    it('il giorno dopo riparte da zero', () => {
      const { run, state, health } = setup()
      countMail(state, '2026-10-31', { to: 'uno@example.org' })
      run(new Date('2026-11-01T08:00:00Z'))
      expect(health(HEALTH.mail).nota).toBe('Oggi non ne è partita nessuna.')
    })

    /** Il Foglio soci con `count` mail di link mandate dalla porta alle `iso`, un secondo l'una dall'altra. */
    const withDoorMails = (count: number, iso = '2026-10-31T08:00:00Z') => {
      const soci = demoSociSheets()
      const rows = soci[SOCI_SHEETS.dispatch.name] ?? []
      for (let n = 0; n < count; n++)
        rows.push([1, 'link', '', 'mail', new Date(new Date(iso).getTime() + n * 1000), DOOR_SENDER])
      // Una mail a due soci con la stessa mail: due righe, la stessa ora, una mail.
      if (count) rows.push([2, 'link', '', 'mail', new Date(iso), DOOR_SENDER])
      return soci
    }

    it('aggiunge le mail di link mandate oggi dalla porta, lette da «Invii»', () => {
      const { run, state, health } = setup([], demoSheets(start), withDoorMails(3))
      countMail(state, '2026-10-31', { to: 'uno@example.org' })
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi ne sono partite 4.' })
    })

    it('le mail della porta di ieri non contano', () => {
      const { run, health } = setup([], demoSheets(start), withDoorMails(2, '2026-10-30T08:00:00Z'))
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi non ne è partita nessuna.' })
    })

    /** `sent` mail mandate oggi dal motore, in un colpo solo. */
    const withMotorMails = (sent: number) => {
      const bench = setup()
      bench.state.set(MAIL_COUNT_KEY, JSON.stringify({ day: '2026-10-31', sent }))
      bench.run()
      return bench.health(HEALTH.mail)
    }

    it('1.199 mail su 1.500 sono sotto l’80%: a posto', () => {
      expect(withMotorMails(1199)).toMatchObject({ stato: 'a posto', nota: 'Oggi ne sono partite 1.199.' })
    })

    it('a 1.200 (l’80% del limite) e oltre la riga è da guardare, con la percentuale', () => {
      expect(withMotorMails(1200)).toMatchObject({
        stato: 'da guardare',
        nota: 'Oggi ne sono partite 1.200 su 1.500 (80%). A 1.500 Google non ne lascia più partire per un giorno.',
      })
      expect(withMotorMails(1201)).toMatchObject({
        stato: 'da guardare',
        nota: 'Oggi ne sono partite 1.201 su 1.500 (80%). A 1.500 Google non ne lascia più partire per un giorno.',
      })
      expect(withMotorMails(1500)).toMatchObject({
        stato: 'da guardare',
        nota: 'Oggi ne sono partite 1.500 su 1.500 (100%). A 1.500 Google non ne lascia più partire per un giorno.',
      })
    })

    it('l’80% conta anche le mail della porta, e i due avvisi stanno insieme', () => {
      const { run, state, health } = setup([], demoSheets(start), withDoorMails(120))
      state.set(MAIL_COUNT_KEY, JSON.stringify({ day: '2026-10-31', sent: 1080 }))
      run()
      expect(health(HEALTH.mail)).toMatchObject({
        stato: 'da guardare',
        nota:
          'Oggi ne sono partite 1.200 su 1.500 (80%). Di queste, 120 sono link chiesti dal sito: sono tanti per un ' +
          'giorno solo. A 200 la porta dei soci si ferma fino a domani. A 1.500 Google non ne lascia più partire per ' +
          'un giorno.',
      })
    })

    it('a 99 mail della porta la riga è a posto', () => {
      const { run, health } = setup([], demoSheets(start), withDoorMails(99))
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi ne sono partite 99.' })
    })

    it('a 100 mail della porta la riga è da guardare, e dice che a 200 la porta si ferma', () => {
      const { run, health } = setup([], demoSheets(start), withDoorMails(100))
      run()
      expect(health(HEALTH.mail)).toMatchObject({
        stato: 'da guardare',
        nota: 'Oggi ne sono partite 100. Di queste, 100 sono link chiesti dal sito: sono tanti per un giorno solo. A 200 la porta dei soci si ferma fino a domani.',
      })
    })

    it('a 200 mail della porta la riga è da guardare, e dice che per oggi la porta non ne manda altre', () => {
      const { run, state, health } = setup([], demoSheets(start), withDoorMails(200))
      countMail(state, '2026-10-31', { to: 'uno@example.org' })
      run()
      expect(health(HEALTH.mail)).toMatchObject({
        stato: 'da guardare',
        nota: 'Oggi ne sono partite 201. Di queste, 200 sono link chiesti dal sito: per oggi la porta dei soci non ne manda altri.',
      })
    })

    it('in un Foglio soci senza «Invii» conta solo le mail del motore', () => {
      const soci = demoSociSheets()
      delete soci[SOCI_SHEETS.dispatch.name]
      const { run, state, health } = setup([], demoSheets(start), soci)
      countMail(state, '2026-10-31', { to: 'uno@example.org' })
      run()
      expect(health(HEALTH.mail)).toMatchObject({ stato: 'a posto', nota: 'Oggi ne è partita 1.' })
    })
  })

  describe('la riga dei rifiuti della porta (T9c)', () => {
    /** Il Foglio soci con una riga di «Rifiuti della porta»: il giorno e i motivi dati, gli altri a zero. */
    const withRefusals = (day: string, counts: Record<string, number>) => {
      const soci = demoSociSheets()
      const columns = SOCI_SHEETS.doorRefusals.columns
      soci[SOCI_SHEETS.doorRefusals.name]?.push(
        columns.map((column) =>
          column === 'giorno' ? day : column === 'scritto alle' ? new Date(start) : (counts[column] ?? 0),
        ),
      )
      return soci
    }

    it('senza il Foglio soci non c’è, come le righe dell’entrata', () => {
      const { run, table } = setup()
      run()
      expect(table(SHEETS.health).rows.map((row) => row.get('pezzo'))).not.toContain(HEALTH.doorRefusals)
    })

    it('legge il conto di oggi e di ieri, e sta subito dopo «Mail del giorno»', () => {
      const { run, health, table } = setup([], demoSheets(start), withRefusals('2026-10-31', { firma: 2 }))
      run()
      expect(health(HEALTH.doorRefusals)).toMatchObject({ stato: 'da guardare', aggiornamento: '31/10/2026' })
      expect(health(HEALTH.doorRefusals).nota).toMatch(
        /^Richieste rifiutate oggi: 2 con la firma sbagliata; ieri: nessuna\. /,
      )
      const pieces = table(SHEETS.health).rows.map((row) => row.get('pezzo'))
      expect(pieces.indexOf(HEALTH.doorRefusals)).toBe(pieces.indexOf(HEALTH.mail) + 1)
    })

    it('a zero è a posto', () => {
      const { run, health } = setup([], demoSheets(start), withRefusals('2026-10-31', {}))
      run()
      expect(health(HEALTH.doorRefusals)).toMatchObject({
        stato: 'a posto',
        nota: 'Né oggi né ieri la porta ha rifiutato richieste.',
      })
    })

    it('con la scheda vuota dice che la porta non ha ancora cominciato a contare', () => {
      const { run, health } = setup([], demoSheets(start), demoSociSheets())
      run()
      expect(health(HEALTH.doorRefusals)).toMatchObject({
        stato: 'da collegare',
        nota: 'La porta non ha ancora scritto il conto: comincia quando, dopo averla ricaricata, lanci setupPorta dal suo editor.',
      })
    })

    it('in un Foglio soci di prima di T9c dice di lanciare setupSoci, e il resto del giro va', () => {
      const soci = demoSociSheets()
      delete soci[SOCI_SHEETS.doorRefusals.name]
      const { run, health } = setup([], demoSheets(start), soci)
      run()
      expect(health(HEALTH.doorRefusals)).toMatchObject({
        stato: 'da collegare',
        nota: 'Nel Foglio soci manca la scheda «Rifiuti della porta»: la crea setupSoci, dall’editor.',
      })
      expect(health(HEALTH.members).stato).toBe('a posto')
    })

    it('se la scheda non si legge è ferma, e i numeri dei soci escono lo stesso', () => {
      const soci = demoSociSheets()
      soci[SOCI_SHEETS.doorRefusals.name] = [['giorno', 'firma']]
      const { run, health } = setup([], demoSheets(start), soci)
      run()
      expect(health(HEALTH.doorRefusals)).toMatchObject({
        stato: 'ferma',
        nota: 'La scheda «Rifiuti della porta» non si legge: «Rifiuti della porta»: manca la colonna «segreto mancante».',
      })
      expect(health(HEALTH.members).stato).toBe('a posto')
    })

    it('se il Foglio soci non si legge è ferma, come l’entrata', () => {
      const soci = demoSociSheets()
      delete soci[SOCI_SHEETS.members.name]
      const { run, health } = setup([], demoSheets(start), soci)
      run()
      expect(health(HEALTH.doorRefusals).stato).toBe('ferma')
      expect(health(HEALTH.doorRefusals).nota).toMatch(/^Il Foglio soci non si legge: /)
    })
  })
})

const commitmentResponse = (
  fields: Partial<CommitmentAnswer> = {},
  id = 'p1',
  at = '2026-10-31T17:42:00Z',
): FormResponse<CommitmentAnswer> => ({
  id,
  submittedAt: new Date(at),
  answer: { ...DEMO_COMMITMENT_ANSWER, ...fields },
})

// TB: prima una risposta con una mail o un telefono in un testo libero entrava nel Foglio com'era, e il controllo
// sull'istantanea fermava la Riservata per tutti, a ogni giro, finché qualcuno non correggeva la cella a mano.
describe('una risposta con una mail o un numero di telefono in un testo libero, nel giro', () => {
  const projectCell = (table: ReturnType<typeof setup>['table'], id: string, column: string) =>
    table(SHEETS.projects)
      .rows.find((row) => row.get('id') === id)
      ?.get(column)

  it('resta «da controllare», col motivo; il cantiere non cambia, e la Riservata esce lo stesso con le altre', () => {
    const { run, snapshot, table, health, kv } = setup([
      response({ news: 'Per la sala chiamate il 333 123 4567.' }, 'r1'),
      response(
        { project: 'Scambio di semi autunnale (CAN-0002)', code: DEMO_CODES['GDL-semi'], news: 'Trovata la sala.' },
        'r2',
        '2026-10-31T17:43:00Z',
      ),
    ])
    const before = projectCell(table, 'CAN-0001', 'ultima novità')
    const report = run()

    expect(table(SHEETS.updates).rows.map((row) => [row.get('id risposta'), row.get('esito del controllo')])).toEqual([
      ['r1', "da controllare: c’è un numero di telefono in «Cosa è successo dall'ultima volta?»"],
      ['r2', 'applicata a CAN-0002'],
    ])
    expect(projectCell(table, 'CAN-0001', 'ultima novità')).toBe(before)

    expect(report.violations).toEqual([])
    expect(health(HEALTH.reserved)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
    expect(snapshot()?.projects.find((project) => project.id === 'CAN-0002')?.lastNews).toBe('Trovata la sala.')
    expect(kv.values.get(RESERVED_KEY)).not.toContain('333 123')
    // «Salute» lo dice come per le altre risposte non applicate.
    expect(health(HEALTH.form)).toMatchObject({ stato: 'da guardare', nota: '2 risposte lette, 1 da controllare.' })
  })

  it('ai giri dopo la Riservata continua a uscire, e la risposta non si rilegge', () => {
    const { run, responses, table, health, snapshot } = setup([response({ help: 'Scrivete a lia@example.org' })])
    run(new Date('2026-10-31T17:50:00Z'))
    expect(health(HEALTH.reserved).stato).toBe('a posto')
    responses.push(response({ news: 'Fissate le date.' }, 'r2', '2026-10-31T17:55:00Z'))
    run(new Date('2026-10-31T18:00:00Z'))
    expect(table(SHEETS.updates).rows.map((row) => row.get('esito del controllo'))).toEqual([
      'da controllare: c’è una mail in «Ti serve aiuto da qualcuno?»',
      'applicata a CAN-0001',
    ])
    expect(health(HEALTH.reserved)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
    expect(snapshot()?.projects.find((project) => project.id === 'CAN-0001')?.lastNews).toBe('Fissate le date.')
    expect(health(HEALTH.form).nota).toBe('1 risposta letta, 1 da controllare.')
  })

  it('una scheda di impegno con una mail in un testo resta «da controllare»: la riga resta da scrivere, e la Riservata esce', () => {
    const { run, table, health, commitmentResponses, kv } = setup()
    commitmentResponses.push(commitmentResponse({ deliverables: 'Un resoconto a mario.rossi@example.org' }))
    const report = run()
    const [log] = table(SHEETS.commitmentResponses).rows
    expect(log?.get('esito del controllo')).toBe('da controllare: c’è una mail in «Cosa consegni?»')
    const row = table(SHEETS.commitments).rows.find((candidate) => candidate.get('id') === 'IMP-0001')
    expect(row?.get('stato')).toBe('da scrivere')
    expect(row?.get('consegne')).toBe('')
    expect(report.violations).toEqual([])
    expect(health(HEALTH.reserved)).toMatchObject({ stato: 'a posto', nota: 'Pubblicata: era cambiata.' })
    expect(kv.values.get(RESERVED_KEY)).not.toContain('mario.rossi')
    expect(health(HEALTH.commitmentForm)).toMatchObject({
      stato: 'da guardare',
      nota: '1 risposta letta, 1 da controllare.',
    })
  })

  // «Prossimo incontro» non ha testi liberi che vanno su Cloudflare: il gruppo viene dal codice, il link è di Meet.
  it('nel Modulo «Prossimo incontro» un telefono scritto nel gruppo non va da nessuna parte, e non ferma niente', () => {
    const { run, meetingResponses, table, health, kv } = setup()
    meetingResponses.push(meetingResponse({ group: 'Semi e Biodiversità, 333 123 4567' }))
    const report = run()
    const row = table(SHEETS.meetings).rows.find((candidate) => candidate.get('id risposta') === 'm1')
    expect(row?.get('GdL')).toBe('GDL-semi')
    expect(row?.get('esito del controllo')).toBe('aggiunto')
    expect(report.violations).toEqual([])
    expect(health(HEALTH.reserved).stato).toBe('a posto')
    expect(health(HEALTH.site).stato).toBe('a posto')
    expect(kv.values.get(RESERVED_KEY)).not.toContain('333 123')
    expect(kv.values.get(SITE_KEY)).not.toContain('333 123')
  })

  it('il controllo sull’istantanea resta, come ultima difesa: un telefono scritto a mano in un cantiere ferma la Riservata', () => {
    const { run, workbook, table, health, kv } = setup()
    const projects = table(SHEETS.projects)
    const row = projects.rows.find((candidate) => candidate.get('id') === 'CAN-0001')
    workbook.setCell('Cantieri', row?.index ?? 0, projects.header.get('ultima novità') ?? 0, 'chiamare il 333 123 4567')
    const report = run()
    expect(report.violations).toEqual(['projects[CAN-0001].lastNews: c’è un numero di telefono'])
    expect(health(HEALTH.reserved)).toMatchObject({
      stato: 'ferma',
      nota: 'Pubblicazione ferma, niente è uscito: projects[CAN-0001].lastNews: c’è un numero di telefono',
    })
    expect(kv.values.has(RESERVED_KEY)).toBe(false)
  })

  it('il sito dei soci esce senza quel solo cantiere, e «Salute» dice quale e dove, senza ripeterne il testo', () => {
    const { run, workbook, table, health, kv, site } = setup()
    const projects = table(SHEETS.projects)
    const row = projects.rows.find((candidate) => candidate.get('id') === 'CAN-0001')
    workbook.setCell('Cantieri', row?.index ?? 0, projects.header.get('ultima novità') ?? 0, 'chiamare il 333 123 4567')
    const before = setup()
    before.run()
    const all = before.site()?.projects.map((project) => project.id) ?? []
    expect(all).toContain('CAN-0001')
    run()
    expect(site()?.projects.map((project) => project.id)).toEqual(all.filter((id) => id !== 'CAN-0001'))
    expect(kv.values.get(SITE_KEY)).not.toContain('333 123')
    expect(health(HEALTH.site)).toMatchObject({
      stato: 'da guardare',
      nota: 'Sul sito dei soci manca 1 cantiere: CAN-0001 (c’è un numero di telefono in «ultima novità»). Correggilo nel Foglio: torna al giro dopo.',
    })
    expect(health(HEALTH.site).nota).not.toContain('chiamare')
    // Corretto il Foglio, il giro dopo il cantiere torna e la riga è a posto.
    workbook.setCell('Cantieri', row?.index ?? 0, projects.header.get('ultima novità') ?? 0, 'chiamato')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(site()?.projects.map((project) => project.id)).toEqual(all)
    expect(health(HEALTH.site).stato).toBe('a posto')
  })

  it('due cantieri con un contatto: la nota li dice tutti e due', () => {
    const { run, workbook, table, health, site } = setup()
    const projects = table(SHEETS.projects)
    const open = site
    run()
    const [first, second] = open()?.projects.map((project) => project.id) ?? []
    for (const [id, column, value] of [
      [first, 'titolo', 'scrivi a x@example.org'],
      [second, 'serve aiuto', '333 123 4567'],
    ] as const) {
      const index = projects.rows.find((candidate) => candidate.get('id') === id)?.index ?? 0
      workbook.setCell('Cantieri', index, projects.header.get(column) ?? 0, value)
    }
    run(new Date('2026-10-31T18:00:00Z'))
    expect(health(HEALTH.site)).toMatchObject({
      stato: 'da guardare',
      nota:
        `Sul sito dei soci mancano 2 cantieri: ${first} (c’è una mail in «titolo»), ` +
        `${second} (c’è un numero di telefono in «serve aiuto»). Correggili nel Foglio: tornano al giro dopo.`,
    })
  })
})

describe('gli impegni nel giro', () => {
  const commitmentRows = (table: ReturnType<typeof setup>['table']) => table(SHEETS.commitments).rows
  const commitmentRow = (table: ReturnType<typeof setup>['table'], id: string) =>
    commitmentRows(table).find((row) => row.get('id') === id)

  it('dato un impegno «da scrivere», la risposta che sceglie la sua riga la completa, e non nasce un doppione', () => {
    const { run, table, commitmentResponses } = setup()
    commitmentResponses.push(commitmentResponse())
    const before = commitmentRows(table).length
    run()
    expect(commitmentRows(table)).toHaveLength(before)
    expect(commitmentRows(table).filter((row) => row.get('titolo') === 'La cura della Bussola')).toHaveLength(1)
    const row = commitmentRow(table, 'IMP-0001')
    expect(row?.get('stato')).toBe('proposto')
    expect(row?.get('giornate')).toBe(12)
    expect(row?.get('chi verifica (numero socio)')).toBe('12')
    expect(row?.get('proposto il')).toEqual(new Date('2026-10-31T17:42:00Z'))
    // Le note della segreteria restano.
    expect(row?.get('note')).toBe('Sentire Ugo Fittizio')
    const [log] = table(SHEETS.commitmentResponses).rows
    expect(log?.get('id risposta')).toBe('p1')
    expect(log?.get('esito del controllo')).toBe('applicata a IMP-0001')
  })

  it('dopo la risposta, la scheda è in «Da approvare» entro 10 minuti: la porta il giro dei 10 minuti', () => {
    const { run, snapshot, site, commitmentResponses, health } = setup()
    // Il giro delle 17:40 è passato; la risposta arriva alle 17:42, e il trigger del Modulo non gira (il lucchetto è
    // preso, o Google lo perde). Il trigger dei 10 minuti gira alle 17:50.
    run(new Date('2026-10-31T17:40:00Z'))
    expect(snapshot()?.commitments.find((item) => item.id === 'IMP-0001')?.status).toBe('toWrite')
    commitmentResponses.push(commitmentResponse())
    run(new Date('2026-10-31T17:50:00Z'))
    const published = snapshot()
    expect(published?.publishedAt).toBe('2026-10-31T17:50:00.000Z')
    expect(published?.commitments.find((item) => item.id === 'IMP-0001')).toMatchObject({
      status: 'proposed',
      proposedOn: '2026-10-31',
      verifierNumber: '12',
      proposedBy: '34',
      fee: 1200,
      feeVisible: false,
    })
    // Senza la ratifica, sul sito non c'è.
    expect(site()?.commitments.map((item) => item.id)).not.toContain('IMP-0001')
    expect(health(HEALTH.commitmentForm)).toMatchObject({
      stato: 'a posto',
      nota: '1 risposta letta, 0 da controllare.',
    })
  })

  it('nome, cognome e mail di chi propone restano nel Foglio: nel KV, per Cloudflare, c’è solo il numero socio', () => {
    const { run, kv, snapshot, table, commitmentResponses } = setup()
    const PROPOSER = ['Zelinda', 'Provalunga', 'zelinda.provalunga@example.org']
    commitmentResponses.push(
      commitmentResponse({ proposerFirstName: 'Zelinda', proposerLastName: 'Provalunga', proposerEmail: PROPOSER[2] }),
    )
    run()
    const row = commitmentRow(table, 'IMP-0001')
    expect([row?.get('proposto da (nome)'), row?.get('proposto da (cognome)'), row?.get('proposto da (mail)')]).toEqual(
      PROPOSER,
    )
    const [log] = table(SHEETS.commitmentResponses).rows
    expect([log?.get('proposto da (nome)'), log?.get('proposto da (cognome)'), log?.get('proposto da (mail)')]).toEqual(
      PROPOSER,
    )
    expect(snapshot()?.commitments.find((item) => item.id === 'IMP-0001')?.proposedBy).toBe('34')
    expect(kv.values.size).toBeGreaterThan(0)
    for (const [key, value] of kv.values)
      for (const word of PROPOSER) expect(value.toLowerCase(), `${key}: ${word}`).not.toContain(word.toLowerCase())
  })

  it('una risposta già letta non si applica due volte, e l’elenco del Modulo perde la riga completata', () => {
    const { run, table, commitmentResponses, commitmentForm } = setup()
    run()
    expect(commitmentForm.choices).toEqual(['La cura della Bussola (IMP-0001)', 'La newsletter del mese (IMP-0002)'])
    commitmentResponses.push(commitmentResponse())
    run(new Date('2026-10-31T17:50:00Z'))
    run(new Date('2026-10-31T18:00:00Z'))
    expect(table(SHEETS.commitmentResponses).rows).toHaveLength(1)
    expect(commitmentForm.choices).toEqual(['La newsletter del mese (IMP-0002)'])
    expect(commitmentForm.writes).toBe(2)
  })

  it('con chi verifica fuori dalle Persone della Riservata la riga non cambia, e la risposta va in «Da controllare»', () => {
    const { run, table, commitmentResponses, health } = setup()
    commitmentResponses.push(commitmentResponse({ verifier: '99' }))
    run()
    expect(commitmentRow(table, 'IMP-0001')?.get('stato')).toBe('da scrivere')
    expect(table(SHEETS.commitmentResponses).rows[0]?.get('esito del controllo')).toBe(
      'da controllare: chi verifica (99) non è fra le Persone della Riservata',
    )
    expect(health(HEALTH.commitmentForm)).toMatchObject({
      stato: 'da guardare',
      nota: '1 risposta letta, 1 da controllare.',
    })
  })

  it('una risposta da una scheda rimasta aperta non riscrive la riga già proposta: va in «Da controllare»', () => {
    const { run, table, commitmentResponses, health } = setup()
    commitmentResponses.push(commitmentResponse())
    run(new Date('2026-10-31T17:50:00Z'))
    commitmentResponses.push(
      commitmentResponse({ what: 'Un’altra proposta', proposer: '12' }, 'p2', '2026-10-31T18:05:00Z'),
    )
    run(new Date('2026-10-31T18:10:00Z'))
    expect(commitmentRow(table, 'IMP-0001')?.get('cosa si fa')).toBe(DEMO_COMMITMENT_ANSWER.what)
    expect(commitmentRow(table, 'IMP-0001')?.get('proposto il')).toEqual(new Date('2026-10-31T17:42:00Z'))
    expect(table(SHEETS.commitmentResponses).rows.map((row) => row.get('esito del controllo'))).toEqual([
      'applicata a IMP-0001',
      'da controllare: l’impegno IMP-0001 è già stato proposto da un’altra risposta',
    ])
    expect(health(HEALTH.commitmentForm)).toMatchObject({ stato: 'da guardare' })
  })

  it('se il giro si ferma dopo la riga, il giro dopo la riscrive uguale e scrive la risposta una volta', () => {
    const { run, failNext, table, commitmentResponses } = setup()
    commitmentResponses.push(commitmentResponse())
    failNext.add(SHEETS.commitmentResponses.name)
    expect(() => run()).toThrow('Service Spreadsheets failed')
    run(new Date('2026-10-31T18:00:00Z'))
    expect(table(SHEETS.commitmentResponses).rows.map((row) => row.get('esito del controllo'))).toEqual([
      'applicata a IMP-0001',
    ])
    expect(commitmentRow(table, 'IMP-0001')?.get('stato')).toBe('proposto')
  })

  it('senza le schede degli impegni la riservata esce lo stesso, e «Salute» dice cosa manca', () => {
    const sheets = demoSheets(start)
    delete sheets[SHEETS.commitments.name]
    delete sheets[SHEETS.commitmentResponses.name]
    const { run, snapshot, health, commitmentResponses } = setup([], sheets)
    commitmentResponses.push(commitmentResponse())
    const report = run()
    expect(snapshot()?.commitments).toEqual([])
    expect(report.warnings).toContain('Manca la scheda «Impegni»: la crea setupBussola, dall’editor.')
    expect(health(HEALTH.commitmentForm).stato).toBe('da guardare')
  })

  it('la Riservata ha il Modulo; sul Foglio finto gli impegni non danno avvisi', () => {
    const { run, snapshot } = setup()
    const report = run()
    expect(report.warnings).toEqual([])
    expect(snapshot()?.commitmentFormUrl).toBe(DEMO_COMMITMENT_FORM_URL)
    expect(snapshot()?.commitments).toHaveLength(10)
  })
  describe('«A che punto sono» e «Consegne» (T10)', () => {
    const progressRow = (values: Record<string, unknown>) =>
      SHEETS.progressNotes.columns.map((name) => values[name] ?? '')

    it('le note e il giorno della consegna escono sul sito e nella Riservata', () => {
      const sheets = demoSheets(start)
      sheets[SHEETS.progressNotes.name]?.push(
        progressRow({ impegno: 'IMP-0008', 'numero socio': '7', quando: '2026-10-20', cosa: 'Fatte le mappe.' }),
      )
      sheets[SHEETS.deliveries.name]?.push(['IMP-0008', '7', new Date('2026-10-30T10:00:00Z'), ''])
      const { run, snapshot, site } = setup([], sheets)
      expect(run().warnings).toEqual([])
      const shown = { progress: [{ on: '2026-10-20', text: 'Fatte le mappe.' }], deliveredOn: '2026-10-30' }
      expect(site()?.commitments.find((commitment) => commitment.id === 'IMP-0008')).toMatchObject(shown)
      expect(snapshot()?.commitments.find((commitment) => commitment.id === 'IMP-0008')).toMatchObject(shown)
    })

    it('una nota con un contatto non esce, «Salute» dice l’impegno e non il testo, e il resto si pubblica', () => {
      const sheets = demoSheets(start)
      sheets[SHEETS.progressNotes.name]?.push(
        progressRow({ impegno: 'IMP-0008', quando: '2026-10-20', cosa: 'Chiamami al 333 123 4567' }),
      )
      const { run, site, kv, health } = setup([], sheets)
      const report = run()
      expect(report.warnings).toHaveLength(1)
      expect(report.warnings[0]).toContain('IMP-0008')
      expect(String(health(HEALTH.content).nota)).not.toContain('333')
      expect(site()?.commitments.find((commitment) => commitment.id === 'IMP-0008')?.progress).toEqual([])
      expect([...kv.values.values()].join('\n')).not.toContain('333 123 4567')
    })

    it('un Foglio di prima di setupBussola, senza le due schede: il giro pubblica, senza note e senza avvisi', () => {
      const sheets = demoSheets(start)
      delete sheets[SHEETS.progressNotes.name]
      delete sheets[SHEETS.deliveries.name]
      const { run, site, snapshot } = setup([], sheets)
      expect(run().warnings).toEqual([])
      expect(site()?.commitments.length).toBeGreaterThan(0)
      for (const commitment of [...(site()?.commitments ?? []), ...(snapshot()?.commitments ?? [])])
        expect([commitment.progress, commitment.deliveredOn]).toEqual([[], null])
    })

    it('una scheda senza una colonna: l’avviso in «Salute», e il giro va avanti', () => {
      const sheets = demoSheets(start)
      sheets[SHEETS.deliveries.name] = [['impegno', 'numero socio', 'quando']]
      const { run, site } = setup([], sheets)
      const report = run()
      expect(report.warnings.join(' ')).toContain('«Consegne»: manca la colonna «confermata il».')
      expect(site()?.commitments.length).toBeGreaterThan(0)
    })
  })
})

describe('le chiusure del giro (T10, seconda parte)', () => {
  const TODAY = '2026-10-31'
  /** Cambia le celle di un impegno nella scheda «Impegni», per nome di colonna. */
  const edit = (sheets: Record<string, unknown[][]>, id: string, values: Record<string, unknown>) => {
    const [header = [], ...rows] = sheets[SHEETS.commitments.name] ?? []
    const row = rows.find((cells) => cells[header.indexOf('id')] === id) ?? []
    for (const [column, value] of Object.entries(values)) row[header.indexOf(column)] = value
  }
  /** IMP-0007 preso, IMP-0008 in corso e IMP-0006 consegnato, tutti della socia 5, receduta il 30/6. */
  const leaving = () => {
    const sheets = demoSheets(start)
    edit(sheets, 'IMP-0007', { 'incaricato (numero socio)': 5 })
    edit(sheets, 'IMP-0008', { 'incaricato (numero socio)': 5 })
    edit(sheets, 'IMP-0006', { stato: 'consegnato', 'incaricato (numero socio)': 5 })
    return sheets
  }
  const cells = (table: ReturnType<typeof setup>['table'], id: string) => {
    const row = table(SHEETS.commitments).rows.find((candidate) => candidate.get('id') === id)
    return [row?.get('stato'), row?.get('esito'), row?.get('chiuso il')]
  }

  it('il recesso chiude con «ritirato» i presi e gli in corso dell’incaricato; il consegnato resta, per chi verifica', () => {
    const { run, table, health, snapshot } = setup([], leaving(), demoSociSheets())
    const report = run()
    expect(cells(table, 'IMP-0007')).toEqual(['chiuso', 'ritirato', TODAY])
    expect(cells(table, 'IMP-0008')).toEqual(['chiuso', 'ritirato', TODAY])
    expect(cells(table, 'IMP-0006')).toEqual(['consegnato', '', ''])
    expect(report.warnings).toContain('«Impegni», IMP-0007: chiuso con «ritirato»: l’incaricato ha receduto.')
    expect(report.warnings).toContain('«Impegni», IMP-0008: chiuso con «ritirato»: l’incaricato ha receduto.')
    // Senza nomi: la riga per la segreteria dice solo l'impegno.
    expect(String(health(HEALTH.content).nota)).toContain('IMP-0007: chiuso con «ritirato»')
    expect(String(health(HEALTH.content).nota)).not.toMatch(/Esposito|Anna/)
    expect(snapshot()?.commitments.find((item) => item.id === 'IMP-0007')).toMatchObject({
      status: 'closed',
      outcome: 'withdrawn',
      closedOn: TODAY,
    })
    // Il giro dopo non lo dice più: è già chiuso.
    expect(run(new Date('2026-10-31T18:00:00Z')).warnings.join(' ')).not.toContain('l’incaricato ha receduto')
  })

  it.each([
    ['non è collegato', null],
    ['non si legge', {}],
  ])('col Foglio soci che %s non si chiude niente', (_, soci) => {
    const { run, table } = setup([], leaving(), soci)
    run()
    expect(cells(table, 'IMP-0007')).toEqual(['preso', '', ''])
    expect(cells(table, 'IMP-0008')).toEqual(['in corso', '', ''])
  })

  it('un impegno chiuso a mano senza «chiuso il» prende la data di oggi; con la data resta', () => {
    const sheets = demoSheets(start)
    edit(sheets, 'IMP-0010', { 'chiuso il': '2026-09-01' })
    const { run, table } = setup([], sheets)
    expect(run().warnings).toEqual([])
    expect(cells(table, 'IMP-0009')).toEqual(['chiuso', 'completato', TODAY])
    expect(cells(table, 'IMP-0010')).toEqual(['chiuso', 'ritirato', '2026-09-01'])
  })

  it('senza la colonna «chiuso il» un avviso solo, che dice di lanciare setupBussola, e il giro pubblica', () => {
    const sheets = demoSheets(start)
    const commitments = sheets[SHEETS.commitments.name] ?? []
    const at = (commitments[0] ?? []).indexOf('chiuso il')
    for (const row of commitments) row.splice(at, 1)
    const { run, site } = setup([], sheets)
    const report = run()
    expect(report.warnings.filter((warning) => warning.includes('«chiuso il»'))).toEqual([
      'In «Impegni» manca la colonna «chiuso il»: lancia setupBussola.',
    ])
    expect(site()?.commitments.length).toBeGreaterThan(0)
  })
})

describe('il giro dopo la pulizia (T8)', () => {
  const VECCHIA = new Date('2024-10-01T10:00:00Z')
  const dayAfter = new Date('2026-10-31T18:10:00Z')
  /** Una risposta letta due anni fa, e una di oggi: le righe di «Aggiornamenti» come le ha lasciate il giro. */
  const bench = () => {
    const test = setup([response({}, 'r-vecchia', VECCHIA.toISOString()), response({}, 'r-nuova')])
    test.run()
    const ids = () => test.table(SHEETS.updates).rows.map((row) => row.get('id risposta'))
    expect(ids()).toEqual(['r-vecchia', 'r-nuova'])
    return { ...test, ids }
  }

  it('una risposta di più di 24 mesi sparisce dal Modulo e dal Foglio, e il giro non la riscrive', () => {
    const { workbook, responses, run, ids } = bench()
    runCleanup({
      content: workbook,
      soci: memoryWorkbook({}),
      forms: {
        updates: {
          responses: () => [...responses],
          remove: (id) =>
            void responses.splice(
              responses.findIndex((candidate) => candidate.id === id),
              1,
            ),
        },
        meetings: null,
        commitments: null,
      },
      state: memoryState(),
      today: '2026-11-01',
      toCalendarDate: romeDate,
      enabled: true,
    })
    expect(ids()).toEqual(['r-nuova'])
    run(dayAfter)
    expect(ids()).toEqual(['r-nuova'])
    // Anche se nella scheda non resta niente, e il giro rilegge il Modulo da capo.
    workbook.deleteRows(SHEETS.updates.name, 1, 1)
    responses.splice(0)
    run(new Date('2026-10-31T18:20:00Z'))
    expect(ids()).toEqual([])
  })

  it('perché la risposta si toglie prima dal Modulo: senza la sua riga il giro la rilegge e la riscrive', () => {
    const { workbook, run, ids } = bench()
    workbook.deleteRows(SHEETS.updates.name, 1, 2)
    run(dayAfter)
    expect(ids()).toContain('r-vecchia')
  })
})

// Rammendo del 4/12/2026: il lavoro di ogni notte (closeUsage) scrive tre righe di «Salute» fra l'1 e le 2. Se una non
// si aggiorna da più di due notti, il giro la fa «da guardare», e il suo «ultimo controllo» resta quello vero.
describe('le righe della notte in «Salute»', () => {
  // L'ultima notte che ha girato: il 29/10/2026 alle 01:46 di Roma.
  const lastNight = new Date('2026-10-29T00:46:00Z')
  const later = (hours: number, minutes = 0) => new Date(lastNight.getTime() + (hours * 60 + minutes) * 60_000)
  const NIGHT: [string, string][] = [
    [HEALTH.usage, 'Il mese 2026-10 è aperto.'],
    [HEALTH.calendar, 'Uguale alla scheda «Scadenze».'],
    [HEALTH.exports, 'L’ultima è del 01/10/2026: 21 file.'],
  ]
  const STALE =
    'Il lavoro di ogni notte non aggiorna questa riga dal 29/10/2026: guarda in «Esecuzioni» le righe closeUsage.'

  /** Il lavoro di notte scrive le sue tre righe all'ora data, come in google.ts. */
  const night = (workbook: Workbook, at: Date, status: HealthRow['status'] = 'a posto') =>
    writeHealth(
      { workbook, now: at },
      NIGHT.map(([piece, note]) => ({ piece, status, note })),
    )

  /** Le tre righe: pezzo, stato, nota e l'ora dell'«ultimo controllo». */
  const nightRows = (fixture: ReturnType<typeof setup>) =>
    fixture
      .table(SHEETS.health)
      .rows.filter((row) => NIGHT.some(([piece]) => piece === row.get('pezzo')))
      .map((row) => [
        row.get('pezzo'),
        row.get('stato'),
        row.get('nota'),
        (row.get('ultimo controllo') as Date).getTime(),
      ])

  it('dopo più di 50 ore diventano «da guardare», con la nota, e il loro «ultimo controllo» resta quello della notte', () => {
    const fixture = setup()
    night(fixture.workbook, lastNight)
    fixture.run(later(50, 1))
    expect(nightRows(fixture)).toEqual(NIGHT.map(([piece]) => [piece, 'da guardare', STALE, lastNight.getTime()]))
  })

  it('fino a 50 ore restano come le ha scritte la notte', () => {
    const fixture = setup()
    night(fixture.workbook, lastNight)
    const written = nightRows(fixture)
    fixture.run(later(49))
    expect(nightRows(fixture)).toEqual(written)
    fixture.run(later(50))
    expect(nightRows(fixture)).toEqual(written)
  })

  it('una riga della notte «ferma» resta com’è, anche dopo più di 50 ore', () => {
    const fixture = setup()
    night(fixture.workbook, lastNight, 'ferma')
    const written = nightRows(fixture)
    fixture.run(later(60))
    expect(nightRows(fixture)).toEqual(written)
  })

  it('una riga della notte già «da guardare» prende la nota del giro, che manda in «Esecuzioni»', () => {
    const fixture = setup()
    night(fixture.workbook, lastNight, 'da guardare')
    fixture.run(later(50, 1))
    expect(nightRows(fixture)).toEqual(NIGHT.map(([piece]) => [piece, 'da guardare', STALE, lastNight.getTime()]))
  })

  it('quando il lavoro di notte torna a scriverle, tornano come le scrive lui', () => {
    const fixture = setup()
    night(fixture.workbook, lastNight)
    fixture.run(later(50, 1))
    night(fixture.workbook, later(72))
    fixture.run(later(72, 10))
    expect(nightRows(fixture)).toEqual(NIGHT.map(([piece, note]) => [piece, 'a posto', note, later(72).getTime()]))
  })
})

describe('il segno del giro e la riga «Giri del motore» (rammendo del 7/12/2026)', () => {
  const CLOUDFLARE = 'la scrittura su Cloudflare della Riservata e del sito'
  const MEMBERS = 'la scrittura su Cloudflare dei soci e degli ingressi'
  const HEALTH_STEP = 'la scrittura di «Salute»'
  const first = new Date('2026-10-31T17:50:00Z')
  const after = (minutes: number) => new Date(first.getTime() + minutes * 60_000)
  /** Un segno che tiene solo l'elenco dei passi, per le prove che guardano l'ordine. */
  const listed = (steps: string[]): CycleDeps['trace'] => ({
    mark: (step) => void steps.push(step),
    healthRow: () => ({ piece: CYCLES_PIECE, status: 'a posto', note: '' }),
  })

  /**
   * Un giro col suo segno nelle proprietà della prova, come lo tiene la colla (google.ts, runPublication): l'attesa del
   * turno, la raccolta dei segni di prima, l'errore che lo ferma, la chiusura.
   */
  function traced(sheets = demoSheets(start), extra: Partial<CycleDeps> = {}) {
    let current: CycleTrace | undefined
    let count = 0
    const fixture = setup([response()], sheets, demoSociSheets(), {
      ...extra,
      trace: {
        mark: (step) => current?.mark(step),
        healthRow: (now, toLocalTime) => {
          if (!current) throw new Error('la prova ha chiesto la riga senza un giro')
          return current.healthRow(now, toLocalTime)
        },
      },
    })
    const run = (now: Date) => {
      const trace = openTrace({
        store: fixture.state,
        started: now.getTime(),
        id: `giro${++count}`,
        now: () => now.getTime(),
        log: () => undefined,
        expected: (error) => error instanceof ContentError,
      })
      current = trace
      trace.mark('l’attesa del turno')
      trace.collect(now.getTime())
      try {
        return fixture.run(now)
      } catch (error) {
        trace.failed(error)
        throw error
      } finally {
        trace.close()
      }
    }
    const signs = () => [...fixture.state.values.keys()].filter((name) => name.startsWith(OPEN_PREFIX))
    /** Il segno di un giro di prima che non è arrivato in fondo, com'è nelle proprietà. */
    const leave = (started: Date, step: string) =>
      fixture.state.set(`${OPEN_PREFIX}${started.getTime()}:prima`, JSON.stringify({ step, at: started.getTime() }))
    return { ...fixture, run, signs, leave }
  }

  it('dice ogni passo mentre lo comincia, in ordine', () => {
    const steps: string[] = []
    const { run } = setup([response()], demoSheets(start), demoSociSheets(), { trace: listed(steps) })
    run()
    expect(steps).toEqual([
      'la lettura di «Salute» e dei gruppi',
      'le risposte del Modulo «Aggiorna il cantiere»',
      'gli incontri e le risposte del Modulo «Prossimo incontro»',
      'la lettura di persone, impostazioni, cantieri e impegni',
      'le risposte del Modulo «Proponi un impegno»',
      'i link precompilati dei Moduli',
      'la lettura del Foglio soci',
      'la chiusura degli impegni e l’elenco del Modulo «Proponi un impegno»',
      'la lettura delle altre schede del Foglio contenuti',
      CLOUDFLARE,
      MEMBERS,
      HEALTH_STEP,
    ])
  })

  it('senza i Moduli e senza il Foglio soci salta i loro passi', () => {
    const steps: string[] = []
    const { run } = setup([], demoSheets(start), null, {
      form: null,
      meetingForm: null,
      commitmentForm: null,
      trace: listed(steps),
    })
    run()
    expect(steps).toEqual([
      'la lettura di «Salute» e dei gruppi',
      'gli incontri e le risposte del Modulo «Prossimo incontro»',
      'la lettura di persone, impostazioni, cantieri e impegni',
      'la chiusura degli impegni e l’elenco del Modulo «Proponi un impegno»',
      'la lettura delle altre schede del Foglio contenuti',
      CLOUDFLARE,
      HEALTH_STEP,
    ])
  })

  it('mentre scrive su Cloudflare il segno dice quel passo, e mentre scrive «Salute» dice quello', () => {
    const steps: string[] = []
    const fixture = setup([response()], demoSheets(start), demoSociSheets(), { trace: listed(steps) })
    const last = () => steps[steps.length - 1] ?? 'nessun passo'
    const during = new Map<string, Set<string>>()
    const seen = (what: string) => during.set(what, (during.get(what) ?? new Set()).add(last()))
    const { put } = fixture.kv
    fixture.kv.put = (key, value, options) => {
      seen(key)
      put(key, value, options)
    }
    const { appendRow, setCell } = fixture.workbook
    fixture.workbook.appendRow = (sheet, values) => {
      if (sheet === SHEETS.health.name) seen('«Salute»')
      appendRow(sheet, values)
    }
    fixture.workbook.setCell = (sheet, row, column, value) => {
      if (sheet === SHEETS.health.name) seen('«Salute»')
      setCell(sheet, row, column, value)
    }
    fixture.run()
    fixture.run(after(10))
    const at = (what: string) => [...(during.get(what) ?? [])]
    expect(at(RESERVED_KEY)).toEqual([CLOUDFLARE])
    expect(at(SITE_KEY)).toEqual([CLOUDFLARE])
    expect(at(MEMBERS_KEY)).toEqual([MEMBERS])
    expect(at(ENTRY_KEY)).toEqual([MEMBERS])
    expect(at(LINKS_KEY)).toEqual([MEMBERS])
    expect(at('«Salute»')).toEqual([HEALTH_STEP])
    // Nessuna scrittura su Cloudflare fuori dai due passi che la dicono.
    expect(new Set([...during.values()].flatMap((set) => [...set]))).toEqual(
      new Set([CLOUDFLARE, MEMBERS, HEALTH_STEP]),
    )
  })

  it('un giro che arriva in fondo non lascia segni, e la riga è a posto', () => {
    const { run, signs, health, state } = traced()
    run(first)
    expect(signs()).toEqual([])
    expect(state.get(UNFINISHED_KEY)).toBeNull()
    expect(health(CYCLES_PIECE)).toMatchObject({ stato: 'a posto', nota: '' })
  })

  it('un giro morto mentre scriveva su Cloudflare: il giro dopo lo dice, per un giorno; poi lo ricorda per 7', () => {
    const { run, signs, health, kv, state } = traced()
    // Ciò che c'è nelle proprietà nel momento in cui Cloudflare smette di rispondere: se l'esecuzione muore lì, niente
    // di ciò che il giro fa dopo esiste. La fotografia è quel momento.
    let photo: Map<string, string> | undefined
    const { put } = kv
    kv.put = (key, value, options) => {
      photo ??= new Map(state.values)
      put(key, value, options)
    }
    run(first)
    kv.put = put
    state.values.clear()
    for (const [name, value] of photo ?? []) state.values.set(name, value)
    expect(signs()).toHaveLength(1)

    // Il giro dei dieci minuti dopo.
    run(after(10))
    expect(signs()).toEqual([])
    expect(health(CYCLES_PIECE)).toMatchObject({
      stato: 'da guardare',
      nota:
        `Il giro del 31/10/2026 alle 18:50:00 è rimasto a metà: l’ultimo passo cominciato è ${CLOUDFLARE}, alle ` +
        '18:50:00. Negli ultimi 7 giorni è l’unico. Cosa guardare: istruzioni «Il motore della Bussola», «Un giro è ' +
        'rimasto a metà».',
    })
    // Resta gialla per un giorno da quando il giro dopo l'ha trovato; passato il giorno torna a posto da sé e ricorda.
    run(after(24 * 60 + 10))
    expect(health(CYCLES_PIECE).stato).toBe('da guardare')
    run(after(24 * 60 + 20))
    expect(health(CYCLES_PIECE)).toMatchObject({
      stato: 'a posto',
      nota:
        `Nessun giro rimasto a metà nell’ultimo giorno. L’ultimo è del 31/10/2026 alle 18:50:00, durante ` +
        `${CLOUDFLARE}. Negli ultimi 7 giorni: 1.`,
    })
    run(after(7 * 24 * 60 + 10))
    expect(String(health(CYCLES_PIECE).nota)).toContain('Negli ultimi 7 giorni: 1.')
    run(after(7 * 24 * 60 + 20))
    expect(health(CYCLES_PIECE)).toMatchObject({ stato: 'a posto', nota: '' })
    expect(state.get(UNFINISHED_KEY)).toBe('[]')
  })

  it('un giro fermato da un errore scrive lo stesso la riga, e il giro dopo dice dove si è fermato', () => {
    const { run, signs, health, failNext } = traced()
    failNext.add(SHEETS.updates.name)
    expect(() => run(first)).toThrow('Service Spreadsheets failed')
    expect(health(HEALTH.reserved).stato).toBe('ferma')
    // La riga dei giri c'è anche in questo «Salute» scritto di corsa; di sé il giro non dice ancora niente.
    expect(health(CYCLES_PIECE)).toMatchObject({ stato: 'a posto', nota: '' })
    expect(signs()).toHaveLength(1)

    run(after(10))
    expect(signs()).toEqual([])
    expect(health(CYCLES_PIECE)).toMatchObject({
      stato: 'da guardare',
      nota:
        'Il giro del 31/10/2026 alle 18:50:00 si è fermato con un errore durante le risposte del Modulo «Aggiorna il ' +
        'cantiere»: Service Spreadsheets failed while accessing document. Negli ultimi 7 giorni è l’unico. Cosa ' +
        'guardare: istruzioni «Il motore della Bussola», «Un giro è rimasto a metà».',
    })
  })

  it('con un contenuto sbagliato il giro si ferma di proposito, e la riga dei giri si scrive lo stesso', () => {
    const sheets = demoSheets(start)
    delete sheets[SHEETS.deadlines.name]
    const { run, signs, health, leave } = traced(sheets)
    leave(after(-10), CLOUDFLARE)
    expect(() => run(first)).toThrow(ContentError)
    expect(health(HEALTH.content).stato).toBe('ferma')
    expect(health(CYCLES_PIECE)).toMatchObject({ stato: 'da guardare' })
    expect(String(health(CYCLES_PIECE).nota)).toContain(`l’ultimo passo cominciato è ${CLOUDFLARE}`)
    // Il giro fermato di proposito non lascia il suo segno, e quello di prima è raccolto.
    expect(signs()).toEqual([])
  })

  it('se un Modulo non dà il link la pubblicazione è ferma, ma la riga dei giri si scrive, col suo passo', () => {
    const steps: string[] = []
    const broken: Partial<CycleDeps> = {
      form: {
        responsesSince: () => [],
        prefill: () => {
          throw new Error('Il Modulo è cambiato: manca la domanda.')
        },
      },
    }
    const bench = traced(demoSheets(start), broken)
    bench.leave(after(-10), CLOUDFLARE)
    bench.run(first)
    expect(bench.health(HEALTH.form).stato).toBe('ferma')
    expect(bench.health(CYCLES_PIECE)).toMatchObject({ stato: 'da guardare' })

    // «Salute» si scrive sotto il suo passo, non sotto quello dei link.
    const fixture = setup([], demoSheets(start), null, { ...broken, trace: listed(steps) })
    const during = new Set<string>()
    const { appendRow, setCell } = fixture.workbook
    fixture.workbook.appendRow = (sheet, values) => {
      if (sheet === SHEETS.health.name) during.add(steps[steps.length - 1] ?? 'nessun passo')
      appendRow(sheet, values)
    }
    fixture.workbook.setCell = (sheet, row, column, value) => {
      if (sheet === SHEETS.health.name) during.add(steps[steps.length - 1] ?? 'nessun passo')
      setCell(sheet, row, column, value)
    }
    fixture.run()
    expect([...during]).toEqual([HEALTH_STEP])
  })

  it('senza il segno il giro va come prima, e la riga non c’è', () => {
    const { run, health } = setup([response()])
    run()
    expect(health(CYCLES_PIECE).stato).toBeUndefined()
  })
})
