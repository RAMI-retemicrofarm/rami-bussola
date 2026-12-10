import { romeDate, type CalendarDate } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import {
  countRefusal,
  dayBefore,
  DOOR_REFUSALS,
  DOOR_REFUSALS_WATCH,
  readRefusals,
  refusalsHealth,
  REFUSAL_SECONDS,
  startRefusals,
  writeRefusals,
  type RefusalDeps,
  type RefusalsRead,
} from './door-refusals.ts'
import { DOOR_REFUSAL_WORDS, SOCI_SHEETS, type DoorRefusal } from './members.ts'
import { memoryWorkbook } from './memory.ts'

/** Domenica 22/11/2026, le 14:00:00 a Roma. */
const NOW = new Date('2026-11-22T13:00:00Z')
const SECOND = 1000
const MINUTE = 60 * SECOND
const SHEET = SOCI_SHEETS.doorRefusals.name
const later = (ms: number) => new Date(NOW.getTime() + ms)

/** La cache dello script come la dà Google: un valore scaduto non c'è più, e allora vale 0. */
function scriptCache() {
  const values = new Map<string, { value: number; until: number }>()
  let clock = NOW.getTime()
  return {
    values,
    setClock: (now: Date) => void (clock = now.getTime()),
    counter: {
      get: (key: string) => {
        const found = values.get(key)
        return found && found.until > clock ? found.value : 0
      },
      set: (key: string, value: number, seconds: number) =>
        void values.set(key, { value, until: clock + seconds * 1000 }),
    },
  }
}

type Options = {
  sheets?: Record<string, unknown[][]>
  lockBusy?: boolean
  sociFails?: boolean
  /** La chiamata ad appendRow che non riesce, contando da 1. */
  failingAppend?: number
  saveFails?: boolean
}

/** La porta che conta i rifiuti, coi servizi finti. La cache, il Foglio e il registro restano fra un rifiuto e l'altro. */
function door({
  sheets = { [SHEET]: [[...SOCI_SHEETS.doorRefusals.columns]] },
  lockBusy = false,
  sociFails = false,
  failingAppend = 0,
  saveFails = false,
}: Options = {}) {
  const workbook = memoryWorkbook(sheets)
  const append = workbook.appendRow.bind(workbook)
  let appends = 0
  workbook.appendRow = (sheet, values) => {
    if (++appends === failingAppend) throw new Error('Servizio Fogli non disponibile')
    append(sheet, values)
  }
  const cache = scriptCache()
  const log: string[] = []
  let opens = 0
  let locks = 0
  let saves = 0
  const deps = (now: Date): RefusalDeps => {
    cache.setClock(now)
    return {
      now,
      toCalendarDate: romeDate,
      counter: cache.counter,
      log: (line) => void log.push(line),
      withLockNow: (run) => {
        locks++
        return lockBusy ? { locked: false } : { locked: true, value: run() }
      },
      openRefusals: () => {
        opens++
        if (sociFails) throw new Error('Documento id-del-foglio non trovato per lucia.abate@example.org')
        return workbook
      },
      saveRefusals: () => {
        saves++
        if (saveFails) throw new Error('Servizio Fogli non disponibile')
      },
    }
  }
  /** Un rifiuto, come lo fa la porta: prima il conto, poi la scrittura, se è il momento. */
  const refuse = (why: DoorRefusal, now = NOW) => {
    const current = deps(now)
    countRefusal(current, why)
    writeRefusals(current)
  }
  const rows = () => (workbook.sheets[SHEET] ?? []).slice(1)
  /** La riga di un giorno, coi motivi per nome. */
  const row = (day: CalendarDate) => {
    const columns = SOCI_SHEETS.doorRefusals.columns
    const found = rows().find((cells) => cells[0] === day)
    return found ? Object.fromEntries(columns.map((column, i) => [column, found[i]])) : null
  }
  return { workbook, cache, log, deps, refuse, rows, row, opens: () => opens, locks: () => locks, saves: () => saves }
}

