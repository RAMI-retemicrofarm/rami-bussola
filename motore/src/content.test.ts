import { romeDate, romeDateTime } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import {
  ContentError,
  isJoinGroupId,
  readAmount,
  readBudget,
  readDeadlines,
  readFirstDay,
  readGroups,
  readIssues,
  readLinks,
  readLocalDateTime,
  readMeetings,
  readOptionalTable,
  readPeople,
  readProjects,
  readReferents,
  referentEmails,
  readResolutions,
  readRole,
  readSettings,
  readTable,
  readYesNo,
  SHEETS,
  text,
  type SheetSpec,
} from './content.ts'
import { demoSheets } from './demo.ts'
import { memoryWorkbook } from './memory.ts'

const now = new Date('2026-10-31T10:00:00Z')

describe('readTable', () => {
  it('trova le colonne per nome, in qualunque ordine e con maiuscole e spazi diversi', () => {
    const workbook = memoryWorkbook({
      GdL: [
        [' Codice del gruppo', 'NOME ', 'id'],
        ['k1', 'Orti', 'GDL-orti'],
      ],
    })
    const table = readTable(workbook, SHEETS.groups)
    expect(table.rows[0]?.get('id')).toBe('GDL-orti')
    expect(table.rows[0]?.get('codice del gruppo')).toBe('k1')
  })

  it('salta le righe vuote', () => {
    const workbook = memoryWorkbook({
      GdL: [
        ['id', 'nome', 'codice del gruppo'],
        ['', '', ''],
        ['GDL-a', 'A', 'k'],
      ],
    })
    const table = readTable(workbook, SHEETS.groups)
    expect(table.rows.map((row) => row.index)).toEqual([2])
  })

  it('se manca una colonna che serve si ferma, e dice quale e in che scheda', () => {
    const workbook = memoryWorkbook({ GdL: [['id', 'nome']] })
    expect(() => readTable(workbook, SHEETS.groups)).toThrow(ContentError)
    expect(() => readTable(workbook, SHEETS.groups)).toThrow('«GdL»: manca la colonna «codice del gruppo»')
  })

  it('se manca la scheda si ferma, e dice quale', () => {
    expect(() => readTable(memoryWorkbook({}), SHEETS.health)).toThrow('Manca la scheda «Salute»')
  })
})

describe('text', () => {
  it('una data in una colonna di testo si legge come la scrive una persona', () => {
    expect(text(new Date(2026, 10, 15))).toBe('15/11/2026')
    expect(text(new Date(2026, 10, 15, 18, 30))).toBe('15/11/2026 18:30')
  })

  it('il resto è il testo della cella, senza spazi ai lati', () => {
    expect(text('  Orti  ')).toBe('Orti')
    expect(text(34)).toBe('34')
    expect(text(null)).toBe('')
  })
})

describe('readProjects', () => {
  const projects = (rows: Record<string, unknown>[]) => {
    const columns = SHEETS.projects.columns
    const workbook = memoryWorkbook({
      Cantieri: [[...columns], ...rows.map((values) => columns.map((name) => values[name] ?? ''))],
    })
    const warnings: string[] = []
    return { list: readProjects(readTable(workbook, SHEETS.projects), romeDate, warnings), warnings }
  }
  const base = { id: 'CAN-0001', GdL: 'GDL-orti', titolo: 'Mercati', stato: 'in corso' }

  it('legge lo stato scritto a parole, con le maiuscole o senza', () => {
    expect(projects([{ ...base, stato: 'In revisione' }]).list[0]?.stage).toBe('review')
  })

  it('legge le date come le dà Google, come testo AAAA-MM-GG e come GG/MM/AAAA', () => {
    const { list } = projects([
      { ...base, 'aggiornato il': new Date('2026-10-17T22:30:00Z'), scadenza: '2026-11-20' },
      { ...base, id: 'CAN-0002', scadenza: '5/12/2026' },
    ])
    expect(list[0]?.updatedOn).toBe('2026-10-18')
    expect(list[0]?.dueOn).toBe('2026-11-20')
    expect(list[1]?.dueOn).toBe('2026-12-05')
    expect(list[1]?.updatedOn).toBeNull()
  })

  it('un cantiere con uno stato che non conosce non si pubblica, e lo dice', () => {
    const { list, warnings } = projects([{ ...base, stato: 'sospeso' }])
    expect(list).toEqual([])
    expect(warnings).toEqual(['«Cantieri», riga 2: lo stato «sospeso» non lo conosco, il cantiere non si pubblica.'])
  })

  it('una data che non si legge diventa vuota, e lo dice', () => {
    const { list, warnings } = projects([{ ...base, scadenza: 'dopo Natale' }])
    expect(list[0]?.dueOn).toBeNull()
    expect(warnings).toEqual(['«Cantieri», riga 2: la data «dopo Natale» in «scadenza» non la leggo.'])
  })

  it('un cantiere senza id non si pubblica, e lo dice', () => {
    const { list, warnings } = projects([{ ...base, id: '' }])
    expect(list).toEqual([])
    expect(warnings).toEqual(['«Cantieri», riga 2: manca l’id, il cantiere non si pubblica.'])
  })

  // Il 13/11/2026 un cantiere scritto a mano con l'id «prova-1» ha avuto il tasto, e la risposta del Modulo ha fatto
  // nascere CAN-0001 invece di aggiornarlo: il Modulo ritrova un cantiere solo da un id CAN-… (form.ts).
  it('un id che non è nella forma CAN-0001 si pubblica, e lo dice: dal Modulo non si aggiornerebbe', () => {
    const { list, warnings } = projects([
      { ...base, id: 'prova-1' },
      { ...base, id: 'CAN-12' },
      { ...base, id: 'can-0003' },
    ])
    expect(list.map((project) => project.id)).toEqual(['prova-1', 'CAN-12', 'can-0003'])
    expect(warnings).toEqual([
      '«Cantieri», riga 2: l’id «prova-1» non è nella forma CAN-0001: il Modulo non ritroverebbe il cantiere, che esce senza il tasto per aggiornarlo. Cambia l’id nel Foglio.',
      '«Cantieri», riga 4: l’id «can-0003» non è nella forma CAN-0001: il Modulo non ritroverebbe il cantiere, che esce senza il tasto per aggiornarlo. Cambia l’id nel Foglio.',
    ])
  })

  it('un id che c’è già vale per la prima riga; la seconda non si pubblica, e lo dice', () => {
    const { list, warnings } = projects([base, { ...base, titolo: 'Copia' }])
    expect(list.map((project) => project.title)).toEqual(['Mercati'])
    expect(warnings).toEqual(['«Cantieri», riga 3: l’id CAN-0001 c’è già alla riga 2, il cantiere non si pubblica.'])
  })
})

