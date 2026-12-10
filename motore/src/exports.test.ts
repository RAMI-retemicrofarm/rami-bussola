import {
  ENTRY_KEY,
  LINKS_KEY,
  MEMBERS_KEY,
  parseReservedSnapshot,
  parseSiteSnapshot,
  RESERVED_KEY,
  romeDate,
  romeDateTime,
  SITE_KEY,
  type CalendarDate,
} from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { SHEETS, type SheetSpec } from './content.ts'
import { runCycle } from './cycle.ts'
import {
  DEMO_CODES,
  DEMO_COMMITMENT_FORM_URL,
  DEMO_EMAILS,
  DEMO_MEETING_PREFILL_URL,
  DEMO_PREFILL_URL,
  demoSheets,
} from './demo.ts'
import { demoSociSheets } from './demo-soci.ts'
import {
  csvText,
  EXPORT_STATE_KEY,
  exportedColumns,
  exportFiles,
  foldersToTrash,
  readExportState,
  runExports,
  type ExportDeps,
  type ExportFile,
  type ExportStore,
} from './exports.ts'
import { MEETING_FORM } from './form.ts'
import { memoryCommitmentForm, memoryForm, memoryKv, memoryState, memoryWorkbook } from './memory.ts'
import { SOCI_SHEETS } from './members.ts'
import { NOT_APPLIED } from './updates.ts'

const NOW = new Date('2026-12-01T00:30:00Z')
const TODAY = '2026-12-01'

/** La cartella «Esportazioni» in memoria: le cartelle del mese coi loro file, e ciò che è finito nel cestino. */
function memoryStore() {
  const folders = new Map<string, Map<string, ExportFile>>()
  const trashed: string[] = []
  const calls: string[] = []
  const store: ExportStore = {
    folders: () => [...folders.keys()],
    create(name) {
      calls.push(`crea ${name}`)
      folders.set(name, new Map())
    },
    files: (folder) => [...(folders.get(folder)?.keys() ?? [])],
    write(folder, file) {
      calls.push(`scrive ${file.name}`)
      folders.get(folder)?.set(file.name, file)
    },
    rename(folder, name) {
      calls.push(`rinomina ${folder} in ${name}`)
      const files = folders.get(folder)
      folders.delete(folder)
      if (files) folders.set(name, files)
    },
    trash(folder) {
      folders.delete(folder)
      trashed.push(folder)
    },
  }
  return { store, folders, trashed, calls }
}

const spec = (name: string) => Object.values(SHEETS).find((sheet) => sheet.name === name) as SheetSpec
const addRow = (sheets: Record<string, unknown[][]>, sheet: SheetSpec, cells: Record<string, unknown>) =>
  (sheets[sheet.name] ??= [[...sheet.columns]]).push(sheet.columns.map((column) => cells[column] ?? ''))

/** I Fogli di prova con le istantanee pubblicate davvero dal giro, e nel KV anche ciò che non si esporta. */
function setup(change: (sheets: Record<string, unknown[][]>) => void = () => undefined) {
  const sheets = demoSheets(NOW)
  const content = memoryWorkbook(sheets)
  const kv = memoryKv()
  runCycle({
    workbook: content,
    soci: memoryWorkbook(demoSociSheets()),
    form: memoryForm([], DEMO_PREFILL_URL),
    meetingForm: memoryForm([], DEMO_MEETING_PREFILL_URL, MEETING_FORM),
    commitmentForm: memoryCommitmentForm([], DEMO_COMMITMENT_FORM_URL),
    kv,
    state: memoryState(),
    scope: 'ns456',
    sha256Hex: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    randomKey: () => 'chiave',
    now: NOW,
  })
  // I cambi arrivano dopo la pubblicazione: qui interessa cosa ne fa l'esportazione.
  change(sheets)
  const reads: string[] = []
  const state = memoryState()
  const memory = memoryStore()
  let left = Infinity
  const deps = (today: CalendarDate = TODAY): ExportDeps => ({
    content,
    kv: {
      get(key) {
        reads.push(key)
        return kv.get(key)
      },
    },
    store: memory.store,
    state,
    today,
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    hasTime: () => left-- > 0,
  })
  const files = () => exportFiles(deps())
  const file = (name: string) => {
    const found = files().find((candidate) => candidate.name === name)
    if (!found)
      throw new Error(
        `Manca ${name}: ci sono ${files()
          .map((candidate) => candidate.name)
          .join(', ')}`,
      )
    return found.content
  }
  return {
    sheets,
    kv,
    reads,
    state,
    ...memory,
    deps,
    files,
    file,
    run: (today?: CalendarDate) => runExports(deps(today)),
    stopAfter: (writes: number) => void (left = writes),
  }
}

describe('csvText', () => {
  it('virgole, virgolette e a capo dentro le virgolette; una riga per riga, con CRLF', () => {
    expect(
      csvText([
        ['id', 'testo'],
        ['1', 'a, b'],
        ['2', 'disse «sì» e "no"'],
        ['3', 'prima\nseconda'],
        ['4', ' spazi '],
        ['5', ''],
      ]),
    ).toBe('id,testo\r\n1,"a, b"\r\n2,"disse «sì» e ""no"""\r\n3,"prima\nseconda"\r\n4," spazi "\r\n5,\r\n')
  })

  it('un testo che un foglio di calcolo prenderebbe per una formula ha l’apostrofo davanti', () => {
    expect(csvText([['=1+1', '+39', '-2+3', '@rami', '\t=1', 'a=b', '-', '-2', '-2.5']])).toBe(
      "'=1+1,'+39,'-2+3,'@rami,\"'\t=1\",a=b,-,-2,-2.5\r\n",
    )
  })
})