const zeros = () => Object.fromEntries(Object.values(DOOR_REFUSAL_WORDS).map((word) => [word, 0]))

describe('i motivi', () => {
  it('le colonne della scheda: i motivi di T9, poi quelli di T10, già tutti anche per la seconda sessione', () => {
    expect(SOCI_SHEETS.doorRefusals.columns).toEqual([
      'giorno',
      'segreto mancante',
      'segreto troppo corto',
      'forma',
      'scaduta',
      'firma',
      'troppe',
      'ripetuta',
      'contenuto',
      'socio che non entra',
      'impegno non aperto',
      "gruppo che non c'è",
      "non è l'incaricato",
      'non è chi verifica',
      'scritto alle',
    ])
  })
})

describe('il conto dei rifiuti nella porta', () => {
  it('il primo rifiuto va subito nella scheda: la riga del giorno, il motivo, gli altri a zero e l’ora', () => {
    const o = door()
    o.refuse('signature')
    expect(o.row('2026-11-22')).toEqual({ giorno: '2026-11-22', ...zeros(), firma: 1, 'scritto alle': NOW })
    expect(o.opens()).toBe(1)
    expect(o.saves()).toBe(1)
  })

  it('nello stesso minuto i rifiuti dopo il primo restano nella cache, e il minuto dopo vanno tutti nella scheda', () => {
    const o = door()
    for (let n = 0; n < 50; n++) o.refuse('shape', later(n * SECOND))
    expect(o.row('2026-11-22')?.forma).toBe(1)
    expect(o.opens()).toBe(1)
    o.refuse('expired', later(MINUTE + 5 * SECOND))
    expect(o.row('2026-11-22')).toMatchObject({ forma: 50, scaduta: 1, 'scritto alle': later(MINUTE + 5 * SECOND) })
    expect(o.rows()).toHaveLength(1)
    expect(o.opens()).toBe(2)
  })

  it('una scrittura che non trova niente da scrivere non apre il Foglio', () => {
    const o = door()
    o.refuse('content')
    // Il minuto dopo, senza rifiuti nuovi nella cache: un'altra esecuzione lo prova, e non apre niente.
    writeRefusals(o.deps(later(MINUTE)))
    expect(o.opens()).toBe(1)
  })

  it('ogni giorno ha la sua riga, e i rifiuti di ieri rimasti nella cache vanno nella riga di ieri', () => {
    const o = door()
    const night = new Date('2026-11-22T22:59:30Z') // le 23:59:30 a Roma
    o.refuse('repeated', night)
    o.refuse('repeated', new Date('2026-11-22T22:59:50Z')) // stesso minuto: resta nella cache
    o.refuse('tooMany', new Date('2026-11-22T23:00:10Z')) // le 00:00:10 di lunedì
    expect(o.row('2026-11-22')).toMatchObject({ ripetuta: 2, troppe: 0 })
    expect(o.row('2026-11-23')).toMatchObject({ ripetuta: 0, troppe: 1 })
    expect(o.rows().map((cells) => cells[0])).toEqual(['2026-11-22', '2026-11-23'])
  })

  it('col lucchetto della porta occupato il conto resta nella cache, e passa alla volta dopo', () => {
    const busy = door({ lockBusy: true })
    busy.refuse('signature')
    expect(busy.rows()).toEqual([])
    expect(busy.opens()).toBe(0)
    const o = door()
    o.cache.values.clear()
    for (const [key, value] of busy.cache.values) o.cache.values.set(key, value)
    o.refuse('signature', later(MINUTE))
    expect(o.row('2026-11-22')?.firma).toBe(2)
  })

  it('se il Foglio non si apre, il conto torna nella cache, e nel registro c’è un testo fisso', () => {
    const failing = door({ sociFails: true })
    failing.refuse('shape')
    failing.refuse('shape', later(MINUTE))
    expect(failing.log).toEqual([
      'porta: il conto dei rifiuti non si è scritto nel Foglio soci: resta nella cache, per il minuto dopo',
      'porta: il conto dei rifiuti non si è scritto nel Foglio soci: resta nella cache, per il minuto dopo',
    ])
    expect(failing.log.join(' ')).not.toMatch(/id-del-foglio|example\.org/)
    // Quando il Foglio torna, ci vanno tutti e due.
    const o = door()
    for (const [key, value] of failing.cache.values) o.cache.values.set(key, value)
    writeRefusals(o.deps(later(2 * MINUTE)))
    expect(o.row('2026-11-22')?.forma).toBe(2)
  })

  it('una scrittura riuscita a metà rimette nella cache solo ciò che non è entrato: niente contato due volte', () => {
    const o = door({ failingAppend: 2 })
    o.refuse('repeated', new Date('2026-11-22T22:59:30Z')) // le 23:59:30 a Roma: la riga di domenica, scritta
    o.refuse('repeated', new Date('2026-11-22T22:59:50Z')) // stesso minuto: resta nella cache
    // Le 00:00:10 di lunedì: la riga di domenica prende il secondo rifiuto, quella di lunedì non si scrive.
    o.refuse('tooMany', new Date('2026-11-22T23:00:10Z'))
    expect(o.row('2026-11-22')?.ripetuta).toBe(2)
    expect(o.row('2026-11-23')).toBeNull()
    o.refuse('tooMany', new Date('2026-11-22T23:01:10Z'))
    expect(o.row('2026-11-22')?.ripetuta).toBe(2)
    expect(o.row('2026-11-23')?.troppe).toBe(2)
    expect(o.log).toEqual([
      'porta: il conto dei rifiuti non si è scritto nel Foglio soci: resta nella cache, per il minuto dopo',
    ])
  })

  it('se il Foglio non salva, il conto torna tutto nella cache: meglio un minuto contato due volte che perso', () => {
    const o = door({ saveFails: true })
    o.refuse('signature')
    expect(o.saves()).toBe(1)
    expect(o.deps(NOW).counter.get('rifiuti:2026-11-22:signature')).toBe(1)
    expect(o.log).toEqual([
      'porta: il conto dei rifiuti non si è scritto nel Foglio soci: resta nella cache, per il minuto dopo',
    ])
  })

  it('se manca la scheda il conto resta nella cache, e il registro dice di lanciare setupSoci', () => {
    const o = door({ sheets: {} })
    o.refuse('noSecret')
    expect(o.log).toEqual([
      'porta: nel Foglio soci manca la scheda «Rifiuti della porta»: la crea setupSoci, dal motore. Il conto resta nella cache',
    ])
    expect(o.deps(NOW).counter.get('rifiuti:2026-11-22:noSecret')).toBe(1)
  })

  it('se alla scheda manca una colonna non scrive niente, e il conto resta nella cache', () => {
    const columns = SOCI_SHEETS.doorRefusals.columns.filter((column) => column !== 'firma')
    const o = door({ sheets: { [SHEET]: [[...columns]] } })
    o.refuse('signature')
    expect(o.rows()).toEqual([])
    expect(o.deps(NOW).counter.get('rifiuti:2026-11-22:signature')).toBe(1)
  })

  it('aggiunge alla riga che c’è già, anche quando il giorno nel Foglio è una data', () => {
    const header = [...SOCI_SHEETS.doorRefusals.columns]
    // Il Foglio fa del «2026-11-22» scritto dalla porta una data: la mezzanotte di Roma.
    const written = new Date('2026-11-21T23:00:00Z')
    const old: unknown[] = header.map((column) => (column === 'giorno' ? written : column === 'scritto alle' ? NOW : 0))
    old[header.indexOf('forma')] = 4
    const o = door({ sheets: { [SHEET]: [header, old] } })
    o.refuse('shape', later(MINUTE))
    expect(o.rows()).toHaveLength(1)
    expect(o.rows()[0]?.[header.indexOf('forma')]).toBe(5)
  })

  it('nella cache e nella scheda ci sono solo il giorno, il motivo, il numero e l’ora: niente della richiesta', () => {
    const o = door()
    for (const why of DOOR_REFUSALS) o.refuse(why, later(DOOR_REFUSALS.indexOf(why) * MINUTE))
    for (const key of o.cache.values.keys()) expect(key).toMatch(/^rifiuti:(\d{4}-\d{2}-\d{2}:[a-zA-Z]+|scritti:\d+)$/)
    for (const cells of o.rows())
      for (const cell of cells)
        expect(typeof cell === 'number' || cell instanceof Date || cell === '2026-11-22').toBe(true)
  })

  it('il conto nella cache dura 6 ore dall’ultimo rifiuto, il massimo che la cache di Google tiene', () => {
    expect(REFUSAL_SECONDS).toBe(21_600)
    const o = door({ lockBusy: true })
    o.refuse('content')
    expect(o.cache.values.get('rifiuti:2026-11-22:content')?.until).toBe(NOW.getTime() + 21_600 * SECOND)
  })
})