describe('readPeople', () => {
  const read = (sheets = demoSheets(now)) => {
    const warnings: string[] = []
    const workbook = memoryWorkbook(sheets)
    const groups = readGroups(readTable(workbook, SHEETS.groups))
    return { list: readPeople(readTable(workbook, SHEETS.people), warnings, groups), warnings }
  }
  /** Le cinque persone finte, più le righe date: mail, ruoli, GdL e, se serve, numero socio. */
  const withRows = (...rows: [email: string, roles: string, group?: string, memberNumber?: string | number][]) => {
    const sheets = demoSheets(now)
    rows.forEach(([email, roles, group = '', memberNumber = ''], i) =>
      sheets['Persone della Riservata']?.push([`PER-${10 + i}`, email, memberNumber, roles, group]),
    )
    return read(sheets)
  }

  it('legge uno o più ruoli, scritti a parole', () => {
    const sheets = demoSheets(now)
    // Una mail che nei dati finti non c'è: con quella di «cura» sarebbe la stessa persona, già letta.
    sheets['Persone della Riservata']?.push(['PER-09', 'nuova@example.org', 56, 'Direttivo, cura della Bussola', ''])
    expect(read(sheets).list.at(-1)?.roles).toEqual(['board', 'keeper'])
  })

  it('il numero socio diventa testo, e chi non è socio non ce l’ha', () => {
    const { list } = read()
    expect(list[0]?.memberNumber).toBe('12')
    expect(list.find((person) => person.roles.includes('office'))?.memberNumber).toBeNull()
  })

  it('il GdL vale solo per chi è rappresentante', () => {
    const sheets = demoSheets(now)
    sheets['Persone della Riservata']?.push(['PER-09', 'x@example.org', '', 'Direttivo', 'GDL-orti'])
    expect(read(sheets).list.at(-1)?.groupId).toBeNull()
    expect(read(sheets).list[1]?.groupId).toBe('GDL-orti')
  })

  it('un ruolo che non conosce si salta, e lo dice', () => {
    const sheets = demoSheets(now)
    sheets['Persone della Riservata']?.push(['PER-09', 'x@example.org', '', 'Direttivo, tesoreria', ''])
    const { list, warnings } = read(sheets)
    expect(list.at(-1)?.roles).toEqual(['board'])
    expect(warnings).toEqual(['«Persone della Riservata», riga 7: il ruolo «tesoreria» non lo conosco.'])
  })

  it('una persona senza mail non entra, e lo dice', () => {
    const sheets = demoSheets(now)
    sheets['Persone della Riservata']?.push(['PER-09', '', '', 'Direttivo', ''])
    const { list, warnings } = read(sheets)
    expect(list).toHaveLength(5)
    expect(warnings).toEqual(['«Persone della Riservata», riga 7: manca la mail.'])
  })

  // TB: la scheda la scrive a mano chi cura la Bussola, per una quarantina di persone.
  it.each(['Orti e Suoli', ' orti e suoli ', 'gdl-ORTI'])(
    'il GdL di un rappresentante scritto «%s», col nome o con l’id, è il suo gruppo',
    (written) => {
      const { list, warnings } = withRows(['nuova@example.org', 'rappresentante', written])
      expect(list.at(-1)?.groupId).toBe('GDL-orti')
      expect(warnings).toEqual([])
    },
  )

  it('un rappresentante senza GdL entra, ma senza gruppo, e lo dice con la riga', () => {
    const { list, warnings } = withRows(['nuova@example.org', 'rappresentante'])
    expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: null })
    expect(warnings).toEqual([
      '«Persone della Riservata», riga 7: è rappresentante ma il GdL è vuoto: finché manca, non ha i tasti del ' +
        'suo gruppo. Scrivi l’id o il nome del gruppo, come nella scheda «GdL».',
    ])
  })

  it('un rappresentante con un GdL che non esiste entra, ma senza gruppo, e lo dice con la riga', () => {
    const { list, warnings } = withRows(['nuova@example.org', 'rappresentante', 'Orti e Suolo'])
    expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: null })
    expect(warnings).toEqual([
      '«Persone della Riservata», riga 7: il GdL «Orti e Suolo» non c’è nella scheda «GdL»: finché non è l’id o ' +
        'il nome di un gruppo, il rappresentante non ha i tasti del suo gruppo.',
    ])
  })

  it.each(['GDL-orti, GDL-semi', 'Orti e Suoli; Semi e Biodiversità', 'GDL-orti / Semi e Biodiversità'])(
    'con due gruppi nel GdL («%s») vale il primo, e lo dice con la riga',
    (written) => {
      const { list, warnings } = withRows(['nuova@example.org', 'rappresentante', written])
      expect(list.at(-1)?.groupId).toBe('GDL-orti')
      expect(warnings).toEqual([
        '«Persone della Riservata», riga 7: nel GdL c’è più di un gruppo, ma una persona ne rappresenta uno solo: ' +
          'vale «Orti e Suoli», il primo che c’è nella scheda «GdL».',
      ])
    },
  )

  it('con un gruppo che c’è e uno che non c’è vale quello che c’è, e lo dice', () => {
    const { list, warnings } = withRows(['nuova@example.org', 'rappresentante', 'Raccolta fondi, Semi e Biodiversità'])
    expect(list.at(-1)?.groupId).toBe('GDL-semi')
    expect(warnings).toEqual([
      '«Persone della Riservata», riga 7: nel GdL c’è più di un gruppo, ma una persona ne rappresenta uno solo: ' +
        'vale «Semi e Biodiversità», il primo che c’è nella scheda «GdL».',
    ])
  })

  it('con due gruppi che non ci sono, nessun gruppo', () => {
    const { list, warnings } = withRows(['nuova@example.org', 'rappresentante', 'Raccolta fondi, Orti'])
    expect(list.at(-1)?.groupId).toBeNull()
    expect(warnings).toEqual([
      '«Persone della Riservata», riga 7: il GdL «Raccolta fondi, Orti» non c’è nella scheda «GdL»: finché non è ' +
        'l’id o il nome di un gruppo, il rappresentante non ha i tasti del suo gruppo.',
    ])
  })

  it('un nome di gruppo con la «e» dentro è un gruppo solo', () => {
    const { list, warnings } = withRows(['nuova@example.org', 'rappresentante', 'Semi e Biodiversità'])
    expect(list.at(-1)?.groupId).toBe('GDL-semi')
    expect(warnings).toEqual([])
  })

  it('il GdL di chi non è rappresentante non si legge, e non dà avvisi', () => {
    const { list, warnings } = withRows(['nuova@example.org', 'Direttivo', 'un gruppo che non c’è'])
    expect(list.at(-1)?.groupId).toBeNull()
    expect(warnings).toEqual([])
  })

  it.each([
    'nuova.example.org',
    'nuova(at)example.org',
    'una@example.org, due@example.org',
    'una@example.org;due@example.org',
    'Nuova Persona <nuova@example.org>',
    '<nuova@example.org>',
    'mailto:nuova@example.org',
  ])('una mail che non è una mail («%s») non entra, e lo dice con la riga', (email) => {
    const { list, warnings } = withRows([email, 'Direttivo'])
    expect(list).toHaveLength(5)
    expect(warnings).toEqual([
      '«Persone della Riservata», riga 7: la mail non si legge: manca la «@», o non è una mail sola. ' +
        'Questa persona non entra.',
    ])
  })

  it('la stessa mail su due righe è una persona sola, coi ruoli di tutte e due', () => {
    const { list, warnings } = withRows(
      ['Doppia@Example.org', 'Direttivo', '', 77],
      [' doppia@example.org ', 'rappresentante, Direttivo', 'Semi e Biodiversità'],
    )
    expect(list).toHaveLength(6)
    expect(list.at(-1)).toEqual({
      email: 'Doppia@Example.org',
      memberNumber: '77',
      roles: ['board', 'rep'],
      groupId: 'GDL-semi',
    })
    expect(warnings).toEqual([])
  })

  it('il numero socio di una persona su due righe è il primo che c’è', () => {
    const { list } = withRows(['doppia@example.org', 'Direttivo'], ['doppia@example.org', 'segreteria', '', 78])
    expect(list.at(-1)).toMatchObject({ memberNumber: '78', roles: ['board', 'office'] })
  })

  it('la stessa mail su due righe con due gruppi diversi tiene il primo, e lo dice con le due righe', () => {
    const { list, warnings } = withRows(
      ['doppia@example.org', 'rappresentante', 'GDL-orti'],
      ['doppia@example.org', 'rappresentante', 'GDL-semi'],
    )
    expect(list).toHaveLength(6)
    expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: 'GDL-orti' })
    expect(warnings).toEqual([
      '«Persone della Riservata», riga 8: la mail c’è già alla riga 7 con un altro GdL, ma una persona ne ' +
        'rappresenta uno solo: vale «Orti e Suoli», della riga 7.',
    ])
  })

  it('la stessa mail su due righe con lo stesso gruppo non dà avvisi', () => {
    const { list, warnings } = withRows(
      ['doppia@example.org', 'rappresentante', 'GDL-orti'],
      ['doppia@example.org', 'rappresentante', 'Orti e Suoli'],
    )
    expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: 'GDL-orti' })
    expect(warnings).toEqual([])
  })

  // Dal collaudo di TB: l'avviso sul gruppo vale per la persona, che può avere il gruppo in un'altra riga.
  it('un rappresentante con una riga senza GdL e, più sotto, una col gruppo ha quel gruppo, senza avvisi', () => {
    const { list, warnings } = withRows(
      ['doppia@example.org', 'rappresentante'],
      ['doppia@example.org', 'rappresentante', 'GDL-orti'],
    )
    expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: 'GDL-orti' })
    expect(warnings).toEqual([])
  })

  it('un rappresentante con una riga col gruppo e, più sotto, una senza GdL ha quel gruppo, senza avvisi', () => {
    const { list, warnings } = withRows(
      ['doppia@example.org', 'rappresentante', 'GDL-orti'],
      ['doppia@example.org', 'rappresentante, Direttivo'],
    )
    expect(list.at(-1)).toMatchObject({ roles: ['rep', 'board'], groupId: 'GDL-orti' })
    expect(warnings).toEqual([])
  })

  it('un rappresentante su due righe, tutte e due senza GdL, resta senza gruppo, e lo dice per ogni riga', () => {
    const { list, warnings } = withRows(
      ['doppia@example.org', 'rappresentante'],
      ['doppia@example.org', 'rappresentante'],
    )
    expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: null })
    expect(warnings).toEqual(
      [7, 8].map(
        (line) =>
          `«Persone della Riservata», riga ${line}: è rappresentante ma il GdL è vuoto: finché manca, non ha i ` +
          'tasti del suo gruppo. Scrivi l’id o il nome del gruppo, come nella scheda «GdL».',
      ),
    )
  })

  it.each([
    [
      'più sotto',
      ['doppia@example.org', 'rappresentante', 'Orti e Suolo'],
      ['doppia@example.org', 'rappresentante', 'GDL-semi'],
      7,
      8,
    ],
    [
      'più sopra',
      ['doppia@example.org', 'rappresentante', 'GDL-semi'],
      ['doppia@example.org', 'rappresentante', 'Orti e Suolo'],
      8,
      7,
    ],
  ] satisfies [string, [string, string, string], [string, string, string], number, number][])(
    'un GdL che non esiste, quando la stessa persona ne ha uno buono %s, lo dice e dice quale vale',
    (_where, first, second, wrong, good) => {
      const { list, warnings } = withRows(first, second)
      expect(list.at(-1)).toMatchObject({ roles: ['rep'], groupId: 'GDL-semi' })
      expect(warnings).toEqual([
        `«Persone della Riservata», riga ${wrong}: il GdL «Orti e Suolo» non c’è nella scheda «GdL»: per questa ` +
          `persona vale «Semi e Biodiversità», della riga ${good}.`,
      ])
    },
  )

  it('gli avvisi restano nell’ordine delle righe, anche quello sul gruppo che si decide alla fine', () => {
    const { warnings } = withRows(
      ['una@example.org', 'rappresentante'],
      ['due@example.org', 'Direttivo, tesoreria'],
      ['tre@example.org', 'rappresentante', 'Orti e Suolo'],
    )
    expect(warnings.map((warning) => warning.slice(0, 60))).toEqual([
      '«Persone della Riservata», riga 7: è rappresentante ma il Gd',
      '«Persone della Riservata», riga 8: il ruolo «tesoreria» non ',
      '«Persone della Riservata», riga 9: il GdL «Orti e Suolo» non',
    ])
  })

  it('un ruolo scritto più volte nella stessa riga vale una volta', () => {
    const { list, warnings } = withRows([
      'nuova@example.org',
      'Direttivo, direttivo, rappresentante, Direttivo',
      'GDL-orti',
    ])
    expect(list.at(-1)).toMatchObject({ roles: ['board', 'rep'], groupId: 'GDL-orti' })
    expect(warnings).toEqual([])
  })

  it('chi legge la scheda solo per mail e ruoli non passa i gruppi: nessun gruppo e nessun avviso sui gruppi', () => {
    const sheets = demoSheets(now)
    sheets['Persone della Riservata']?.push(['PER-10', 'nuova@example.org', '', 'rappresentante', 'non esiste'])
    const warnings: string[] = []
    const list = readPeople(readTable(memoryWorkbook(sheets), SHEETS.people), warnings, null)
    expect(list.map((person) => person.groupId)).toEqual([null, null, null, null, null, null])
    expect(warnings).toEqual([])
  })
})