describe('le schede in CSV', () => {
  it('un CSV per scheda del Foglio contenuti, tranne «Salute» e «Controlli a mano», che sono lo stato della Bussola', () => {
    const { files } = setup((sheets) => {
      // Le schede nate con T10, che nei Fogli di prova non ci sono.
      for (const sheet of Object.values(SHEETS)) sheets[sheet.name] ??= [[...sheet.columns]]
    })
    const csv = files()
      .map((file) => file.name)
      .filter((name) => name.endsWith('.csv'))
    const expected = Object.values(SHEETS)
      .filter((sheet) => sheet !== SHEETS.health && sheet !== SHEETS.manualChecks)
      .map((sheet) => `${sheet.name}.csv`)
    expect(csv).toEqual(expected)
    expect(csv).toHaveLength(21)
  })

  it('le colonne che escono, scheda per scheda: una colonna nuova non esce da sola', () => {
    expect(
      Object.fromEntries(exportedColumns().map(({ sheet, columns }) => [sheet.name, columns.join(' · ')])),
    ).toEqual({
      GdL: 'id · nome · missione · come si partecipa · dove e quando · link della chat · chat aperta ai soci',
      Cantieri:
        'id · GdL · titolo · stato · ultima novità · prossimo passo · scadenza · serve aiuto · aggiornato il · chiuso il · esito',
      Aggiornamenti:
        'id risposta · ora · gruppo · cantiere · a che punto è · cosa è successo · prossimo passo · per quando · serve aiuto · esito del controllo',
      Scadenze: 'id · cosa · tipo · data · chi segue (ruolo) · fatta il · visibile ai soci',
      Delibere: 'id · data · organo · oggetto · link al verbale · ratificata il',
      Questioni: 'id · cosa · da quando · chi (ruolo) · stato',
      Budget: 'voce · previsto · speso · aggiornato il',
      'Persone della Riservata': 'id · numero socio · ruoli · GdL',
      Misure: 'obiettivo · quando · prima · dopo · variazione · nota',
      Referenti: 'GdL · numero socio · nome da mostrare · ruolo · consenso dal',
      Incontri:
        'GdL · data e ora · link Meet · visibile ai soci · ora della risposta · id risposta · esito del controllo',
      Link: 'titolo · link · chi lo può aprire · GdL',
      'Primo giorno': 'titolo · testo · link',
      Impegni:
        'id · anno · titolo · cosa si fa · cantiere o GdL · giornate · fino a quando · tipo · consegne · chi verifica (numero socio) · retribuzione · compenso · compenso visibile ai soci · proposto da (numero socio) · proposto il · delibera del Coordinamento il · ratifica del Direttivo il · come si lascia · come si revoca · stato · esito · motivo del respingimento · incaricato (numero socio) · ruolo di chi lo prende · sostituto (numero socio) · note · chiuso il',
      'Proposte di impegno':
        'id risposta · ora · impegno · cosa si fa · cantiere o GdL · giornate · fino a quando · tipo · consegne · chi verifica · retribuzione · compenso · compenso visibile ai soci · proposto da · come si lascia · come si revoca · esito del controllo',
      Candidature: 'impegno · numero socio · quando',
      'Richieste GdL': 'GdL · numero socio · quando',
      'A che punto sono': 'impegno · numero socio · quando · cosa',
      Consegne: 'impegno · numero socio · quando · confermata il',
      Uso: 'mese · area · persone distinte · su quante · richieste',
      Impostazioni: 'voce · valore',
    })
  })

  it('le date escono come AAAA-MM-GG, con l’ora di Roma se c’è; i numeri e i sì com’è nel Foglio', () => {
    const { file } = setup((sheets) => {
      sheets[SHEETS.commitments.name] = [[...SHEETS.commitments.columns]]
      addRow(sheets, SHEETS.commitments, {
        id: 'IMP-9',
        titolo: 'La guida',
        giornate: 2.5,
        'fino a quando': new Date('2027-03-30T22:00:00Z'),
        'compenso visibile ai soci': true,
        'proposto il': new Date('2026-11-01T17:45:00Z'),
      })
    })
    const [, row = ''] = file('Impegni.csv').split('\r\n')
    expect(row).toContain('IMP-9,')
    expect(row).toContain(',2.5,2027-03-31,')
    expect(row).toContain(',sì,')
    expect(row).toContain(',2026-11-01T18:45,')
  })

  it('una colonna spostata o in più nel Foglio non cambia niente: le colonne si trovano per nome', () => {
    const { file } = setup((sheets) => {
      sheets[SHEETS.links.name] = [
        ['telefono', 'GdL', 'link', 'titolo', 'chi lo può aprire'],
        ['333 1234567', 'GDL-orti', 'https://example.org/a', 'La guida', 'soci'],
      ]
    })
    expect(file('Link.csv')).toBe(
      'titolo,link,chi lo può aprire,GdL\r\nLa guida,https://example.org/a,soci,GDL-orti\r\n',
    )
  })

  it('una scheda che manca non si esporta; una colonna che manca esce senza', () => {
    const { files, file } = setup((sheets) => {
      delete sheets[SHEETS.joinRequests.name]
      sheets[SHEETS.budget.name] = [
        ['voce', 'speso'],
        ['Semi', 12],
      ]
    })
    expect(files().map(({ name }) => name)).not.toContain('Richieste GdL.csv')
    expect(file('Budget.csv')).toBe('voce,speso\r\nSemi,12\r\n')
  })
})