describe('il giorno prima', () => {
  it.each([
    ['2026-11-22', '2026-11-21'],
    ['2026-12-01', '2026-11-30'],
    ['2027-01-01', '2026-12-31'],
    ['2028-03-01', '2028-02-29'],
    // I due cambi dell'ora: un giorno di 25 ore e uno di 23 restano giorni.
    ['2026-10-26', '2026-10-25'],
    ['2027-03-29', '2027-03-28'],
  ])('di %s è %s', (day, before) => {
    expect(dayBefore(day)).toBe(before)
  })
})

describe('setupPorta, la riga di partenza', () => {
  it('scrive la riga di oggi a zero, se non c’è', () => {
    const o = door()
    expect(startRefusals(o.workbook, { now: NOW, toCalendarDate: romeDate })).toBe('started')
    expect(o.row('2026-11-22')).toEqual({ giorno: '2026-11-22', ...zeros(), 'scritto alle': NOW })
  })

  it('lascia com’è la riga che c’è già', () => {
    const o = door()
    o.refuse('expired')
    expect(startRefusals(o.workbook, { now: later(MINUTE), toCalendarDate: romeDate })).toBe('already')
    expect(o.rows()).toHaveLength(1)
    expect(o.row('2026-11-22')?.scaduta).toBe(1)
  })

  it('senza la scheda non scrive niente, e lo dice', () => {
    const o = door({ sheets: {} })
    expect(startRefusals(o.workbook, { now: NOW, toCalendarDate: romeDate })).toBe('missing')
  })
})