describe('readSettings', () => {
  it('legge i giorni per «fermo»', () => {
    const workbook = memoryWorkbook({
      Impostazioni: [
        ['voce', 'valore'],
        ['Giorni per fermo', 20],
      ],
    })
    expect(readSettings(readTable(workbook, SHEETS.settings), []).staleDays).toBe(20)
  })

  it('se la riga manca, sono 30', () => {
    const workbook = memoryWorkbook({ Impostazioni: [['voce', 'valore']] })
    expect(readSettings(readTable(workbook, SHEETS.settings), []).staleDays).toBe(30)
  })

  it('se il valore non è un numero di giorni, sono 30, e lo dice', () => {
    const warnings: string[] = []
    const workbook = memoryWorkbook({
      Impostazioni: [
        ['voce', 'valore'],
        ['giorni per fermo', 'trenta'],
      ],
    })
    expect(readSettings(readTable(workbook, SHEETS.settings), warnings).staleDays).toBe(30)
    expect(warnings).toEqual(['«Impostazioni»: «giorni per fermo» vale «trenta», uso 30.'])
  })
})

/** Una scheda con le colonne dello spec e le righe date per nome. */
function table(spec: SheetSpec, rows: Record<string, unknown>[]) {
  const workbook = memoryWorkbook({
    [spec.name]: [[...spec.columns], ...rows.map((values) => spec.columns.map((name) => values[name] ?? ''))],
  })
  return readTable(workbook, spec)
}

