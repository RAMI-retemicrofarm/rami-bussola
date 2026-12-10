import { describe, expect, it } from 'vitest'
import { SHEETS } from './content.ts'
import {
  ACCESS_SEATS,
  LIMIT_WATCH_PERCENT,
  MAIL_DAILY_LIMIT,
  MANUAL_CHECK_DAYS,
  MANUAL_LIMITS,
  manualLimitHealth,
  nearLimit,
  percentOf,
  readManualChecks,
  shareText,
  type ManualLimit,
} from './limits.ts'
import { memoryWorkbook } from './memory.ts'

/** Ogni istante è il 18 gennaio 2027 a Roma: basta per vedere che la data del Foglio passa di qui. */
const toCalendarDate = () => '2027-01-18'

const limit = (key: ManualLimit['key']): ManualLimit => {
  const found = MANUAL_LIMITS.find((candidate) => candidate.key === key)
  if (!found) throw new Error(`Manca il limite ${key}.`)
  return found
}

describe('la soglia', () => {
  it('è l’80%, per tutti', () => {
    expect(LIMIT_WATCH_PERCENT).toBe(80)
  })

  it.each([
    { name: 'le persone in Access: 39 di 50', value: 39, max: ACCESS_SEATS, near: false },
    { name: 'le persone in Access: 40 di 50', value: 40, max: ACCESS_SEATS, near: true },
    { name: 'le persone in Access: 41 di 50', value: 41, max: ACCESS_SEATS, near: true },
    { name: 'le persone in Access: 50 di 50', value: 50, max: ACCESS_SEATS, near: true },
    { name: 'le mail del giorno: 1.199 di 1.500', value: 1199, max: MAIL_DAILY_LIMIT, near: false },
    { name: 'le mail del giorno: 1.200 di 1.500', value: 1200, max: MAIL_DAILY_LIMIT, near: true },
    { name: 'le mail del giorno: 1.201 di 1.500', value: 1201, max: MAIL_DAILY_LIMIT, near: true },
    { name: 'le richieste: 79.999 di 100.000', value: 79_999, max: 100_000, near: false },
    { name: 'le richieste: 80.000 di 100.000', value: 80_000, max: 100_000, near: true },
    { name: 'le richieste: 80.001 di 100.000', value: 80_001, max: 100_000, near: true },
    { name: 'le scritture: 799 di 1.000', value: 799, max: 1_000, near: false },
    { name: 'le scritture: 800 di 1.000', value: 800, max: 1_000, near: true },
    { name: 'le scritture: 801 di 1.000', value: 801, max: 1_000, near: true },
    { name: 'lo spazio: 7,99 di 10 GB', value: 7.99, max: 10, near: false },
    { name: 'lo spazio: 8 di 10 GB', value: 8, max: 10, near: true },
    { name: 'lo spazio: 8,01 di 10 GB', value: 8.01, max: 10, near: true },
    { name: 'i minuti: 1.599 di 2.000', value: 1599, max: 2_000, near: false },
    { name: 'i minuti: 1.600 di 2.000', value: 1600, max: 2_000, near: true },
    { name: 'i minuti: 1.601 di 2.000', value: 1601, max: 2_000, near: true },
  ])('$name', ({ value, max, near }) => {
    expect(nearLimit(value, max)).toBe(near)
  })

  it('la percentuale si tronca, così è d’accordo con la soglia: 79,99% non si legge 80%', () => {
    expect(percentOf(79_999, 100_000)).toBe(79)
    expect(percentOf(80_000, 100_000)).toBe(80)
    expect(percentOf(0, 100)).toBe(0)
    expect(percentOf(120, 100)).toBe(120)
  })

  it('la percentuale regge i decimali: 4,1 su 10 è 41, non 40', () => {
    // In virgola mobile 4,1 × 100 fa 409,99999999999994: senza arrotondare prima, si leggerebbe 40%.
    expect(percentOf(4.1, 10)).toBe(41)
    expect(percentOf(8.7, 10)).toBe(87)
    expect(percentOf(79.99, 100)).toBe(79)
    expect(percentOf(7.99, 10)).toBe(79)
    expect(percentOf(0.29, 1)).toBe(29)
    expect(shareText(4.1, 10, 'GB')).toBe('4,1 GB su 10 GB (41%)')
    // E la soglia non cambia.
    expect(nearLimit(7.99, 10)).toBe(false)
    expect(nearLimit(8, 10)).toBe(true)
    expect(nearLimit(79.99, 100)).toBe(false)
  })

  it('«82.000 su 100.000 (82%)», coi punti delle migliaia e la virgola dei decimali', () => {
    expect(shareText(82_000, 100_000)).toBe('82.000 su 100.000 (82%)')
    expect(shareText(0, 1_000)).toBe('0 su 1.000 (0%)')
    expect(shareText(7.5, 10, 'GB')).toBe('7,5 GB su 10 GB (75%)')
    expect(shareText(1_600, 2_000, 'minuti')).toBe('1.600 minuti su 2.000 minuti (80%)')
    expect(shareText(1_234_567, 10_000_000)).toBe('1.234.567 su 10.000.000 (12%)')
  })
})