/** La scheda letta dal motore, con le righe date. */
function read(rows: unknown[][], columns: readonly string[] = SOCI_SHEETS.doorRefusals.columns): RefusalsRead {
  return readRefusals(memoryWorkbook({ [SHEET]: [[...columns], ...rows] }), romeDate)
}

/** Una riga della scheda coi motivi dati, gli altri a zero. */
function line(day: unknown, counts: Partial<Record<DoorRefusal, unknown>> = {}): unknown[] {
  return SOCI_SHEETS.doorRefusals.columns.map((column) => {
    if (column === 'giorno') return day
    if (column === 'scritto alle') return NOW
    const why = DOOR_REFUSALS.find((key) => DOOR_REFUSAL_WORDS[key] === column)
    return why ? (counts[why] ?? 0) : ''
  })
}

describe('il motore legge il conto', () => {
  it('senza la scheda', () => {
    expect(readRefusals(memoryWorkbook({}), romeDate)).toEqual({ kind: 'missing' })
  })

  it('una scheda che Google non riesce a leggere: non lancia, e lo dice', () => {
    const workbook = {
      values: () => {
        throw new Error('Servizio Fogli non disponibile')
      },
      setCell: () => undefined,
      appendRow: () => undefined,
    }
    expect(readRefusals(workbook, romeDate)).toEqual({ kind: 'unreadable', message: 'Servizio Fogli non disponibile' })
  })

  it('con una colonna che manca', () => {
    const columns = SOCI_SHEETS.doorRefusals.columns.filter((column) => column !== 'troppe')
    expect(read([], columns)).toEqual({
      kind: 'unreadable',
      message: '«Rifiuti della porta»: manca la colonna «troppe».',
    })
  })

  it('il giorno scritto come data, come testo o all’italiana, e le righe dello stesso giorno sommate', () => {
    const outcome = read([
      line(new Date('2026-11-21T23:00:00Z'), { shape: 2 }),
      line('22/11/2026', { shape: 1, signature: 1 }),
      line('2026-11-21', { tooMany: 7 }),
    ])
    expect(outcome.kind).toBe('read')
    if (outcome.kind !== 'read') return
    expect(outcome.days.get('2026-11-22')).toMatchObject({ shape: 3, signature: 1, tooMany: 0 })
    expect(outcome.days.get('2026-11-21')).toMatchObject({ tooMany: 7 })
    expect(outcome.lastDay).toBe('2026-11-22')
  })

  it('una cella che non è un numero vale zero, e una riga senza giorno non conta', () => {
    const outcome = read([line('2026-11-22', { shape: 'tante', expired: -3, content: '2' }), line('', { shape: 9 })])
    if (outcome.kind !== 'read') throw new Error(outcome.kind)
    expect(outcome.days.get('2026-11-22')).toMatchObject({ shape: 0, expired: 0, content: 2 })
    expect(outcome.days.size).toBe(1)
  })
})