describe('SHEETS', () => {
  it('ha le schede nell’ordine in cui le crea la preparazione', () => {
    expect(Object.values(SHEETS).map((spec) => spec.name)).toEqual([
      'GdL',
      'Cantieri',
      'Aggiornamenti',
      'Scadenze',
      'Delibere',
      'Questioni',
      'Budget',
      'Persone della Riservata',
      'Misure',
      'Referenti',
      'Incontri',
      'Link',
      'Primo giorno',
      'Impegni',
      'Proposte di impegno',
      'Candidature',
      'Richieste GdL',
      'A che punto sono',
      'Consegne',
      'Uso',
      'Impostazioni',
      'Salute',
      'Controlli a mano',
    ])
  })

  it('le schede della porta di T10: chi si candida a un impegno e chi chiede di entrare in un GdL, e quando', () => {
    expect(SHEETS.applications).toEqual({
      name: 'Candidature',
      columns: ['impegno', 'numero socio', 'quando'],
      required: ['impegno', 'numero socio', 'quando'],
    })
    expect(SHEETS.joinRequests).toEqual({
      name: 'Richieste GdL',
      columns: ['GdL', 'numero socio', 'quando'],
      required: ['GdL', 'numero socio', 'quando'],
    })
  })

  it('le schede della porta per chi ha preso un impegno: le note di «A che punto sono» e le consegne', () => {
    expect(SHEETS.progressNotes).toEqual({
      name: 'A che punto sono',
      columns: ['impegno', 'numero socio', 'quando', 'cosa'],
      required: ['impegno', 'numero socio', 'quando', 'cosa'],
    })
    expect(SHEETS.deliveries).toEqual({
      name: 'Consegne',
      columns: ['impegno', 'numero socio', 'quando', 'confermata il'],
      required: ['impegno', 'numero socio', 'quando', 'confermata il'],
    })
  })

  it('«chiuso il» in «Impegni» e «richieste» in «Uso» le crea la preparazione, ma il giro non le chiede', () => {
    expect(SHEETS.commitments.columns.at(-1)).toBe('chiuso il')
    expect(SHEETS.commitments.required).not.toContain('chiuso il')
    expect(SHEETS.commitments.required).toEqual(
      SHEETS.commitments.columns.filter((column) => !['note', 'chiuso il'].includes(column)),
    )
    expect(SHEETS.usage.columns).toEqual(['mese', 'area', 'persone distinte', 'su quante', 'richieste'])
    expect(SHEETS.usage.required).toEqual(['mese', 'area', 'persone distinte', 'su quante'])
  })
})

describe('readRole', () => {
  it('un ruolo comincia con un articolo o un determinante', () => {
    for (const role of [
      'il tesoriere',
      'una persona di Struttura',
      'Il Direttivo',
      'l’ufficio stampa',
      "un'esperta",
      'chi cura la Bussola',
    ])
      expect(readRole(role, 'chi segue (ruolo)'), role).toEqual({ role, warning: null })
  })

  it('vuoto vuol dire nessuno, senza avviso', () => {
    expect(readRole('', 'chi segue (ruolo)')).toEqual({ role: '', warning: null })
  })

  it('un nome non esce mai: avvisa e lo tratta come nessuno', () => {
    expect(readRole('Mario Rossi', 'chi segue (ruolo)')).toEqual({
      role: '',
      warning:
        '«chi segue (ruolo)» dice «Mario Rossi»: scrivi un ruolo, come «il tesoriere» o «una persona di Struttura», ' +
        'mai un nome. Intanto esce come «Nessuno la segue».',
    })
  })

  it('con la maiuscola passano gli organi, i gruppi della scheda «Gruppi» e il nome che segue «gruppo»', () => {
    for (const role of [
      'un membro del Direttivo',
      'i referenti dei GdL',
      'una persona di Formazione',
      'il referente di Orti e Suoli',
      'il gruppo Pubbliche Relazioni',
      'il GdL Raduno',
      'il referente Erasmus',
    ])
      expect(readRole(role, 'chi segue (ruolo)', ['Formazione', 'Orti e Suoli']), role).toEqual({
        role,
        warning: null,
      })
  })

  it('un nome dentro un ruolo non esce, anche se la cella comincia con un articolo', () => {
    for (const value of [
      'il tesoriere (Mario Rossi)',
      'il tesoriere, Mario Rossi',
      'chi cura: Anna Bianchi',
      'il tesoriere Mario Rossi',
      'la segreteria di Anna',
      'Il dott. Mario Rossi',
      'La Rosa',
      'Lo Presti',
      'Gli Esposito',
      "L'Abate",
      'una persona di Formazione',
    ])
      expect(readRole(value, 'chi segue (ruolo)').role, value).toBe('')
  })

  it('l’avviso dice quale parola sembra un nome, o quale segno non va', () => {
    expect(readRole('La Rosa', 'chi segue (ruolo)').warning).toBe(
      '«chi segue (ruolo)» dice «La Rosa»: «Rosa» sembra un nome. Con la maiuscola vanno solo gli organi di RAMI, ' +
        'come «il Direttivo», e i gruppi della scheda «Gruppi». Intanto esce come «Nessuno la segue».',
    )
    expect(readRole('il tesoriere (vice)', 'chi segue (ruolo)').warning).toBe(
      '«chi segue (ruolo)» dice «il tesoriere (vice)»: un ruolo si scrive senza parentesi, virgole, due punti o ' +
        'chiocciole, come «il tesoriere». Intanto esce come «Nessuno la segue».',
    )
  })
})