describe('i dati delle persone', () => {
  it('il nome di un referente esce solo col consenso, da oggi in poi; il numero socio sempre, la mail mai', () => {
    const { file } = setup((sheets) => {
      sheets[SHEETS.referents.name] = [[...SHEETS.referents.columns]]
      const referent = (nome: string, consenso: unknown) =>
        addRow(sheets, SHEETS.referents, {
          GdL: 'GDL-orti',
          'numero socio': 12,
          'nome da mostrare': nome,
          ruolo: 'referente',
          'consenso dal': consenso,
          'mail per la Riservata': 'qualcuno@example.org',
        })
      referent('Ada Consenso', '2026-11-30')
      referent('Bea Senza', '')
      referent('Carla Domani', '2026-12-02')
      referent('Dina Illeggibile', 'sì')
      referent('Elsa Oggi', '2026-12-01')
    })
    expect(file('Referenti.csv')).toBe(
      'GdL,numero socio,nome da mostrare,ruolo,consenso dal\r\n' +
        'GDL-orti,12,Ada Consenso,referente,2026-11-30\r\n' +
        'GDL-orti,12,,referente,\r\n' +
        'GDL-orti,12,,referente,2026-12-02\r\n' +
        'GDL-orti,12,,referente,sì\r\n' +
        'GDL-orti,12,Elsa Oggi,referente,2026-12-01\r\n',
    )
    const markdown = file('GDL-orti.md')
    expect(markdown).toContain(
      '- Ada Consenso, referente\n- referente\n- referente\n- referente\n- Elsa Oggi, referente\n',
    )
    expect(markdown).not.toMatch(/Bea|Carla|Dina|qualcuno/)
  })

  it('dove ci vuole un numero socio, un nome scritto a mano non esce', () => {
    const { file } = setup((sheets) => {
      addRow(sheets, SHEETS.commitments, {
        id: 'IMP-9',
        'incaricato (numero socio)': 'Giulia Verdi',
        'sostituto (numero socio)': 47,
        'chi verifica (numero socio)': 'A-12',
        'proposto da (numero socio)': 'giulia@example.org',
      })
      addRow(sheets, SHEETS.commitmentResponses, {
        'id risposta': 'r-9',
        'chi verifica': 'Paolo',
        'proposto da': 'socio 12',
        'proposto da (nome)': 'Nome',
        'proposto da (cognome)': 'Cognome',
        'proposto da (mail)': 'mail@example.org',
      })
      addRow(sheets, SHEETS.joinRequests, { GdL: 'GDL-orti', 'numero socio': 'Lia-Prova', quando: NOW })
    })
    const commitment = file('Impegni.csv')
      .split('\r\n')
      .find((line) => line.startsWith('IMP-9,'))
    expect(commitment).toContain('A-12')
    expect(commitment).toContain(',47,')
    expect(commitment?.match(/\[nome tolto\]/g)).toHaveLength(2)
    expect(commitment).not.toMatch(/Giulia|@/)
    expect(file('Proposte di impegno.csv')).not.toMatch(/Paolo|Nome|Cognome|@|socio 12/)
    expect(file('Richieste GdL.csv')).not.toContain('Lia')
  })

  it.each([
    { sheet: SHEETS.people, column: 'numero socio' },
    { sheet: SHEETS.referents, column: 'numero socio' },
    { sheet: SHEETS.applications, column: 'numero socio' },
    { sheet: SHEETS.joinRequests, column: 'numero socio' },
    { sheet: SHEETS.progressNotes, column: 'numero socio' },
    { sheet: SHEETS.deliveries, column: 'numero socio' },
    { sheet: SHEETS.commitments, column: 'chi verifica (numero socio)' },
    { sheet: SHEETS.commitments, column: 'proposto da (numero socio)' },
    { sheet: SHEETS.commitments, column: 'incaricato (numero socio)' },
    { sheet: SHEETS.commitments, column: 'sostituto (numero socio)' },
    { sheet: SHEETS.commitmentResponses, column: 'chi verifica' },
    { sheet: SHEETS.commitmentResponses, column: 'proposto da' },
  ])('$sheet.name, «$column»: esce il numero, un nome no', ({ sheet, column }) => {
    const cells = (value: unknown) => {
      const { file } = setup((sheets) => {
        sheets[sheet.name] = [[...sheet.columns]]
        addRow(sheets, sheet, { [column]: value })
      })
      return file(`${sheet.name}.csv`)
    }
    expect(cells(47)).toContain('47')
    expect(cells('A-12')).toContain('A-12')
    expect(cells('Giulia Verdi')).toContain('[nome tolto]')
    expect(cells('Giulia Verdi')).not.toContain('Giulia')
  })

  it('una mail o un telefono in un testo libero diventano «[mail tolta]» e «[numero tolto]»; link e id restano', () => {
    const { file } = setup((sheets) => {
      addRow(sheets, SHEETS.updates, {
        'id risposta': '2_ABaOnudc_123456789012',
        ora: NOW,
        'cosa è successo': 'Scrivi a ada@example.org o chiama il 333 123 4567',
        'esito del controllo': 'da controllare: c’è una mail',
      })
      addRow(sheets, SHEETS.links, {
        titolo: 'Zoom',
        link: 'https://zoom.us/j/12345678901',
        'chi lo può aprire': 'soci',
      })
      addRow(sheets, SHEETS.links, { titolo: 'Mail', link: 'mailto:ada@example.org', 'chi lo può aprire': 'soci' })
      addRow(sheets, SHEETS.budget, { voce: 'Semi', previsto: 3331234567 })
    })
    expect(file('Aggiornamenti.csv')).toContain(
      '2_ABaOnudc_123456789012,2026-12-01T01:30,,,,Scrivi a [mail tolta] o chiama il [numero tolto],',
    )
    expect(file('Link.csv')).toContain('Zoom,https://zoom.us/j/12345678901,')
    expect(file('Link.csv')).toContain('Mail,[mail tolta],')
    expect(file('Budget.csv')).toContain('Semi,[numero tolto],')
  })

  it.each([
    { sheet: SHEETS.deadlines, column: 'chi segue (ruolo)', role: 'il tesoriere', named: 'Anna Neri' },
    { sheet: SHEETS.issues, column: 'chi (ruolo)', role: 'una persona di Struttura', named: 'la referente Anna' },
    {
      sheet: SHEETS.commitments,
      column: 'ruolo di chi lo prende',
      role: 'una persona di Orti e Suoli',
      named: 'una socia (Anna Neri)',
    },
    { sheet: SHEETS.referents, column: 'ruolo', role: 'referente di Orti e Suoli', named: 'Anna referente' },
    { sheet: SHEETS.referents, column: 'ruolo', role: 'co-referente', named: 'referente Anna' },
  ])(
    '$sheet.name, «$column»: esce «$role», e «$named» no, con la regola del sito',
    ({ sheet, column, role, named }) => {
      const csv = (value: string) => {
        const { file } = setup((sheets) => {
          sheets[sheet.name] = [[...sheet.columns]]
          addRow(sheets, sheet, { id: 'X-1', GdL: 'GDL-orti', [column]: value })
        })
        return file(`${sheet.name}.csv`)
      }
      expect(csv(role)).toContain(role)
      expect(csv(named)).toContain('[nome tolto]')
      expect(csv(named)).not.toContain('Anna')
    },
  )

  it('una riga di «GdL» senza id non è un gruppo: il suo nome non vale nei ruoli, come sul sito', () => {
    const { file } = setup((sheets) => {
      addRow(sheets, SHEETS.groups, { nome: 'Anna Neri' })
      sheets[SHEETS.deadlines.name] = [[...SHEETS.deadlines.columns]]
      addRow(sheets, SHEETS.deadlines, { id: 'SCA-0099', 'chi segue (ruolo)': 'la referente Anna' })
    })
    expect(file(`${SHEETS.deadlines.name}.csv`)).toContain('[nome tolto]')
    expect(file(`${SHEETS.deadlines.name}.csv`)).not.toContain('Anna')
  })

  it('in «ruoli» di «Persone della Riservata» escono i ruoli che il sito conosce, un nome no', () => {
    const csv = (roles: string) => {
      const { file } = setup((sheets) => {
        sheets[SHEETS.people.name] = [[...SHEETS.people.columns]]
        addRow(sheets, SHEETS.people, { 'numero socio': 12, ruoli: roles, GdL: 'GDL-orti' })
      })
      return file(`${SHEETS.people.name}.csv`)
    }
    expect(csv('Direttivo; cura della Bussola')).toContain('12,Direttivo; cura della Bussola,GDL-orti')
    expect(csv('direttivo · Segreteria')).toContain('12,direttivo · Segreteria,GDL-orti')
    expect(csv('')).toContain('12,,GDL-orti')
    // «constructor» non è un ruolo, anche se ogni oggetto ce l'ha.
    for (const named of ['Anna Neri', 'Direttivo, Anna', 'direttivo · Anna', 'constructor']) {
      expect(csv(named), named).toContain('12,[nome tolto],GDL-orti')
      expect(csv(named), named).not.toContain('Anna')
    }
  })

  it('ogni scheda si legge una volta sola, e «GdL» una in più per i nomi: su Google una lettura costa', () => {
    const { deps } = setup()
    const read: string[] = []
    const values = deps().content.values
    exportFiles({ ...deps(), content: { values: (name) => (read.push(name), values(name)) } })
    expect(read.filter((name) => name === SHEETS.groups.name)).toHaveLength(2)
    expect(read).toHaveLength(exportedColumns().length + 1)
  })

  it('il ruolo di un referente con un nome dentro non esce nemmeno nel Markdown del GdL', () => {
    const { file } = setup((sheets) => {
      sheets[SHEETS.referents.name] = [[...SHEETS.referents.columns]]
      addRow(sheets, SHEETS.referents, {
        GdL: 'GDL-orti',
        'nome da mostrare': 'Gino Rossi',
        ruolo: 'Gino referente',
      })
    })
    expect(file('GDL-orti.md')).toContain('## Referenti\n\n- \\[nome tolto\\]\n')
    expect(file('GDL-orti.md')).not.toContain('Gino')
  })

  it('un referente senza ruolo resta senza: nel Markdown è «referente», come sul sito', () => {
    const { file } = setup((sheets) => {
      sheets[SHEETS.referents.name] = [[...SHEETS.referents.columns]]
      addRow(sheets, SHEETS.referents, { GdL: 'GDL-orti', 'numero socio': 12 })
    })
    expect(file('Referenti.csv')).toContain('GDL-orti,12,,,\r\n')
    expect(file('GDL-orti.md')).toContain('## Referenti\n\n- referente\n')
  })

  it('il nome di un GdL passa lo stesso filtro nel CSV, nel suo Markdown e in quello dei suoi cantieri', () => {
    const { file } = setup((sheets) => {
      addRow(sheets, SHEETS.groups, { id: 'GDL-prova', nome: 'Orti, ada@example.org' })
      addRow(sheets, SHEETS.projects, { id: 'CAN-0099', GdL: 'GDL-prova', titolo: 'Il catalogo' })
    })
    expect(file('GdL.csv')).toContain('GDL-prova,"Orti, [mail tolta]"')
    expect(file('GDL-prova.md')).toContain('# Orti, \\[mail tolta\\]\n')
    expect(file('CAN-0099.md')).toContain('- GdL: [Orti, \\[mail tolta\\]](GDL-prova.md)\n')
    for (const name of ['GDL-prova.md', 'CAN-0099.md']) expect(file(name)).not.toContain('ada@')
  })

  it('nei file non c’è nessun contatto, nessun codice di gruppo e nessuna impronta di mail', () => {
    const { files } = setup()
    const all = files()
      .map((file) => file.content)
      .join('\n')
    for (const email of Object.values(DEMO_EMAILS)) expect(all).not.toContain(email)
    for (const code of Object.values(DEMO_CODES)) expect(all).not.toContain(code)
    for (const email of Object.values(DEMO_EMAILS))
      expect(all).not.toContain(createHash('sha256').update(email, 'utf8').digest('hex'))
    expect(all).not.toMatch(/[0-9a-f]{64}/)
  })
})