describe('la riga di «Salute»', () => {
  const today = '2026-11-22'
  const health = (rows: unknown[][]) => refusalsHealth(read(rows), today)

  it('senza la scheda: da collegare, con setupSoci', () => {
    expect(refusalsHealth({ kind: 'missing' }, today)).toEqual({
      status: 'da collegare',
      note: 'Nel Foglio soci manca la scheda «Rifiuti della porta»: la crea setupSoci, dall’editor.',
    })
  })

  it('con la scheda che non si legge: ferma, col perché', () => {
    expect(refusalsHealth({ kind: 'unreadable', message: 'manca la colonna «troppe».' }, today)).toEqual({
      status: 'ferma',
      note: 'La scheda «Rifiuti della porta» non si legge: manca la colonna «troppe».',
    })
  })

  it('con la scheda vuota: la porta non ha ancora cominciato a contare', () => {
    expect(health([])).toEqual({
      status: 'da collegare',
      note: 'La porta non ha ancora scritto il conto: comincia quando, dopo averla ricaricata, lanci setupPorta dal suo editor.',
    })
  })

  it('a zero, oggi e ieri: a posto', () => {
    expect(health([line('2026-11-21'), line(today)])).toEqual({
      status: 'a posto',
      note: 'Né oggi né ieri la porta ha rifiutato richieste.',
      updatedOn: today,
    })
  })

  it('i giorni prima di ieri non contano', () => {
    expect(health([line('2026-11-20', { signature: 40 })])).toMatchObject({
      status: 'a posto',
      updatedOn: '2026-11-20',
    })
  })

  it('pochi rifiuti che capitano: a posto, coi motivi', () => {
    expect(health([line('2026-11-21', { expired: 1 }), line(today, { expired: 2, repeated: 1 })])).toEqual({
      status: 'a posto',
      note:
        'Richieste rifiutate oggi: 3 (2 scadute, 1 ripetuta); ieri: 1 scaduta. Poche così capitano, per esempio con ' +
        'una rete lenta, o con un impegno appena preso che il sito mostrava ancora aperto: niente da fare.',
      updatedOn: today,
    })
  })

  it('i rifiuti di T10 si dicono coi loro motivi, e pochi sono a posto: il sito può essere indietro sul Foglio', () => {
    const outcome = health([
      line(today, { notOpen: 2, cannotEnter: 1, noGroup: 1 }),
      line('2026-11-21', { notAssignee: 1, notVerifier: 2 }),
    ])
    expect(outcome).toEqual({
      status: 'a posto',
      note:
        'Richieste rifiutate oggi: 4 (2 per impegni non aperti, 1 da un socio che non può entrare, 1 per un gruppo ' +
        'che non c’è); ieri: 3 (2 da chi non verifica la consegna, 1 da chi non è l’incaricato). Poche così ' +
        'capitano, per esempio con una rete lenta, o con un impegno appena preso che il sito mostrava ancora ' +
        'aperto: niente da fare.',
      updatedOn: today,
    })
    expect(health([line(today, { cannotEnter: 1 })]).note).toContain('1 da un socio che non può entrare;')
    expect(health([line(today, { cannotEnter: 2, noGroup: 2 })]).note).toContain(
      '4 (2 da soci che non possono entrare, 2 per gruppi che non ci sono)',
    )
    expect(health([line(today, { notOpen: 21 })]).status).toBe('da guardare')
  })

  it('una sola firma sbagliata: da guardare, perché di solito i due segreti sono diversi', () => {
    expect(health([line(today, { signature: 1 })])).toMatchObject({
      status: 'da guardare',
      note:
        'Richieste rifiutate oggi: 1 con la firma sbagliata; ieri: nessuna. Le firme non tornano: di solito il ' +
        'segreto della porta e quello su Cloudflare non sono uguali, e nessun socio riceve il link nuovo, né può ' +
        'candidarsi o chiedere di entrare in un gruppo. Va rifatto, uguale nei due posti (istruzioni «La porta di ' +
        'servizio», «Il segreto e le proprietà»).',
    })
  })

  it.each<DoorRefusal>(['noSecret', 'shortSecret'])(
    'un solo rifiuto per %s: da guardare, la porta rifiuta tutto',
    (why) => {
      const outcome = health([line(today, { [why]: 1, signature: 3 })])
      expect(outcome.status).toBe('da guardare')
      expect(outcome.note).toContain(
        'Alla porta manca il suo segreto, o è troppo corto: così rifiuta anche le richieste del sito, e nessun socio ' +
          'riceve il link nuovo, né può candidarsi o chiedere di entrare in un gruppo. Va rimesso, uguale nella porta ' +
          'e su Cloudflare (istruzioni «La porta di servizio», «Il segreto e le proprietà»).',
      )
      expect(outcome.note).not.toContain('Le firme non tornano')
    },
  )

  it(`più di ${DOOR_REFUSALS_WATCH} rifiuti in un giorno: da guardare; ${DOOR_REFUSALS_WATCH} no`, () => {
    expect(DOOR_REFUSALS_WATCH).toBe(20)
    expect(health([line(today, { tooMany: 15, shape: 5 })]).status).toBe('a posto')
    expect(health([line(today, { tooMany: 200, shape: 30, expired: 1 })])).toMatchObject({
      status: 'da guardare',
      note:
        'Richieste rifiutate oggi: 231 (200 arrivate troppo in fretta, 30 fatte male, 1 scaduta); ieri: nessuna. Sono ' +
        'tante per un giorno: qualcuno manda richieste a raffica. La porta regge, e per queste non manda mail; se ' +
        'dura più di un giorno, avvisa lo sviluppatore (istruzioni «La porta di servizio»).',
    })
  })

  it('un problema solo di ieri resta da guardare, e la nota dice che domani torna a posto', () => {
    const secret = health([line('2026-11-21', { signature: 2 }), line(today)])
    expect(secret.status).toBe('da guardare')
    expect(secret.note).toMatch(/^Richieste rifiutate oggi: nessuna; ieri: 2 con la firma sbagliata\. /)
    expect(secret.note).toMatch(/ È di ieri: se è già sistemato, domani la riga torna a posto da sola\.$/)
    const flood = health([line('2026-11-21', { tooMany: 90 })])
    expect(flood.status).toBe('da guardare')
    expect(flood.note).toMatch(/ È di ieri: se è finita, domani la riga torna a posto da sola\.$/)
  })

  it('con un problema anche oggi la nota non dice che è di ieri', () => {
    const outcome = health([line('2026-11-21', { signature: 2 }), line(today, { signature: 1 })])
    expect(outcome.note).not.toContain('È di ieri')
  })
})