describe('readDeadlines', () => {
  const read = (rows: Record<string, unknown>[]) => {
    const warnings: string[] = []
    return { list: readDeadlines(table(SHEETS.deadlines, rows), romeDate, warnings), warnings }
  }
  const base = {
    id: 'SCA-0001',
    cosa: 'Rendiconto',
    tipo: 'adempimento',
    data: '2026-11-20',
    'chi segue (ruolo)': 'il tesoriere',
  }

  it('legge una scadenza coi campi della Riservata', () => {
    const { list, warnings } = read([{ ...base, 'fatta il': new Date('2026-11-18T23:30:00Z') }])
    expect(list).toEqual([
      {
        id: 'SCA-0001',
        what: 'Rendiconto',
        kind: 'duty',
        dueOn: '2026-11-20',
        ownerRole: 'il tesoriere',
        doneOn: '2026-11-19',
        membersCanSee: false,
      },
    ])
    expect(warnings).toEqual([])
  })

  it('legge il tipo a parole, con le maiuscole o senza', () => {
    const kinds = ['bando', 'Adempimento', 'fiscale', 'evento', 'Assemblea', 'MISURA']
    const { list } = read(kinds.map((tipo, i) => ({ ...base, id: `SCA-${i}`, tipo })))
    expect(list.map((deadline) => deadline.kind)).toEqual(['call', 'duty', 'tax', 'event', 'assembly', 'measure'])
  })

  it('senza tipo la tratta come adempimento, e lo dice', () => {
    const { list, warnings } = read([{ ...base, tipo: '' }])
    expect(list[0]?.kind).toBe('duty')
    expect(warnings).toEqual(['«Scadenze», riga 2: manca il tipo: la tratto come adempimento.'])
  })

  it('un tipo che non conosce non si pubblica, e lo dice', () => {
    const { list, warnings } = read([{ ...base, tipo: 'riunione' }])
    expect(list).toEqual([])
    expect(warnings).toEqual(['«Scadenze», riga 2: il tipo «riunione» non lo conosco, la scadenza non si pubblica.'])
  })

  it('senza id, o con un id che c’è già, non si pubblica, e lo dice', () => {
    const { list, warnings } = read([base, { ...base, id: '' }, { ...base, cosa: 'Copia' }])
    expect(list.map((deadline) => deadline.what)).toEqual(['Rendiconto'])
    expect(warnings).toEqual([
      '«Scadenze», riga 3: manca l’id, la scadenza non si pubblica.',
      '«Scadenze», riga 4: l’id SCA-0001 c’è già alla riga 2, la scadenza non si pubblica.',
    ])
  })

  it('senza data, o con una data che non legge, non si pubblica, e lo dice', () => {
    const { list, warnings } = read([
      { ...base, data: '' },
      { ...base, id: 'SCA-0002', data: 'a Natale' },
    ])
    expect(list).toEqual([])
    expect(warnings).toEqual([
      '«Scadenze», riga 2: manca la data, la scadenza non si pubblica.',
      '«Scadenze», riga 3: la data «a Natale» in «data» non la leggo, la scadenza non si pubblica.',
    ])
  })

  it('«fatta il» che non legge: la scadenza resta da fare, e lo dice', () => {
    const { list, warnings } = read([{ ...base, 'fatta il': 'sì' }])
    expect(list[0]?.doneOn).toBeNull()
    expect(warnings).toEqual([
      '«Scadenze», riga 2: la data «sì» in «fatta il» non la leggo: la scadenza resta da fare.',
    ])
  })

  it('un nome in «chi segue» non esce: avvisa, e la scadenza risulta senza nessuno', () => {
    const { list, warnings } = read([{ ...base, 'chi segue (ruolo)': 'Mario Rossi' }])
    expect(list[0]?.ownerRole).toBe('')
    expect(warnings).toEqual([
      '«Scadenze», riga 2: «chi segue (ruolo)» dice «Mario Rossi»: scrivi un ruolo, come «il tesoriere» o ' +
        '«una persona di Struttura», mai un nome. Intanto esce come «Nessuno la segue».',
    ])
  })

  it('in «chi segue» vale il nome di un gruppo della scheda «Gruppi»', () => {
    const warnings: string[] = []
    const row = { ...base, 'chi segue (ruolo)': 'una persona di Orti e Suoli' }
    const list = readDeadlines(table(SHEETS.deadlines, [row]), romeDate, warnings, ['Orti e Suoli'])
    expect(list[0]?.ownerRole).toBe('una persona di Orti e Suoli')
    expect(warnings).toEqual([])
  })

  it('una data che non esiste, come il 30 febbraio, non si legge', () => {
    const { list, warnings } = read([{ ...base, data: '30/02/2026' }])
    expect(list).toEqual([])
    expect(warnings).toEqual([
      '«Scadenze», riga 2: la data «30/02/2026» in «data» non la leggo, la scadenza non si pubblica.',
    ])
  })
})

describe('readResolutions', () => {
  const read = (rows: Record<string, unknown>[]) => {
    const warnings: string[] = []
    return { list: readResolutions(table(SHEETS.resolutions, rows), romeDate, warnings), warnings }
  }
  const base = {
    data: '2026-10-10',
    organo: 'Direttivo',
    oggetto: 'Via alla Bussola',
    'link al verbale': 'https://drive.google.com/file/d/v1/view',
  }

  it('legge una delibera coi campi della Riservata', () => {
    const { list, warnings } = read([{ ...base, 'ratificata il': '20/10/2026' }])
    expect(list).toEqual([
      {
        date: '2026-10-10',
        body: 'Direttivo',
        subject: 'Via alla Bussola',
        minutesUrl: 'https://drive.google.com/file/d/v1/view',
        ratifiedOn: '2026-10-20',
      },
    ])
    expect(warnings).toEqual([])
  })

  it('senza link al verbale esce senza, in silenzio', () => {
    const { list, warnings } = read([{ ...base, 'link al verbale': '' }])
    expect(list[0]?.minutesUrl).toBeNull()
    expect(warnings).toEqual([])
  })

  it('un link che non porta al Drive non esce, e lo dice', () => {
    const { list, warnings } = read([{ ...base, 'link al verbale': 'https://example.org/verbale.pdf' }])
    expect(list[0]?.minutesUrl).toBeNull()
    expect(warnings).toEqual([
      '«Delibere», riga 2: il «link al verbale» non porta al Drive: la delibera esce senza verbale.',
    ])
  })

  it('senza data, con una data che non legge o senza oggetto non si pubblica, e lo dice', () => {
    const { list, warnings } = read([
      { ...base, data: '' },
      { ...base, data: 'ottobre' },
      { ...base, oggetto: '' },
    ])
    expect(list).toEqual([])
    expect(warnings).toEqual([
      '«Delibere», riga 2: manca la data, la delibera non si pubblica.',
      '«Delibere», riga 3: la data «ottobre» in «data» non la leggo, la delibera non si pubblica.',
      '«Delibere», riga 4: manca l’oggetto, la delibera non si pubblica.',
    ])
  })

  it('«ratificata il» che non legge: la delibera esce come non ratificata, e lo dice', () => {
    const { list, warnings } = read([{ ...base, 'ratificata il': 'presto' }])
    expect(list[0]?.ratifiedOn).toBeNull()
    expect(warnings).toEqual([
      '«Delibere», riga 2: la data «presto» in «ratificata il» non la leggo: la delibera esce come non ratificata.',
    ])
  })
})