describe('ciò che non si esporta: il Foglio soci, l’elenco degli ingressi, le impronte dei link', () => {
  it('si leggono solo le due istantanee del sito e della Riservata', () => {
    const { files, reads, kv } = setup()
    for (const key of [SITE_KEY, RESERVED_KEY, ENTRY_KEY, LINKS_KEY, MEMBERS_KEY])
      expect(kv.values.has(key), `${key} è in KV`).toBe(true)
    const names = files().map((file) => file.name)
    expect(reads).toEqual([SITE_KEY, RESERVED_KEY])
    expect(names.filter((name) => name.endsWith('.json'))).toEqual(['sito.json', 'riservata.json'])
  })

  it('nei nomi dei file non c’è nessuna scheda del Foglio soci', () => {
    const names = setup()
      .files()
      .map((file) => file.name)
    for (const sheet of Object.values(SOCI_SHEETS)) expect(names).not.toContain(`${sheet.name}.csv`)
  })

  it('nel testo dei file non c’è niente dell’anagrafica, dei pagamenti, degli ingressi e dei link', () => {
    const link = 'f'.repeat(64)
    const { files, kv } = setup()
    const entry = JSON.parse(kv.values.get(ENTRY_KEY) ?? '{}') as { members: { until: string }[] }
    expect(entry.members.length).toBeGreaterThan(0)
    kv.values.set(LINKS_KEY, JSON.stringify({ version: 1, links: [{ fingerprint: link, memberNumber: '1' }] }))
    const all = files()
      .map((file) => file.content)
      .join('\n')
    expect(all).not.toContain(link)
    expect(all).not.toContain('"linkVersion"')
    const soci = demoSociSheets()
    for (const [numero, cognome, nome, mail] of (soci[SOCI_SHEETS.members.name] ?? []).slice(1) as string[][]) {
      expect(all, `il socio ${numero}`).not.toContain(`${nome} ${cognome}`)
      if (mail) expect(all).not.toContain(mail)
    }
    for (const [id] of (soci[SOCI_SHEETS.payments.name] ?? []).slice(1) as string[][]) expect(all).not.toContain(id)
  })

  it('un foglio in più nel Foglio contenuti, fatto a mano, non esce', () => {
    const { files } = setup((sheets) => {
      sheets['Soci'] = [
        ['numero', 'cognome'],
        [1, 'Abate'],
      ]
      sheets['Rubrica'] = [
        ['nome', 'telefono'],
        ['Ada', '333'],
      ]
    })
    const names = files().map((file) => file.name)
    expect(names).not.toContain('Soci.csv')
    expect(names).not.toContain('Rubrica.csv')
  })
})