describe('i quattro limiti letti a mano', () => {
  it('sono quelli del cartamodello, e il numero di ognuno', () => {
    expect(MANUAL_LIMITS.map(({ key, max, daily }) => ({ key, max, daily }))).toEqual([
      { key: 'requests', max: 100_000, daily: true },
      { key: 'kvWrites', max: 1_000, daily: true },
      { key: 'b2', max: 10, daily: false },
      { key: 'actions', max: 2_000, daily: false },
    ])
  })

  it('ogni riga di «Salute» dice che è un controllo a mano, e le righe sono quattro, diverse', () => {
    const pieces = MANUAL_LIMITS.map(({ piece }) => piece)
    for (const piece of pieces) expect(piece).toContain('(a mano)')
    expect(new Set(pieces).size).toBe(4)
    // Le scritture si dicono «sul sito», come la loro riga nella scheda.
    expect(limit('kvWrites')).toMatchObject({
      piece: 'Scritture sul sito nel giorno peggiore (a mano)',
      label: 'scritture sul sito in un giorno',
    })
  })

  const today = '2027-01-20'
  /** Una riga come la scrive una persona, con le sue stranezze. */
  const row = (quanto: unknown, worst: unknown = '2027-01-14', checked: unknown = '2027-01-18') => ({
    quanto,
    worst,
    checked,
  })
  const health = (key: ManualLimit['key'], given: ReturnType<typeof row>) =>
    manualLimitHealth(limit(key), given, today, toCalendarDate)

  it('sotto l’80%: a posto, col numero, il giorno peggiore e la data del controllo', () => {
    expect(health('requests', row(62_000))).toEqual({
      piece: limit('requests').piece,
      status: 'a posto',
      note: '62.000 su 100.000 (62%), nel giorno peggiore del mese: 14/01/2027.',
      checkedOn: '2027-01-18',
    })
  })

  it('dall’80%, in giallo, e la nota dice perché', () => {
    const health80 = health('requests', row(80_000))
    expect(health80.status).toBe('da guardare')
    expect(health80.note).toBe(
      '80.000 su 100.000 (80%), nel giorno peggiore del mese: 14/01/2027. A 100.000 il sito smette di rispondere ' +
        'fino alla notte.',
    )
    expect(health('requests', row(79_999)).status).toBe('a posto')
    expect(health('requests', row(80_001)).status).toBe('da guardare')
  })

  it.each([
    { key: 'kvWrites' as const, under: 799, at: 800, over: 801 },
    { key: 'b2' as const, under: 7.99, at: 8, over: 8.01 },
    { key: 'actions' as const, under: 1599, at: 1600, over: 1601 },
  ])('il confine di $key: appena sotto, all’80% e appena sopra', ({ key, under, at, over }) => {
    expect(health(key, row(under)).status).toBe('a posto')
    expect(health(key, row(at)).status).toBe('da guardare')
    expect(health(key, row(over)).status).toBe('da guardare')
  })

  it('lo spazio e i minuti non hanno il giorno peggiore: la nota non lo chiede e non lo scrive', () => {
    expect(health('b2', row(3.4, ''))).toEqual({
      piece: limit('b2').piece,
      status: 'a posto',
      note: '3,4 GB su 10 GB (34%).',
      checkedOn: '2027-01-18',
    })
    expect(health('actions', row(120, '')).note).toBe('120 minuti su 2.000 minuti (6%).')
  })

  it('un limite del giorno senza il giorno peggiore è incompleto: da guardare', () => {
    const missing = health('requests', row(62_000, ''))
    expect(missing.status).toBe('da guardare')
    expect(missing.note).toBe(
      '62.000 su 100.000 (62%). Manca il giorno peggiore del mese: scrivilo nella colonna «giorno peggiore», come ' +
        '14/01/2027.',
    )
  })

  it.each([
    { name: 'il testo', cell: 'un sacco' },
    { name: 'un numero negativo', cell: -1 },
    { name: 'una data', cell: new Date('2027-01-14T10:00:00Z') },
    { name: 'un numero con testo', cell: '62.000 circa' },
  ])('quanto non si legge ($name): da guardare, e niente percentuale', ({ cell }) => {
    const bad = health('requests', row(cell))
    expect(bad.status).toBe('da guardare')
    expect(bad.note).not.toContain('%')
    expect(bad.note).toContain('«quanto»')
  })

  it.each([
    { name: 'un testo', cell: '82.000', value: 82_000 },
    { name: 'senza punti', cell: '82000', value: 82_000 },
    { name: 'con uno spazio', cell: '82 000', value: 82_000 },
    { name: 'un numero del Foglio', cell: 82_000, value: 82_000 },
  ])('legge il numero scritto a mano: $name', ({ cell, value }) => {
    expect(health('requests', row(cell)).note).toContain(`${shareText(value, 100_000)}`)
  })

  it('i decimali dello spazio: con la virgola e come numero del Foglio; col punto non si legge, come altrove', () => {
    for (const cell of ['7,5', 7.5]) expect(health('b2', row(cell, '')).note).toContain('7,5 GB su 10 GB (75%)')
    expect(health('b2', row('7.5', '')).status).toBe('da guardare')
  })

  it('solo lo spazio ha i decimali: gli altri tre si contano a numeri interi', () => {
    expect(MANUAL_LIMITS.filter(({ decimals }) => decimals).map(({ key }) => key)).toEqual(['b2'])
  })

  // Il collaudo del 26/11: «62,000», copiato da un pannello in inglese, si leggeva 62 e la riga restava verde.
  it.each([
    { key: 'requests' as const, cell: '62,000' },
    { key: 'requests' as const, cell: '62,5' },
    { key: 'kvWrites' as const, cell: '1,200' },
    { key: 'actions' as const, cell: '1,600' },
    { key: 'requests' as const, cell: 62.5 },
  ])('un numero con la virgola dove va un intero ($key, $cell): da guardare, senza percentuale', ({ key, cell }) => {
    const odd = health(key, row(cell))
    expect(odd.status).toBe('da guardare')
    expect(odd.note).not.toContain('%')
    expect(odd.checkedOn).toBe('2027-01-18')
    expect(odd.note).toBe(
      `In «quanto» c’è «${String(cell)}»: qui va un numero intero, senza virgola. Nei pannelli in inglese la virgola ` +
        'separa le migliaia: 62,000 si scrive 62000 o 62.000.',
    )
  })

  it('mai scritto: la riga dice cosa fare, senza un numero inventato', () => {
    for (const key of ['requests', 'kvWrites'] as const) {
      const never = health(key, { quanto: '', worst: '', checked: '' })
      expect(never.status).toBe('da guardare')
      expect(never.checkedOn).toBeNull()
      expect(never.note).toBe(
        'Non è ancora stato controllato. Una volta al mese guarda sul pannello di Cloudflare il giorno peggiore del ' +
          'mese e scrivi il numero e il giorno nella scheda «Controlli a mano», alla riga ' +
          `«${limit(key).label}».`,
      )
    }
    expect(health('requests', { quanto: '', worst: '', checked: '' }).note).toContain(
      'alla riga «richieste al sito in un giorno».',
    )
    for (const key of ['b2', 'actions'] as const) {
      const never = health(key, { quanto: '', worst: '', checked: '' })
      expect(never.status).toBe('da collegare')
      expect(never.checkedOn).toBeNull()
      expect(never.note).toBe(
        'Previsto, quando la copia di ogni notte sarà accesa. Niente da controllare, niente da fare.',
      )
    }
  })

  it('il numero c’è e la data del controllo no: da guardare, e il numero resta leggibile', () => {
    const half = health('requests', { quanto: 62_000, worst: '2027-01-14', checked: '' })
    expect(half.status).toBe('da guardare')
    expect(half.checkedOn).toBeNull()
    expect(half.note).toContain('62.000 su 100.000 (62%)')
    expect(half.note).toContain('la data del controllo')
  })

  it.each([
    { name: 'il giorno 40', checked: '2026-12-11', status: 'a posto' },
    { name: 'il giorno 41', checked: '2026-12-10', status: 'da guardare' },
  ])('dopo 40 giorni il controllo è vecchio: $name', ({ checked, status }) => {
    // Dal 20/01/2027: 2026-12-11 è a 40 giorni, 2026-12-10 a 41.
    expect(MANUAL_CHECK_DAYS).toBe(40)
    const old = health('requests', row(62_000, '2026-12-05', checked))
    expect(old.status).toBe(status)
    if (status === 'da guardare')
      expect(old.note).toBe(
        '62.000 su 100.000 (62%), nel giorno peggiore del mese: 05/12/2026. L’ultimo controllo è di 41 giorni fa: ' +
          'rifallo e scrivi i numeri nuovi nella scheda «Controlli a mano».',
      )
  })

  it('una data del controllo nel futuro non vale: da guardare', () => {
    const future = health('requests', row(62_000, '2027-01-14', '2027-01-21'))
    expect(future.status).toBe('da guardare')
    expect(future.note).toContain('futuro')
    // Oggi stesso vale.
    expect(health('requests', row(62_000, '2027-01-14', today)).status).toBe('a posto')
  })

  it('una data che non si legge: da guardare, e lo dice', () => {
    const bad = health('requests', row(62_000, '2027-01-14', 'ieri'))
    expect(bad.status).toBe('da guardare')
    expect(bad.note).toMatch(/la data del controllo non si legge/i)
    const badWorst = health('requests', row(62_000, 'boh', '2027-01-18'))
    expect(badWorst.status).toBe('da guardare')
    expect(badWorst.note).toMatch(/il giorno peggiore del mese non si legge/i)
  })

  it('legge le date come le scrive una persona o il Foglio', () => {
    expect(health('requests', row(62_000, '14/01/2027', '18/01/2027')).checkedOn).toBe('2027-01-18')
    const date = new Date('2027-01-17T23:30:00Z') // a Roma è già il 18
    expect(
      manualLimitHealth(limit('requests'), row(62_000, date, date), today, (instant) =>
        instant.getTime() === date.getTime() ? '2027-01-18' : '1970-01-01',
      ).checkedOn,
    ).toBe('2027-01-18')
  })

  it('il giorno peggiore dopo il controllo non torna: da guardare', () => {
    const odd = health('requests', row(62_000, '2027-01-19', '2027-01-18'))
    expect(odd.status).toBe('da guardare')
    expect(odd.note).toMatch(/il giorno peggiore \(19\/01\/2027\) viene dopo il controllo/i)
  })

  it('una parte sola scritta: il numero e non il resto, o il giorno peggiore e non il numero', () => {
    // Il numero che manca, con la data e il giorno peggiore già scritti.
    const noNumber = health('requests', { quanto: '', worst: '2027-01-14', checked: '2027-01-18' })
    expect(noNumber.status).toBe('da guardare')
    expect(noNumber.note).toMatch(/manca il numero/i)
    // Solo un giorno peggiore che non si legge, senza altro: si dice, non si tratta da «mai controllato».
    const onlyOdd = health('requests', { quanto: '', worst: 'boh', checked: '' })
    expect(onlyOdd.note).not.toContain('Non è ancora stato controllato')
    expect(onlyOdd.status).toBe('da guardare')
  })
})