describe('readIssues', () => {
  const read = (rows: Record<string, unknown>[]) => {
    const warnings: string[] = []
    return { list: readIssues(table(SHEETS.issues, rows), romeDate, warnings), warnings }
  }
  const base = { cosa: 'Diritti dei sostenitori', 'da quando': '2026-09-01', 'chi (ruolo)': 'il Direttivo' }

  it('legge le aperte, anche con lo stato vuoto, e non le chiuse', () => {
    const { list, warnings } = read([
      { ...base, stato: 'aperta' },
      { ...base, cosa: 'Codice etico', stato: '' },
      { ...base, cosa: 'Service audio', stato: 'Chiusa' },
    ])
    expect(list).toEqual([
      { what: 'Diritti dei sostenitori', since: '2026-09-01', ownerRole: 'il Direttivo' },
      { what: 'Codice etico', since: '2026-09-01', ownerRole: 'il Direttivo' },
    ])
    expect(warnings).toEqual([])
  })

  it('uno stato che non conosce, o una questione senza «cosa», non si pubblica, e lo dice', () => {
    const { list, warnings } = read([
      { ...base, stato: 'sospesa' },
      { ...base, cosa: '' },
    ])
    expect(list).toEqual([])
    expect(warnings).toEqual([
      '«Questioni», riga 2: lo stato «sospesa» non lo conosco, la questione non si pubblica.',
      '«Questioni», riga 3: manca «cosa», la questione non si pubblica.',
    ])
  })

  it('«da quando» che non legge esce vuoto, e lo dice; un nome in «chi» non esce', () => {
    const { list, warnings } = read([{ ...base, 'da quando': 'da sempre', 'chi (ruolo)': 'Anna' }])
    expect(list).toEqual([{ what: 'Diritti dei sostenitori', since: null, ownerRole: '' }])
    expect(warnings).toEqual([
      '«Questioni», riga 2: la data «da sempre» in «da quando» non la leggo: esce senza data.',
      '«Questioni», riga 2: «chi (ruolo)» dice «Anna»: scrivi un ruolo, come «il tesoriere» o ' +
        '«una persona di Struttura», mai un nome. Intanto esce come «Nessuno la segue».',
    ])
  })
})

describe('readAmount', () => {
  it('un numero del Foglio resta quello', () => {
    expect(readAmount(4771.5)).toBe(4771.5)
    expect(readAmount(0)).toBe(0)
  })

  it('vuoto è null', () => {
    expect(readAmount('')).toBeNull()
    expect(readAmount(null)).toBeNull()
  })

  it('legge le cifre scritte all’italiana, con l’euro e gli spazi', () => {
    expect(readAmount('1.200,50 €')).toBe(1200.5)
    expect(readAmount('€ 27.780')).toBe(27780)
    expect(readAmount('1200')).toBe(1200)
    expect(readAmount('1200,5')).toBe(1200.5)
    expect(readAmount('1\u00a0200')).toBe(1200)
  })

  it('una cifra che non legge, o negativa, è undefined', () => {
    for (const value of ['tanti', '12.5', '1.20', '-300', -300, '1,2,3', Number.NaN])
      expect(readAmount(value), String(value)).toBeUndefined()
  })
})

describe('readBudget', () => {
  const read = (rows: Record<string, unknown>[]) => {
    const warnings: string[] = []
    return { budget: readBudget(table(SHEETS.budget, rows), romeDate, warnings), warnings }
  }

  it('legge le righe nell’ordine del Foglio, con l’ultima data di aggiornamento', () => {
    const { budget, warnings } = read([
      { voce: 'Webinar', previsto: 5000, speso: '1.200', 'aggiornato il': '2026-10-01' },
      { voce: 'Sito', previsto: 500, speso: 500, 'aggiornato il': '12/10/2026' },
      { voce: 'Raduno', previsto: '4.771,50', speso: '', 'aggiornato il': '' },
    ])
    expect(budget).toEqual({
      updatedOn: '2026-10-12',
      lines: [
        { label: 'Webinar', planned: 5000, spent: 1200 },
        { label: 'Sito', planned: 500, spent: 500 },
        { label: 'Raduno', planned: 4771.5, spent: null },
      ],
    })
    expect(warnings).toEqual([])
  })

  it('una voce senza numeri è una riga preparata: si salta in silenzio', () => {
    const { budget, warnings } = read([{ voce: 'Raduno' }])
    expect(budget).toEqual({ updatedOn: null, lines: [] })
    expect(warnings).toEqual([])
  })

  it('numeri senza voce non si pubblicano, e lo dice', () => {
    const { budget, warnings } = read([{ voce: '', previsto: 300 }])
    expect(budget.lines).toEqual([])
    expect(warnings).toEqual(['«Budget», riga 2: ci sono dei numeri ma manca la voce, la riga non si pubblica.'])
  })

  it('una cifra o una data che non legge esce vuota, e lo dice', () => {
    const { budget, warnings } = read([{ voce: 'Sito', previsto: 'cinquecento', speso: 0, 'aggiornato il': 'ieri' }])
    expect(budget).toEqual({ updatedOn: null, lines: [{ label: 'Sito', planned: null, spent: 0 }] })
    expect(warnings).toEqual([
      '«Budget», riga 2: la cifra «cinquecento» in «previsto» non la leggo: esce vuota.',
      '«Budget», riga 2: la data «ieri» in «aggiornato il» non la leggo.',
    ])
  })
})