describe('le due istantanee in JSON', () => {
  it('sono quelle pubblicate, e si rileggono con la forma giusta', () => {
    const { file, kv } = setup()
    const site = parseSiteSnapshot(JSON.parse(file('sito.json')))
    expect(site).toEqual(parseSiteSnapshot(JSON.parse(kv.values.get(SITE_KEY) ?? 'null')))
    expect(site?.groups.length).toBeGreaterThan(0)
    const published = parseReservedSnapshot(JSON.parse(kv.values.get(RESERVED_KEY) ?? 'null'))
    const reserved = JSON.parse(file('riservata.json')) as Record<string, unknown>
    expect(reserved['deadlines']).toEqual(published?.deadlines)
    expect(reserved['budget']).toEqual(published?.budget)
    expect(reserved['commitments']).toEqual(published?.commitments)
  })

  it('della riservata restano fuori le impronte delle mail e i link dei Moduli col codice del gruppo', () => {
    const { file, kv } = setup()
    const published = kv.values.get(RESERVED_KEY) ?? ''
    expect(published).toContain('"fingerprint"')
    expect(published).toContain(DEMO_CODES['GDL-orti'])
    const reserved = JSON.parse(file('riservata.json')) as {
      people: object[]
      groups: Record<string, unknown>[]
      projects: Record<string, unknown>[]
    }
    expect(reserved.people[0]).toEqual({
      memberNumber: expect.anything() as unknown,
      roles: expect.any(Array) as unknown,
      groupId: null,
    })
    for (const person of reserved.people)
      expect(Object.keys(person).sort()).toEqual(['groupId', 'memberNumber', 'roles'])
    for (const group of reserved.groups) expect(Object.keys(group).sort()).toEqual(['id', 'name'])
    for (const project of reserved.projects) expect(project).not.toHaveProperty('updateUrl')
    expect(file('riservata.json')).not.toContain('usp=pp_url')
  })

  it.each([
    ['manca', null, 'non c’è su Cloudflare'],
    ['è rovinata', '{"version":1', 'non si legge'],
    ['ha un’altra forma', '{"version":9}', 'non si legge'],
  ])('se un’istantanea %s l’esportazione si ferma, e lo dice', (_, value, problem) => {
    const { kv, run, state, folders } = setup()
    if (value === null) kv.values.delete(SITE_KEY)
    else kv.values.set(SITE_KEY, value)
    const report = run()
    expect(report.health).toMatchObject({
      status: 'da guardare',
      note: `Quella di questo mese non è riuscita: l’istantanea v1/sito.json ${problem}. Riprova la notte dopo.`,
    })
    expect(readExportState(state).month).toBe('')
    expect([...folders.keys()]).toEqual([])
  })
})