describe('la scheda «Controlli a mano»', () => {
  const today = '2027-01-20'
  const sheet = SHEETS.manualChecks
  const book = (...rows: unknown[][]) => memoryWorkbook({ [sheet.name]: [[...sheet.columns], ...rows] })
  const read = (workbook: ReturnType<typeof book>) => readManualChecks(workbook, today, toCalendarDate)
  const rowOf = (workbook: ReturnType<typeof book>, key: ManualLimit['key']) =>
    read(workbook).find(({ piece }) => piece === limit(key).piece)
  /** Le quattro righe come le crea la preparazione, con ciò che una persona ci ha scritto. */
  const filled = (written: Partial<Record<ManualLimit['key'], unknown[]>> = {}) =>
    book(...MANUAL_LIMITS.map(({ key, label }) => [label, ...(written[key] ?? ['', '', ''])]))

  it('le colonne sono quattro: il controllo, quanto, il giorno peggiore e il giorno in cui si è guardato', () => {
    expect(sheet.name).toBe('Controlli a mano')
    expect(sheet.columns).toEqual(['controllo', 'quanto', 'giorno peggiore', 'fatto il'])
  })

  it('dà sempre le quattro righe, nell’ordine, anche con la scheda vuota', () => {
    const pieces = MANUAL_LIMITS.map(({ piece }) => piece)
    expect(read(filled()).map(({ piece }) => piece)).toEqual(pieces)
    expect(read(book()).map(({ piece }) => piece)).toEqual(pieces)
  })

  it('legge ogni riga dal suo nome, qualunque sia l’ordine; maiuscole e spazi attorno non contano', () => {
    const workbook = book(
      [` ${limit('b2').label.toUpperCase()} `, '8,5', '', '18/01/2027'],
      [limit('requests').label, '62.000', '14/01/2027', '18/01/2027'],
    )
    expect(rowOf(workbook, 'requests')).toMatchObject({ status: 'a posto', checkedOn: '2027-01-18' })
    expect(rowOf(workbook, 'b2')).toMatchObject({ status: 'da guardare', checkedOn: '2027-01-18' })
    expect(rowOf(workbook, 'b2')?.note).toContain('8,5 GB su 10 GB (85%)')
  })

  it('ogni limite ha la sua riga e i suoi numeri', () => {
    const workbook = filled({
      requests: ['80.000', '14/01/2027', '18/01/2027'],
      kvWrites: ['799', '15/01/2027', '18/01/2027'],
      b2: ['3', '', '18/01/2027'],
      actions: ['1.600', '', '18/01/2027'],
    })
    expect(read(workbook).map(({ status }) => status)).toEqual(['da guardare', 'a posto', 'a posto', 'da guardare'])
  })

  it('una riga che manca: da guardare, con il nome da rimettere; le altre si leggono lo stesso', () => {
    const workbook = book([limit('requests').label, '62.000', '14/01/2027', '18/01/2027'])
    expect(rowOf(workbook, 'requests')?.status).toBe('a posto')
    expect(rowOf(workbook, 'kvWrites')).toEqual({
      piece: limit('kvWrites').piece,
      status: 'da guardare',
      note: `Nella scheda «Controlli a mano» manca la riga «${limit('kvWrites').label}»: rimettila, con questo nome.`,
      checkedOn: null,
    })
  })

  it('due righe con lo stesso nome: da guardare, senza scegliere', () => {
    const workbook = book(
      [limit('requests').label, '62.000', '14/12/2026', '18/12/2026'],
      [limit('requests').label, '95.000', '14/01/2027', '18/01/2027'],
    )
    expect(rowOf(workbook, 'requests')).toMatchObject({ status: 'da guardare', checkedOn: null })
    expect(rowOf(workbook, 'requests')?.note).toContain('ci sono 2 righe')
    expect(rowOf(workbook, 'requests')?.note).not.toContain('%')
  })

  it('senza la scheda: da collegare, e dice chi la crea', () => {
    for (const row of readManualChecks(memoryWorkbook({}), today, toCalendarDate)) {
      expect(row.status).toBe('da collegare')
      expect(row.checkedOn).toBeNull()
      expect(row.note).toBe(
        'Nel Foglio contenuti manca la scheda «Controlli a mano»: la crea setupBussola, dall’editor.',
      )
    }
  })

  it('senza una colonna: da guardare, e dice quale', () => {
    const workbook = memoryWorkbook({
      [sheet.name]: [
        ['controllo', 'quanto', 'fatto il'],
        ['x', '1', ''],
      ],
    })
    for (const row of readManualChecks(workbook, today, toCalendarDate)) {
      expect(row.status).toBe('da guardare')
      expect(row.checkedOn).toBeNull()
      expect(row.note).toContain('manca la colonna «giorno peggiore»')
    }
  })

  it('un errore del servizio non è una scheda sbagliata: esce com’è', () => {
    const workbook = {
      values: () => {
        throw new Error('Service Spreadsheets failed')
      },
    }
    expect(() => readManualChecks(workbook, today, toCalendarDate)).toThrow('Service Spreadsheets failed')
  })
})