describe('le schede del sito (T7)', () => {
  const groups = [
    { id: 'GDL-orti', name: 'Orti e Suoli' },
    { id: 'GDL-semi', name: 'Semi e Biodiversità' },
  ]
  const table = (spec: SheetSpec, rows: Record<string, unknown>[]) =>
    readTable(
      memoryWorkbook({ [spec.name]: [[...spec.columns], ...rows.map((row) => spec.columns.map((c) => row[c] ?? ''))] }),
      spec,
    )

  it('una scheda che manca non ferma il giro: lo dice l’avviso', () => {
    const warnings: string[] = []
    expect(readOptionalTable(memoryWorkbook({}), SHEETS.referents, warnings)).toBeNull()
    expect(warnings).toEqual(['Manca la scheda «Referenti»: la crea setupBussola, dall’editor.'])
  })

  it('nemmeno una colonna che manca: la scheda non si legge, e l’avviso dice quale', () => {
    const warnings: string[] = []
    const workbook = memoryWorkbook({ Referenti: [['GdL', 'nome da mostrare', 'ruolo']] })
    expect(readOptionalTable(workbook, SHEETS.referents, warnings)).toBeNull()
    expect(warnings).toEqual([
      '«Referenti»: manca la colonna «consenso dal». Finché non c’è, ciò che porta la scheda non esce sul sito.',
    ])
  })

  it('sì e no come si scrivono nel Foglio', () => {
    expect(['Sì', 'si', true, 'VERO'].map(readYesNo)).toEqual([true, true, true, true])
    expect(['No', '', false, null].map(readYesNo)).toEqual([false, false, false, false])
    expect(readYesNo('forse')).toBeUndefined()
  })

  it('i GdL: missione, come si partecipa, dove e quando; la chat solo se aperta ai soci', () => {
    const warnings: string[] = []
    const read = readGroups(
      table(SHEETS.groups, [
        {
          id: 'GDL-orti',
          nome: 'Orti',
          missione: 'Orti vivi.',
          'link della chat': 'https://chat.example.org/o',
          'chat aperta ai soci': 'sì',
        },
        { id: 'GDL-semi', nome: 'Semi', 'link della chat': 'https://chat.example.org/s', 'chat aperta ai soci': 'no' },
        { id: 'GDL-x', nome: 'X', 'link della chat': 'https://wa.me/393331234567', 'chat aperta ai soci': 'sì' },
      ]),
      warnings,
    )
    expect(read.map((group) => group.chatUrl)).toEqual(['https://chat.example.org/o', null, null])
    expect(read[0]?.mission).toBe('Orti vivi.')
    expect(warnings).toEqual(['«GdL», riga 4: il «link della chat» non è un link https che si apre: non esce.'])
  })

  it('un id con spazi o più lungo di 40 caratteri lo dice: «Voglio partecipare» non lo accetterebbe', () => {
    const warnings: string[] = []
    const long = 'G'.repeat(41)
    const read = readGroups(
      table(SHEETS.groups, [
        { id: 'GDL orti', nome: 'Orti' },
        { id: long, nome: 'Lungo' },
        { id: 'G'.repeat(40), nome: 'Quaranta' },
      ]),
      warnings,
    )
    expect(read.map((group) => group.id)).toEqual(['GDL orti', long, 'G'.repeat(40)])
    expect(warnings).toEqual([
      '«GdL», riga 2: l’id «GDL orti» ha degli spazi o più di 40 caratteri: «Voglio partecipare» non c’è, la pagina ' +
        'del gruppo dice di scrivere alla segreteria. Va cambiato qui e in ogni scheda che lo usa.',
      `«GdL», riga 3: l’id «${long}» ha degli spazi o più di 40 caratteri: «Voglio partecipare» non c’è, la pagina ` +
        'del gruppo dice di scrivere alla segreteria. Va cambiato qui e in ogni scheda che lo usa.',
    ])
    expect([' GDL', 'GDL-orti', 'G'.repeat(40), 'G'.repeat(41), 'a\tb'].map(isJoinGroupId)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ])
  })

  it('una scheda «GdL» senza «chat aperta ai soci» tiene chiuse le chat, e lo dice', () => {
    const warnings: string[] = []
    const workbook = memoryWorkbook({
      GdL: [
        ['id', 'nome', 'link della chat', 'codice del gruppo'],
        ['GDL-orti', 'Orti', 'https://chat.example.org/o', 'k1'],
      ],
    })
    expect(readGroups(readTable(workbook, SHEETS.groups), warnings)[0]?.chatUrl).toBeNull()
    expect(warnings[0]).toContain('manca la colonna «chat aperta ai soci»')
  })

  describe('readReferents', () => {
    const read = (rows: Record<string, unknown>[], warnings: string[] = []) =>
      readReferents(table(SHEETS.referents, rows), romeDate, warnings, groups)

    it('legge GdL (id o nome), nome, ruolo e consenso; della mail per la Riservata solo se c’è', () => {
      const referents = read([
        {
          GdL: 'Orti e Suoli',
          'numero socio': 34,
          'nome da mostrare': 'Lia Prova',
          ruolo: 'referente',
          'consenso dal': '2026-10-01',
          'mail per la Riservata': 'lia.prova@example.org',
        },
        { GdL: 'GDL-semi', 'nome da mostrare': 'Teo Finto', ruolo: 'co-referente', 'consenso dal': '' },
      ])
      expect(referents).toEqual([
        { groupId: 'GDL-orti', name: 'Lia Prova', role: 'referente', consentSince: '2026-10-01', hasMail: true },
        { groupId: 'GDL-semi', name: 'Teo Finto', role: 'co-referente', consentSince: null, hasMail: false },
      ])
      expect(JSON.stringify(referents)).not.toContain('example.org')
    })

    it('la mail per la Riservata conta solo se è una mail sola, scritta nuda', () => {
      const mails = [
        ['lia.prova@example.org', true],
        ['  lia.prova@example.org ', true],
        ['', false],
        ['Lia Prova', false],
        ['Lia <lia.prova@example.org>', false],
        ['mailto:lia.prova@example.org', false],
        ['lia.prova@example.org, teo@example.org', false],
        ['lia@@example.org', false],
      ] as const
      const warnings: string[] = []
      const referents = read(
        mails.map(([mail]) => ({
          GdL: 'GDL-orti',
          'nome da mostrare': 'X',
          ruolo: 'referente',
          'consenso dal': '',
          'mail per la Riservata': mail,
        })),
        warnings,
      )
      expect(referents.map((referent) => referent.hasMail)).toEqual(mails.map(([, has]) => has))
      expect(JSON.stringify(referents)).not.toContain('example.org')
      // Una mail scritta male si dice, senza l'indirizzo; una cella vuota no.
      expect(warnings).toHaveLength(5)
      expect(warnings[0]).toBe(
        '«Referenti», riga 5: la «mail per la Riservata» non è una mail sola, scritta nuda: «Voglio partecipare» non ' +
          'arriva a questo referente.',
      )
      expect(warnings.join(' ')).not.toContain('example.org')
    })

    it('un ruolo che porta un nome esce come «referente», con l’avviso', () => {
      const warnings: string[] = []
      const [referent] = read(
        [{ GdL: 'GDL-orti', 'nome da mostrare': 'Lia', ruolo: 'referente Lia Prova', 'consenso dal': '' }],
        warnings,
      )
      expect(referent?.role).toBe('referente')
      expect(warnings[0]).toContain('«Lia» sembra un nome')
    })

    it('un nome al primo posto del ruolo non esce: il ruolo comincia con la parola del ruolo', () => {
      const warnings: string[] = []
      const roles = ['Lia referente', 'Mario', 'Bruno, co-referente'].map((ruolo) => ({
        GdL: 'GDL-orti',
        'nome da mostrare': 'X',
        ruolo,
        'consenso dal': '',
      }))
      expect(read(roles, warnings).map((referent) => referent.role)).toEqual(['referente', 'referente', 'referente'])
      expect(warnings).toHaveLength(3)
      expect(warnings[0]).toContain('«Lia» non è la parola di un ruolo')
    })

    it('i ruoli come si scrivono passano, anche con la maiuscola o l’articolo', () => {
      const warnings: string[] = []
      const roles = ['Referente', 'co-referente', 'rappresentante nel Coordinamento', 'la referente', 'Portavoce']
      const referents = read(
        roles.map((ruolo) => ({ GdL: 'GDL-orti', 'nome da mostrare': 'X', ruolo, 'consenso dal': '' })),
        warnings,
      )
      expect(referents.map((referent) => referent.role)).toEqual(roles)
      expect(warnings).toEqual([])
    })

    it('un GdL che non c’è, o un consenso che non si legge, si dicono', () => {
      const warnings: string[] = []
      const referents = read(
        [
          { GdL: 'Gruppo inventato', 'nome da mostrare': 'A', ruolo: 'referente', 'consenso dal': '2026-10-01' },
          { GdL: 'GDL-orti', 'nome da mostrare': 'B', ruolo: 'referente', 'consenso dal': 'ieri' },
        ],
        warnings,
      )
      expect(referents).toEqual([
        { groupId: 'GDL-orti', name: 'B', role: 'referente', consentSince: null, hasMail: false },
      ])
      expect(warnings).toHaveLength(2)
      expect(warnings[1]).toContain('il nome non esce')
    })
  })

  describe('readMeetings', () => {
    const read = (rows: Record<string, unknown>[], warnings: string[] = []) =>
      readMeetings(table(SHEETS.meetings, rows), romeDateTime, warnings, groups, 'da controllare')
    const meet = 'https://meet.google.com/abc-defg-hij'

    it('legge giorno e ora scritti a mano o come li dà Google, all’ora di Roma', () => {
      expect(
        read([
          { GdL: 'GDL-orti', 'data e ora': '05/11/2026 18:30', 'link Meet': meet, 'visibile ai soci': 'sì' },
          {
            GdL: 'Coordinamento',
            'data e ora': new Date('2026-11-06T19:00:00Z'),
            'link Meet': meet,
            'visibile ai soci': 'no',
          },
          { GdL: 'Semi e Biodiversità', 'data e ora': '2026-11-07 9:00', 'link Meet': meet },
        ]),
      ).toEqual([
        { groupId: 'GDL-orti', startsAt: '2026-11-05T18:30', meetUrl: meet, membersCanSee: true },
        { groupId: 'Coordinamento', startsAt: '2026-11-06T20:00', meetUrl: meet, membersCanSee: false },
        { groupId: 'GDL-semi', startsAt: '2026-11-07T09:00', meetUrl: meet, membersCanSee: false },
      ])
    })

    it('una data senza ora, che il Foglio scrive a mezzanotte, non esce: manca l’ora', () => {
      const warnings: string[] = []
      // «05/11/2026» scritto a mano: il Foglio ne fa la mezzanotte di Roma.
      const midnight = new Date('2026-11-04T23:00:00Z')
      expect(
        read([{ GdL: 'GDL-orti', 'data e ora': midnight, 'link Meet': meet, 'visibile ai soci': 'sì' }], warnings),
      ).toEqual([])
      expect(warnings[0]).toContain('manca l’ora')
      expect(readLocalDateTime(midnight, romeDateTime)).toBeUndefined()
    })

    it('senza Meet, con la data sbagliata o «da controllare» non esce', () => {
      const warnings: string[] = []
      const meetings = read(
        [
          { GdL: 'GDL-orti', 'data e ora': '05/11/2026 18:30', 'link Meet': 'https://zoom.us/j/1' },
          { GdL: 'GDL-orti', 'data e ora': 'giovedì', 'link Meet': meet },
          {
            GdL: 'GDL-orti',
            'data e ora': '05/11/2026 18:30',
            'link Meet': meet,
            'esito del controllo': 'da controllare: codice',
          },
        ],
        warnings,
      )
      expect(meetings).toEqual([])
      expect(warnings).toHaveLength(2)
    })

    it('lo scritto a mano', () => {
      expect(readLocalDateTime('2026-11-05T18:30', romeDateTime)).toBe('2026-11-05T18:30')
      expect(readLocalDateTime('5/11/2026 18.30', romeDateTime)).toBe('2026-11-05T18:30')
      expect(readLocalDateTime('', romeDateTime)).toBeNull()
      expect(readLocalDateTime('31/02/2026 18:30', romeDateTime)).toBeUndefined()
    })
  })

  describe('readLinks', () => {
    it('ognuno con chi lo può aprire; il GdL solo per i partecipanti di un GdL', () => {
      const warnings: string[] = []
      const links = readLinks(
        table(SHEETS.links, [
          { titolo: 'Calendario', link: 'https://calendar.example.org', 'chi lo può aprire': 'tutti', GdL: 'GDL-orti' },
          {
            titolo: 'Cartella',
            link: 'https://drive.google.com/x',
            'chi lo può aprire': 'partecipanti del GdL',
            GdL: 'Orti e Suoli',
          },
          { titolo: 'Verbali', link: 'https://drive.google.com/y', 'chi lo può aprire': 'Coordinamento' },
          { titolo: 'Telefono', link: 'https://wa.me/393331234567', 'chi lo può aprire': 'soci' },
          { titolo: 'Senza gruppo', link: 'https://drive.google.com/z', 'chi lo può aprire': 'GdL' },
          { titolo: 'Boh', link: 'https://drive.google.com/z', 'chi lo può aprire': 'amici' },
        ]),
        warnings,
        groups,
      )
      expect(links).toEqual([
        { title: 'Calendario', url: 'https://calendar.example.org', audience: 'all', groupId: null },
        { title: 'Cartella', url: 'https://drive.google.com/x', audience: 'group', groupId: 'GDL-orti' },
        { title: 'Verbali', url: 'https://drive.google.com/y', audience: 'coordination', groupId: null },
      ])
      expect(warnings).toHaveLength(3)
    })
  })

  it('il primo giorno: i passi nell’ordine delle righe', () => {
    const warnings: string[] = []
    expect(
      readFirstDay(
        table(SHEETS.firstDay, [
          { titolo: 'Scegli un gruppo', testo: 'Guarda i Gruppi.' },
          { titolo: 'Scrivi', testo: 'Al referente.', link: 'mailto:x@example.org' },
          { testo: 'senza titolo' },
        ]),
        warnings,
      ),
    ).toEqual([
      { title: 'Scegli un gruppo', text: 'Guarda i Gruppi.', url: null },
      { title: 'Scrivi', text: 'Al referente.', url: null },
    ])
    expect(warnings).toHaveLength(2)
  })

  it('le scadenze dicono se sono visibili ai soci; vuoto vale no', () => {
    const deadlines = readDeadlines(readTable(memoryWorkbook(demoSheets(now)), SHEETS.deadlines), romeDate, [])
    expect(deadlines.filter((deadline) => deadline.membersCanSee).map((deadline) => deadline.id)).toEqual([
      'SCA-0002',
      'SCA-0005',
      'SCA-0009',
      'SCA-0010',
    ])
  })

  it('il link della segreteria in «Impostazioni»: una mail non va', () => {
    const settings = (value: string, warnings: string[] = []) =>
      readSettings(
        readTable(
          memoryWorkbook({
            Impostazioni: [
              ['voce', 'valore'],
              ['link della segreteria', value],
            ],
          }),
          SHEETS.settings,
        ),
        warnings,
      ).officeUrl
    expect(settings('https://docs.google.com/forms/d/e/x/viewform')).toBe(
      'https://docs.google.com/forms/d/e/x/viewform',
    )
    const warnings: string[] = []
    expect(settings('mailto:segreteria@example.org', warnings)).toBeNull()
    expect(warnings).toHaveLength(1)
  })
})