describe('un Markdown per GdL e per cantiere, con gli id stabili', () => {
  it('un file per GdL e uno per cantiere, anche chiuso, col nome dell’id', () => {
    const { files, sheets } = setup()
    const ids = (sheet: SheetSpec) => (sheets[sheet.name] ?? []).slice(1).map((row) => `${String(row[0])}.md`)
    expect(
      files()
        .map((file) => file.name)
        .filter((name) => name.endsWith('.md') && name !== 'LEGGIMI.md'),
    ).toEqual([...ids(SHEETS.groups), ...ids(SHEETS.projects)])
    expect(ids(SHEETS.projects).length).toBeGreaterThan(3)
  })

  it('il GdL: i suoi campi, i referenti, i cantieri e gli incontri', () => {
    const { file } = setup()
    const markdown = file('GDL-orti.md')
    expect(markdown).toMatch(/^# Orti e Suoli\n\n- id: GDL-orti\n- missione: Mettere in rete/)
    expect(markdown).toContain('## Referenti')
    expect(markdown).toContain('## Cantieri\n\n- [CAN-0001](CAN-0001.md)')
    expect(markdown).toContain('## Incontri')
    expect(markdown).not.toContain('codice')
  })

  it('un incontro che il giro ha respinto non è nel Markdown del suo GdL', () => {
    const { file } = setup((sheets) => {
      const meeting = (link: string, esito: string) =>
        addRow(sheets, SHEETS.meetings, {
          GdL: 'GDL-orti',
          'data e ora': new Date('2026-12-20T17:30:00Z'),
          'link Meet': link,
          'esito del controllo': esito,
        })
      meeting('https://meet.google.com/aaa-aaaa-aaa', 'aggiunto')
      meeting('https://meet.google.com/bbb-bbbb-bbb', `${NOT_APPLIED}: la data non si legge`)
    })
    const markdown = file('GDL-orti.md')
    expect(markdown).toContain('- 2026-12-20T18:30 · <https://meet.google.com/aaa-aaaa-aaa>\n')
    expect(markdown).not.toContain('bbb-bbbb-bbb')
  })

  it('il cantiere: i suoi campi, il suo GdL, gli aggiornamenti applicati, e nessuno di chi li ha mandati', () => {
    const { file } = setup((sheets) => {
      const update = (id: string, esito: string, cosa: string) =>
        addRow(sheets, SHEETS.updates, {
          'id risposta': id,
          ora: new Date('2026-11-20T10:00:00Z'),
          'chi sei': 'Giulia Verdi',
          'a che punto è': 'In revisione',
          'cosa è successo': cosa,
          'prossimo passo': 'mandare gli inviti',
          'per quando': '2026-12-20',
          'esito del controllo': esito,
        })
      update('r1', 'applicata a CAN-0001', 'Fissate le date.')
      update('r2', 'applicata a CAN-00011', 'Di un altro cantiere.')
      update('r3', 'da controllare: il cantiere CAN-0001 non è di questo gruppo', 'Respinta.')
      update('r4', 'nuovo cantiere CAN-0001', 'È nato.')
    })
    const markdown = file('CAN-0001.md')
    expect(markdown).toMatch(/^# .+\n\n- id: CAN-0001\n- GdL: \[Orti e Suoli\]\(GDL-orti\.md\)\n- stato: /)
    expect(markdown).toContain(
      '## Aggiornamenti\n\n' +
        '- 2026-11-20T11:00 · In revisione · Fissate le date. · prossimo passo: mandare gli inviti · per quando: 2026-12-20\n' +
        '- 2026-11-20T11:00 · In revisione · È nato. · prossimo passo: mandare gli inviti · per quando: 2026-12-20\n',
    )
    expect(markdown).not.toMatch(/Giulia|Respinta|Di un altro/)
  })

  it('il testo delle persone non diventa Markdown né HTML', () => {
    const { file } = setup((sheets) => {
      addRow(sheets, SHEETS.projects, {
        id: 'CAN-0099',
        GdL: 'GDL-orti',
        titolo: '# Titolo <script>',
        stato: 'in corso',
        'ultima novità': 'prima riga\n# seconda riga *forte* [qui](http://example.org)',
      })
    })
    const markdown = file('CAN-0099.md')
    expect(markdown).toMatch(/^# \\# Titolo \\<script\\>\n/)
    expect(markdown).toContain(
      '- ultima novità: prima riga \\# seconda riga \\*forte\\* \\[qui\\](http://example.org)\n',
    )
  })

  it('un id con una barra o degli spazi resta un nome di file; due righe con lo stesso id fanno due file', () => {
    const { files } = setup((sheets) => {
      addRow(sheets, SHEETS.projects, { id: 'CAN/1 bis', titolo: 'Uno' })
      addRow(sheets, SHEETS.projects, { id: 'CAN-0098', titolo: 'Due' })
      addRow(sheets, SHEETS.projects, { id: 'CAN-0098', titolo: 'Tre' })
    })
    const names = files().map((file) => file.name)
    expect(names).toEqual(expect.arrayContaining(['CAN-1-bis.md', 'CAN-0098.md', 'CAN-0098 (2).md']))
  })

  it('LEGGIMI dice cosa c’è e cosa no', () => {
    const { file } = setup()
    expect(file('LEGGIMI.md')).toContain('# Bussola di RAMI · esportazione del 01/12/2026')
    expect(file('LEGGIMI.md')).toContain('- il Foglio soci, l’elenco di chi entra e i link personali;')
    // Un nome dentro un testo libero non si riconosce: non si promette che non ci sia.
    expect(file('LEGGIMI.md')).toContain('Un nome scritto dentro un testo resta com’è')
  })

  it('il tipo di ogni file', () => {
    const types = new Set(
      setup()
        .files()
        .map((file) => `${file.name.slice(file.name.lastIndexOf('.'))} ${file.type}`),
    )
    expect([...types].sort()).toEqual(['.csv text/csv', '.json application/json', '.md text/markdown'])
  })
})

describe('ogni mese una cartella', () => {
  it('nasce «in corso» e prende il nome del giorno quando è finita, una volta al mese', () => {
    const { run, folders, calls, state, files } = setup()
    const report = run('2026-12-01')
    expect([...folders.keys()]).toEqual(['2026-12-01'])
    expect(folders.get('2026-12-01')?.size).toBe(files().length)
    expect(calls[0]).toBe('crea 2026-12-01 (in corso)')
    expect(calls[calls.length - 1]).toBe('rinomina 2026-12-01 (in corso) in 2026-12-01')
    expect(report.health).toMatchObject({ status: 'a posto', updated: true })
    expect(report.health.note).toBe(`L’ultima è del 01/12/2026: ${files().length} file.`)
    expect(readExportState(state)).toMatchObject({ month: '2026-12', doneOn: '2026-12-01', error: '' })
    const before = calls.length
    const quiet = run('2026-12-02')
    expect(calls).toHaveLength(before)
    expect(quiet.lines).toEqual([])
    expect(quiet.health).toMatchObject({
      status: 'a posto',
      note: `L’ultima è del 01/12/2026: ${files().length} file.`,
    })
    expect(quiet.health.updated).toBeFalsy()
    run('2027-01-01')
    expect([...folders.keys()]).toEqual(['2026-12-01', '2027-01-01'])
  })

  it('se finisce il tempo riprende la notte dopo, senza riscrivere i file già fatti', () => {
    const { run, folders, calls, stopAfter, files, state } = setup()
    const total = files().length
    stopAfter(10)
    const first = run('2026-12-01')
    expect([...folders.keys()]).toEqual(['2026-12-01 (in corso)'])
    expect(first.health).toMatchObject({
      status: 'da guardare',
      note: `Quella di questo mese è a 10 file su ${total}: riprende la notte dopo.`,
    })
    stopAfter(Infinity)
    const second = run('2026-12-02')
    expect([...folders.keys()]).toEqual(['2026-12-01'])
    expect(calls.filter((call) => call.startsWith('crea'))).toHaveLength(1)
    expect(calls.filter((call) => call.startsWith('scrive'))).toHaveLength(total)
    expect(second.health.status).toBe('a posto')
    expect(readExportState(state).doneOn).toBe('2026-12-01')
  })

  it('un errore del Drive si dice, e la notte dopo riprende', () => {
    const { run, store, folders, state } = setup()
    const write = store.write.bind(store)
    store.write = () => {
      throw new Error('Drive non risponde')
    }
    expect(run('2026-12-01').health).toMatchObject({
      status: 'da guardare',
      note: 'Quella di questo mese non è riuscita: Drive non risponde. Riprova la notte dopo.',
    })
    store.write = write
    expect(run('2026-12-02').health.status).toBe('a posto')
    expect([...folders.keys()]).toEqual(['2026-12-01'])
    expect(readExportState(state).error).toBe('')
  })

  it('una cartella del mese già finita non si rifà, anche se lo stato si è perso', () => {
    const { run, state, calls } = setup()
    run('2026-12-01')
    state.values.delete(EXPORT_STATE_KEY)
    const before = calls.length
    run('2026-12-05')
    expect(calls).toHaveLength(before)
    expect(readExportState(state)).toMatchObject({ month: '2026-12', doneOn: '2026-12-01' })
  })

  it('una cartella rimasta a metà il mese prima va nel cestino, e si ricomincia', () => {
    const { run, folders, trashed, stopAfter } = setup()
    stopAfter(3)
    run('2026-12-31')
    stopAfter(Infinity)
    run('2027-01-01')
    expect([...folders.keys()]).toEqual(['2027-01-01'])
    expect(trashed).toEqual(['2026-12-31 (in corso)'])
  })

  it('uno stato rovinato vale come nessuno', () => {
    const { state } = setup()
    state.set(EXPORT_STATE_KEY, '{"month":')
    expect(readExportState(state)).toEqual({ month: '', doneOn: '', files: 0, trashOn: '', error: '' })
    state.set(EXPORT_STATE_KEY, '{"month":3}')
    expect(readExportState(state).month).toBe('')
  })
})

describe('quanto restano: le ultime due, e al più 59 giorni', () => {
  it('con tre cartelle va nel cestino la più vecchia', () => {
    const { run, folders, trashed } = setup()
    run('2027-01-01')
    run('2027-02-01')
    expect(trashed).toEqual([])
    const third = run('2027-03-01')
    expect([...folders.keys()]).toEqual(['2027-02-01', '2027-03-01'])
    expect(trashed).toEqual(['2027-01-01'])
    expect(third.lines).toContain('Esportazioni nel cestino di Drive: «2027-01-01».')
  })

  it('coi 30 giorni del cestino non passano mai 90 giorni, nemmeno nei mesi lunghi', () => {
    const { run, trashed } = setup()
    run('2027-07-01')
    run('2027-08-01')
    run('2027-08-28')
    expect(trashed, 'a 58 giorni resta').toEqual([])
    run('2027-08-29')
    expect(trashed, 'a 59 giorni va nel cestino').toEqual(['2027-07-01'])
  })

  it.each([
    [['2027-01-01', '2027-02-01', '2027-03-01'], '2027-03-01', ['2027-01-01']],
    // La terza ha solo 30 giorni, ma se ne tengono due.
    [['2027-01-30', '2027-02-01', '2027-03-01'], '2027-03-01', ['2027-01-30']],
    [['2027-03-01', '2027-02-01'], '2027-03-01', []],
    [['2027-01-01', '2027-02-01'], '2027-04-10', ['2027-02-01', '2027-01-01']],
    [['2026-12-31 (in corso)', '2027-01-01'], '2027-01-01', ['2026-12-31 (in corso)']],
    [['2027-01-02 (in corso)', '2026-12-01'], '2027-01-03', []],
    [['Trasloco', '2027', '2027-13-45', '2027-01-01 vecchia', '2026-01'], '2027-12-01', []],
  ])('%j al %s: nel cestino %j', (names, today, expected) => {
    expect(foldersToTrash(names, today)).toEqual(expected)
  })

  it('se il cestino non risponde si dice, e la notte dopo riprova', () => {
    const { run, store, trashed } = setup()
    run('2027-01-01')
    run('2027-02-01')
    const trash = store.trash.bind(store)
    store.trash = () => {
      throw new Error('Non hai il permesso')
    }
    const failed = run('2027-03-01')
    expect(failed.health).toMatchObject({
      status: 'da guardare',
      note: 'Le esportazioni vecchie non sono andate nel cestino di Drive: Non hai il permesso. Riprova la notte dopo.',
    })
    store.trash = trash
    expect(run('2027-03-02').health.status).toBe('a posto')
    expect(trashed).toEqual(['2027-01-01'])
  })

  it('se il cestino non risponde la notte in cui ne nasce una, riprova la notte dopo, senza aspettare i 59 giorni', () => {
    const { run, store, trashed } = setup()
    run('2027-01-31')
    run('2027-02-01')
    const trash = store.trash.bind(store)
    store.trash = () => {
      throw new Error('Non hai il permesso')
    }
    run('2027-03-01')
    store.trash = trash
    run('2027-03-02')
    expect(trashed).toEqual(['2027-01-31'])
  })
})

describe('le schede di prova', () => {
  it('ogni scheda esportata è una scheda del Foglio contenuti', () => {
    for (const { sheet } of exportedColumns()) expect(spec(sheet.name)).toBe(sheet)
  })
})