describe('referentEmails', () => {
  const groups = [
    { id: 'GDL-orti', name: 'Orti e Suoli' },
    { id: 'GDL-semi', name: 'Semi' },
  ]
  const book = (...rows: unknown[][]) =>
    memoryWorkbook({ [SHEETS.referents.name]: [[...SHEETS.referents.columns], ...rows] })

  it('per GdL, dall’id o dal nome; una mail sola e nuda; la stessa mail una volta, come è scritta la prima', () => {
    const emails = referentEmails(
      book(
        ['GDL-orti', '', 'Lia', 'referente', '', 'Lia@Example.org'],
        ['Orti e Suoli', '', 'Lia', 'referente', '', 'lia@example.org'],
        ['GDL-orti', '', 'Ivo', 'referente', '', 'Ivo <ivo@example.org>'],
        ['Semi', '', 'Teo', 'referente', '', 'teo@example.org'],
        ['GdL che non c’è', '', 'Ugo', 'referente', '', 'ugo@example.org'],
        ['GDL-semi', '', 'Ada', 'referente', '', ''],
      ),
      groups,
    )
    expect([...emails]).toEqual([
      ['GDL-orti', ['Lia@Example.org']],
      ['GDL-semi', ['teo@example.org']],
    ])
  })

  it('senza la scheda, nessuna', () => {
    expect(referentEmails(memoryWorkbook({}), groups).size).toBe(0)
  })
})
