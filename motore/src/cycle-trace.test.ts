import { romeDateTime } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import {
  collectUnfinished,
  CYCLES_PIECE,
  cyclesRow,
  OPEN_PREFIX,
  openTrace,
  UNFINISHED_KEY,
  type TraceStore,
  type UnfinishedCycle,
} from './cycle-trace.ts'
import { memoryState } from './memory.ts'

// Le 20:23:59 di Roma del 6/12/2026: l'ora di uno dei giri che Google ha chiuso con «Errore» dopo 1.920 secondi.
const START = Date.parse('2026-12-06T19:23:59Z')
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const ID = 'a1b2c3d4'
const KEY = `${START}:${ID}`
const CLOUDFLARE = 'la scrittura su Cloudflare della Riservata e del sito'
const SERVER_ERROR = 'Spiacenti. Si è verificato un errore del server. Attendi e riprova.'
const WHERE = 'Cosa guardare: istruzioni «Il motore della Bussola», «Un giro è rimasto a metà».'

/** Un errore che ferma il giro di proposito, come quello di un contenuto sbagliato. */
class Expected extends Error {}

function bench() {
  const store = memoryState()
  const log: string[] = []
  let clock = START
  const trace = openTrace({
    store,
    started: START,
    id: ID,
    now: () => clock,
    log: (line) => log.push(line),
    expected: (error) => error instanceof Expected,
  })
  const name = `${OPEN_PREFIX}${KEY}`
  return {
    store,
    log,
    trace,
    name,
    tick: (ms: number) => void (clock += ms),
    sign: () => JSON.parse(store.get(name) ?? 'null') as unknown,
  }
}

/** Proprietà che non rispondono, come quando il servizio di Google è giù. */
const broken = (calls: string[] = []): TraceStore => {
  const fail = (what: string) => () => {
    calls.push(what)
    throw new Error('Service Properties failed')
  }
  return { get: fail('get'), set: fail('set'), remove: fail('remove'), names: fail('names') }
}

/** Il segno lasciato da un giro, com'è nelle proprietà. */
const leave = (store: TraceStore, started: number, value: object | string, id = ID) =>
  store.set(`${OPEN_PREFIX}${started}:${id}`, typeof value === 'string' ? value : JSON.stringify(value))

const saved = (store: TraceStore) => JSON.parse(store.get(UNFINISHED_KEY) ?? 'null') as unknown

describe('il segno di un giro', () => {
  it('finché non comincia un passo non scrive niente; poi dice il passo e quando è cominciato', () => {
    const { store, trace, name, tick, sign } = bench()
    expect(store.values.size).toBe(0)
    tick(1_500)
    trace.mark('l’attesa del turno')
    expect([...store.values.keys()]).toEqual([name])
    expect(sign()).toEqual({ step: 'l’attesa del turno', at: START + 1_500 })
  })

  it('a ogni passo si riscrive, e quando il giro arriva in fondo si toglie', () => {
    const { store, trace, tick, sign } = bench()
    trace.mark('l’attesa del turno')
    tick(32_000)
    trace.mark(CLOUDFLARE)
    expect(sign()).toEqual({ step: CLOUDFLARE, at: START + 32_000 })
    trace.close()
    expect(store.values.size).toBe(0)
  })

  it('un giro che non ha segnato niente, chiudendo, non tocca le proprietà', () => {
    const calls: string[] = []
    openTrace({ store: broken(calls), started: START, id: ID, now: () => START, log: () => undefined }).close()
    expect(calls).toEqual([])
  })

  it('se le proprietà non rispondono il giro va avanti, e il registro lo dice una volta sola', () => {
    const log: string[] = []
    const trace = openTrace({
      store: broken(),
      started: START,
      id: ID,
      now: () => START,
      log: (line) => log.push(line),
    })
    expect(() => {
      trace.mark('l’attesa del turno')
      trace.mark('la lettura del Foglio soci')
      trace.failed(new Error(SERVER_ERROR))
      trace.close()
    }).not.toThrow()
    expect(log).toEqual([
      'Il segno del giro non si è scritto (Service Properties failed): il giro va avanti lo stesso.',
      'Il giro si è fermato con un errore durante la lettura del Foglio soci.',
    ])
  })

  /** Proprietà dove togliere fallisce le prime `times` volte, come con un errore passeggero di Google. */
  const stubborn = (times: number) => {
    const memory = memoryState()
    const log: string[] = []
    let left = times
    const store: TraceStore = {
      ...memory,
      remove(name) {
        if (left-- > 0) throw new Error('Service Properties failed')
        memory.remove(name)
      },
    }
    const trace = openTrace({ store, started: START, id: ID, now: () => START, log: (line) => log.push(line) })
    return { memory, log, trace }
  }

  it('se togliere il segno fallisce una volta, riprova: un errore passeggero non lascia il segno di un giro finito', () => {
    const { memory, log, trace } = stubborn(1)
    trace.mark('l’avviso ai referenti')
    trace.close()
    expect(memory.values.size).toBe(0)
    expect(log).toEqual([])
  })

  it('se il segno non si toglie nemmeno riprovando il giro arriva in fondo lo stesso, e il registro lo dice', () => {
    const { memory, log, trace } = stubborn(2)
    trace.mark('l’avviso ai referenti')
    expect(() => trace.close()).not.toThrow()
    expect(memory.values.size).toBe(1)
    expect(log).toEqual(['Il segno del giro non si è tolto (Service Properties failed): il giro va avanti lo stesso.'])
    // Chi chiude un'altra volta riprova, e il registro non si ripete.
    trace.close()
    expect(memory.values.size).toBe(0)
    expect(log).toHaveLength(1)
  })

  it('con un errore il segno resta, col passo dov’era e il messaggio, e il registro dice il passo', () => {
    const { log, trace, tick, sign } = bench()
    trace.mark('la lettura del Foglio soci')
    tick(4_000)
    trace.failed(new Error(SERVER_ERROR))
    // I lavori di dopo il giro, un secondo errore e la chiusura non lo spostano.
    trace.mark('le mail tornate indietro')
    trace.failed(new Error('un altro errore'))
    trace.close()
    expect(sign()).toEqual({ step: 'la lettura del Foglio soci', at: START, error: SERVER_ERROR })
    expect(log).toEqual(['Il giro si è fermato con un errore durante la lettura del Foglio soci.'])
  })

  it('un errore che ferma il giro di proposito non lascia il segno', () => {
    const { store, log, trace } = bench()
    trace.mark('la lettura di «Salute» e dei gruppi')
    trace.failed(new Expected('Manca la scheda «Scadenze».'))
    trace.mark('le mail tornate indietro')
    trace.close()
    expect(store.values.size).toBe(0)
    expect(log).toEqual([])
  })

  it('un messaggio d’errore lungo si accorcia, e ciò che non è un Error si scrive com’è', () => {
    const long = bench()
    long.trace.mark('la lettura del Foglio soci')
    long.trace.failed(new Error('x'.repeat(500)))
    expect(long.sign()).toMatchObject({ error: `${'x'.repeat(159)}…` })
    const plain = bench()
    plain.trace.mark('la lettura del Foglio soci')
    plain.trace.failed('  si è rotto\n qualcosa  ')
    expect(plain.sign()).toMatchObject({ error: 'si è rotto qualcosa' })
  })

  it('di un errore che non è un Error di questo mondo, come quelli dei servizi nel file unito, tiene il messaggio', () => {
    const { trace, sign } = bench()
    trace.mark('l’apertura dei Fogli e dei Moduli')
    trace.failed({ name: 'Exception', message: SERVER_ERROR })
    expect(sign()).toMatchObject({ error: SERVER_ERROR })
  })

  it('un errore che non si lascia leggere non ne lancia un altro: il giro deve uscire col suo', () => {
    const unreadable: unknown[] = [
      Object.create(null),
      Object.assign(new Error('x'), { message: undefined }),
      {
        get message(): string {
          throw new Error('nemmeno il messaggio')
        },
      },
      null,
      undefined,
    ]
    for (const error of unreadable) {
      const { trace, sign } = bench()
      trace.mark('la lettura del Foglio soci')
      expect(() => trace.failed(error)).not.toThrow()
      expect(sign()).toMatchObject({ step: 'la lettura del Foglio soci', error: expect.any(String) as string })
    }
    const { trace, sign } = bench()
    trace.mark('la lettura del Foglio soci')
    trace.failed(Object.create(null))
    expect(sign()).toMatchObject({ error: 'un errore senza messaggio' })
  })

  it('due giri partiti nello stesso millisecondo hanno ognuno il suo segno', () => {
    const store = memoryState()
    const open = (id: string) => openTrace({ store, started: START, id, now: () => START, log: () => undefined })
    const [one, two] = [open('a1b2c3d4'), open('e5f6a7b8')]
    one.mark('l’attesa del turno')
    two.mark(CLOUDFLARE)
    expect(store.values.size).toBe(2)
    one.close()
    expect([...store.values.keys()]).toEqual([`${OPEN_PREFIX}${START}:e5f6a7b8`])
  })
})

describe('i giri rimasti a metà', () => {
  it('un segno di meno di 7 minuti è di un giro che lavora: resta dov’è, e non si scrive niente', () => {
    const store = memoryState()
    leave(store, START, { step: 'l’invio ai soci', at: START + 90_000 })
    expect(collectUnfinished(store, START + 7 * MINUTE)).toEqual([])
    expect([...store.values.keys()]).toEqual([`${OPEN_PREFIX}${KEY}`])
  })

  it('un segno più vecchio di 7 minuti va nell’elenco e si toglie', () => {
    const store = memoryState()
    leave(store, START, { step: CLOUDFLARE, at: START + 32_000 })
    const found = collectUnfinished(store, START + 10 * MINUTE)
    // Con quando è stato trovato: da lì la riga lo tiene «da guardare» per un giorno.
    expect(found).toEqual([
      { key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000, found: START + 10 * MINUTE },
    ])
    expect([...store.values.keys()]).toEqual([UNFINISHED_KEY])
    expect(saved(store)).toEqual(found)
  })

  it('un segno con un errore va nell’elenco subito', () => {
    const store = memoryState()
    leave(store, START, { step: 'la lettura del Foglio soci', at: START + 2_000, error: SERVER_ERROR })
    expect(collectUnfinished(store, START + 5_000)).toEqual([
      {
        key: KEY,
        started: START,
        step: 'la lettura del Foglio soci',
        at: START + 2_000,
        found: START + 5_000,
        error: SERVER_ERROR,
      },
    ])
    expect([...store.values.keys()]).toEqual([UNFINISHED_KEY])
  })

  it('il segno del giro che sta guardando non si raccoglie, nemmeno se è vecchio', () => {
    const store = memoryState()
    leave(store, START, { step: 'la scrittura di «Salute»', at: START + 9 * MINUTE })
    expect(collectUnfinished(store, START + 10 * MINUTE, KEY)).toEqual([])
    expect([...store.values.keys()]).toEqual([`${OPEN_PREFIX}${KEY}`])
  })

  it('l’elenco ricorda un giro per 7 giorni da quando lo ha trovato, in ordine di partenza', () => {
    const store = memoryState()
    const entry = (started: number): UnfinishedCycle => ({
      key: `${started}:${ID}`,
      started,
      step: CLOUDFLARE,
      at: started,
      found: started + 10 * MINUTE,
    })
    const [old, kept] = [entry(START - 8 * DAY), entry(START - 6 * DAY)]
    store.set(UNFINISHED_KEY, JSON.stringify([old, kept]))
    leave(store, START, { step: 'l’invio ai soci', at: START + 1_000 })
    leave(store, START - DAY, { step: 'la lettura del Foglio soci', at: START - DAY + 1_000 })
    const found = collectUnfinished(store, START + 10 * MINUTE)
    expect(found.map((cycle) => cycle.started)).toEqual([START - 6 * DAY, START - DAY, START])
    expect(saved(store)).toEqual(found)
    // Senza segni nuovi, l'elenco si riscrive lo stesso quando un giro esce dai 7 giorni.
    expect(collectUnfinished(store, START + 2 * DAY).map((cycle) => cycle.started)).toEqual([START - DAY, START])
    expect(saved(store)).toHaveLength(2)
  })

  it('l’elenco tiene al più 20 giri, gli ultimi', () => {
    const store = memoryState()
    for (let i = 0; i < 25; i++)
      leave(store, START + i * 10 * MINUTE, { step: CLOUDFLARE, at: START + i * 10 * MINUTE })
    const found = collectUnfinished(store, START + DAY)
    expect(found).toHaveLength(20)
    expect(found[0]?.started).toBe(START + 5 * 10 * MINUTE)
    expect(found[19]?.started).toBe(START + 24 * 10 * MINUTE)
  })

  it('l’elenco sta nel limite di una proprietà di Google, 9 kB: se pesa troppo perde i giri più vecchi', () => {
    const weigh = (text: string | null) => Buffer.byteLength(text ?? '', 'utf8')
    // Venti giri fermati dall'errore vero: ci stanno tutti.
    const usual = memoryState()
    for (let i = 0; i < 20; i++)
      leave(usual, START + i * 10 * MINUTE, { step: CLOUDFLARE, at: START + i * 10 * MINUTE, error: SERVER_ERROR })
    expect(collectUnfinished(usual, START + DAY)).toHaveLength(20)
    expect(weigh(usual.get(UNFINISHED_KEY))).toBeLessThan(9_000)
    // Venti messaggi lunghi fatti di virgolette, che in JSON raddoppiano, o di lettere che pesano tre byte.
    for (const letter of ['"', '€']) {
      const store = memoryState()
      for (let i = 0; i < 20; i++)
        leave(store, START + i * 10 * MINUTE, {
          step: 'la chiusura degli impegni e l’elenco del Modulo «Proponi un impegno»',
          at: START + i * 10 * MINUTE,
          error: letter.repeat(160),
        })
      const found = collectUnfinished(store, START + DAY)
      expect(weigh(store.get(UNFINISHED_KEY))).toBeLessThan(9_000)
      expect(found.length).toBeGreaterThan(5)
      expect(found.length).toBeLessThan(20)
      // Restano gli ultimi, e i segni si tolgono tutti lo stesso.
      expect(found.at(-1)?.started).toBe(START + 19 * 10 * MINUTE)
      expect(saved(store)).toEqual(found)
      expect([...store.values.keys()]).toEqual([UNFINISHED_KEY])
    }
  })

  it('un segno raccolto due volte conta una volta, con l’ultima versione, e resta trovato la prima volta', () => {
    const store = memoryState()
    const first = { key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000, found: START + 10 * MINUTE }
    store.set(UNFINISHED_KEY, JSON.stringify([first]))
    // Il giro era fermo da più di 7 minuti e un altro lo aveva già raccolto; poi si è chiuso con un errore.
    leave(store, START, { step: CLOUDFLARE, at: START + 32_000, error: SERVER_ERROR })
    expect(collectUnfinished(store, START + 33 * MINUTE)).toEqual([{ ...first, error: SERVER_ERROR }])
  })

  it('un segno trovato tardi, dopo un fermo del motore, entra nell’elenco lo stesso: ogni caso si vede', () => {
    const store = memoryState()
    leave(store, START, { step: CLOUDFLARE, at: START + 32_000 })
    const found = collectUnfinished(store, START + 8 * DAY)
    expect(found).toEqual([{ key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000, found: START + 8 * DAY }])
    // E ci resta per 7 giorni da lì.
    expect(collectUnfinished(store, START + 15 * DAY)).toHaveLength(1)
    expect(collectUnfinished(store, START + 15 * DAY + 1)).toEqual([])
  })

  it('un giro dell’elenco senza il giorno in cui è stato trovato vale dalla sua partenza', () => {
    const store = memoryState()
    store.set(UNFINISHED_KEY, JSON.stringify([{ key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000 }]))
    expect(collectUnfinished(store, START + DAY)).toEqual([
      { key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000, found: START },
    ])
  })

  it('un giro dell’elenco con un istante che il calendario non sa scrivere si scarta: terrebbe la riga ferma', () => {
    const store = memoryState()
    const good = { key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000, found: START + 10 * MINUTE }
    const entry = (n: number, fields: string) => `{"key":"${START + n}:e5f6a7b8","step":"${CLOUDFLARE}",${fields}}`
    // In JSON 1e400 si legge come infinito, e 1e20 viene dopo l'ultima data che esiste. Con un «trovato» infinito il
    // giro non uscirebbe mai dai 7 giorni; con un'ora che non esiste la riga non si comporrebbe.
    store.set(
      UNFINISHED_KEY,
      `[${JSON.stringify(good)},` +
        `${entry(1, `"started":${START + 1},"at":${START + 1},"found":1e400`)},` +
        `${entry(2, `"started":${START + 2},"at":1e20,"found":${START + 2}`)},` +
        `${entry(3, `"started":1e20,"at":${START + 3},"found":${START + 3}`)}]`,
    )
    expect(collectUnfinished(store, START + DAY)).toEqual([good])
    expect(saved(store)).toEqual([good])
  })

  it('l’elenco si scrive prima di togliere i segni: se togliere fallisce, al giro dopo il segno non conta due volte', () => {
    const memory = memoryState()
    let down = true
    const store: TraceStore = {
      ...memory,
      remove(name) {
        if (down) throw new Error('Service Properties failed')
        memory.remove(name)
      },
    }
    leave(store, START, { step: CLOUDFLARE, at: START + 32_000 })
    expect(() => collectUnfinished(store, START + 10 * MINUTE)).toThrow('Service Properties failed')
    expect(saved(store)).toHaveLength(1)
    down = false
    expect(collectUnfinished(store, START + 20 * MINUTE)).toHaveLength(1)
    expect([...memory.values.keys()]).toEqual([UNFINISHED_KEY])
  })

  it('ciò che è scritto male non ferma niente: un segno che non si legge si toglie, un elenco che non si legge riparte', () => {
    const store = memoryState()
    store.set(`${OPEN_PREFIX}chissà`, JSON.stringify({ step: CLOUDFLARE, at: START }))
    leave(store, START, 'non è JSON')
    leave(store, START, JSON.stringify({ step: 7 }), 'e5f6a7b8')
    // Una partenza che il calendario non sa scrivere: non è un giro che lavora, e non deve restare lì per sempre.
    store.set(`${OPEN_PREFIX}99999999999999999999:c9d0e1f2`, JSON.stringify({ step: CLOUDFLARE, at: START }))
    // E un passo cominciato a un'ora che non esiste.
    leave(store, START, { step: CLOUDFLARE, at: 1e20 }, 'f1a2b3c4')
    store.set(UNFINISHED_KEY, '{"non":"un elenco"}')
    store.set('pubblicato:ns456:v1/sito.json', 'impronta')
    expect(collectUnfinished(store, START + 10 * MINUTE)).toEqual([])
    expect([...store.values.keys()].sort()).toEqual([UNFINISHED_KEY, 'pubblicato:ns456:v1/sito.json'].sort())
    expect(saved(store)).toEqual([])
  })
})

describe('la riga «Giri del motore» di «Salute»', () => {
  // Rimasto appeso alle 20:23:59, trovato dal giro di dieci minuti dopo.
  const FOUND = START + 10 * MINUTE
  const hung: UnfinishedCycle = { key: KEY, started: START, step: CLOUDFLARE, at: START + 32_000, found: FOUND }
  const before: UnfinishedCycle = {
    ...hung,
    key: `${START - 3 * DAY}:${ID}`,
    started: START - 3 * DAY,
    found: FOUND - 3 * DAY,
  }

  it('si chiama «Giri del motore»', () => {
    expect(CYCLES_PIECE).toBe('Giri del motore')
  })

  it('senza giri rimasti a metà è a posto, senza nota', () => {
    expect(cyclesRow([], START, romeDateTime)).toEqual({ piece: CYCLES_PIECE, status: 'a posto', note: '' })
  })

  it('per un giorno da quando è stato trovato è da guardare: dice l’ora di partenza, l’ultimo passo e dove guardare', () => {
    expect(cyclesRow([hung], FOUND, romeDateTime)).toEqual({
      piece: CYCLES_PIECE,
      status: 'da guardare',
      note:
        `Il giro del 06/12/2026 alle 20:23:59 è rimasto a metà: l’ultimo passo cominciato è ${CLOUDFLARE}, alle ` +
        `20:24:31. Negli ultimi 7 giorni è l’unico. ${WHERE}`,
    })
    expect(cyclesRow([hung], FOUND + DAY, romeDateTime).status).toBe('da guardare')
  })

  it('dopo un fermo del motore il giorno si conta da quando il giro è stato trovato: ogni caso si vede', () => {
    // Il motore riparte 30 ore dopo, e solo allora trova il segno.
    const late: UnfinishedCycle = { ...hung, found: START + 30 * 60 * MINUTE }
    const row = cyclesRow([late], late.found, romeDateTime)
    expect(row.status).toBe('da guardare')
    expect(row.note).toContain('Il giro del 06/12/2026 alle 20:23:59 è rimasto a metà')
    expect(cyclesRow([late], late.found + DAY, romeDateTime).status).toBe('da guardare')
    expect(cyclesRow([late], late.found + DAY + 1, romeDateTime).status).toBe('a posto')
  })

  it('resta da guardare finché un giro qualsiasi è stato trovato da meno di un giorno, non solo l’ultimo partito', () => {
    // Un giro partito cinque minuti prima e trovato mezz'ora dopo l'altro: lavorava ancora quando l'altro è stato
    // raccolto col suo errore.
    const earlier: UnfinishedCycle = {
      ...hung,
      key: `${START - 5 * MINUTE}:e5f6a7b8`,
      started: START - 5 * MINUTE,
      found: FOUND + 30 * MINUTE,
    }
    const row = cyclesRow([earlier, hung], FOUND + DAY + 1, romeDateTime)
    expect(row.status).toBe('da guardare')
    // La nota racconta l'ultimo per partenza, e li conta tutti e due.
    expect(row.note).toContain('Il giro del 06/12/2026 alle 20:23:59 è rimasto a metà')
    expect(row.note).toContain('Negli ultimi 7 giorni è successo 2 volte.')
    expect(cyclesRow([earlier, hung], FOUND + 30 * MINUTE + DAY + 1, romeDateTime).status).toBe('a posto')
  })

  it('di un giro fermato da un errore dice il passo e il messaggio', () => {
    const failed: UnfinishedCycle = { ...hung, step: 'la lettura del Foglio soci', error: SERVER_ERROR }
    expect(cyclesRow([before, failed], FOUND, romeDateTime).note).toBe(
      `Il giro del 06/12/2026 alle 20:23:59 si è fermato con un errore durante la lettura del Foglio soci: ` +
        `${SERVER_ERROR} Negli ultimi 7 giorni è successo 2 volte. ${WHERE}`,
    )
    // Un messaggio senza il punto in fondo lo prende.
    expect(cyclesRow([{ ...failed, error: 'Service Spreadsheets failed' }], FOUND, romeDateTime).note).toContain(
      'durante la lettura del Foglio soci: Service Spreadsheets failed. Negli ultimi 7 giorni è l’unico.',
    )
  })

  it('dopo un giorno torna a posto da sé, e ricorda l’ultimo e quanti', () => {
    expect(cyclesRow([before, hung], FOUND + DAY + 1, romeDateTime)).toEqual({
      piece: CYCLES_PIECE,
      status: 'a posto',
      note:
        `Nessun giro rimasto a metà nell’ultimo giorno. L’ultimo è del 06/12/2026 alle 20:23:59, durante ` +
        `${CLOUDFLARE}. Negli ultimi 7 giorni: 2.`,
    })
  })

  it('dopo 7 giorni la nota si svuota', () => {
    expect(cyclesRow([hung], FOUND + 7 * DAY, romeDateTime).note).toContain('Negli ultimi 7 giorni: 1.')
    expect(cyclesRow([hung], FOUND + 7 * DAY + 1, romeDateTime)).toEqual({
      piece: CYCLES_PIECE,
      status: 'a posto',
      note: '',
    })
  })

  it('con 20 giri in 7 giorni dice «almeno 20»: l’elenco non ne tiene di più', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ ...hung, key: `${START + i}:${ID}`, started: START + i }))
    expect(cyclesRow(many, FOUND + MINUTE, romeDateTime).note).toContain(
      'Negli ultimi 7 giorni è successo almeno 20 volte.',
    )
    expect(cyclesRow(many, FOUND + 2 * DAY, romeDateTime).note).toContain('Negli ultimi 7 giorni: almeno 20.')
  })
})

describe('la riga, chiesta dal giro che sta girando', () => {
  it('raccoglie i segni dei giri di prima e non il proprio', () => {
    const { store, trace, tick } = bench()
    leave(store, START - 10 * MINUTE, { step: CLOUDFLARE, at: START - 10 * MINUTE + 32_000 }, 'e5f6a7b8')
    trace.mark('la scrittura di «Salute»')
    // Anche se questo giro avesse passato i 7 minuti, il suo segno direbbe l'ultimo passo, non quello lento.
    tick(8 * MINUTE)
    const row = trace.healthRow(START + 8 * MINUTE, romeDateTime)
    expect(row.status).toBe('da guardare')
    expect(row.note).toContain('Il giro del 06/12/2026 alle 20:13:59 è rimasto a metà')
    expect([...store.values.keys()].sort()).toEqual([UNFINISHED_KEY, `${OPEN_PREFIX}${KEY}`].sort())
  })

  it('se i segni non si leggono lo dice nella riga, e il giro va avanti', () => {
    const trace = openTrace({ store: broken(), started: START, id: ID, now: () => START, log: () => undefined })
    expect(trace.healthRow(START, romeDateTime)).toEqual({
      piece: CYCLES_PIECE,
      status: 'da guardare',
      note: 'I segni dei giri non si sono letti (Service Properties failed): riprovo al giro dopo.',
    })
  })

  it('se la riga non si riesce a comporre non ferma «Salute»: lo dice, e il giro va avanti', () => {
    const { store, trace } = bench()
    leave(store, START - 10 * MINUTE, { step: CLOUDFLARE, at: START - 10 * MINUTE + 32_000 }, 'e5f6a7b8')
    const failing = () => {
      throw new Error('Invalid argument: date')
    }
    expect(trace.healthRow(START, failing)).toEqual({
      piece: CYCLES_PIECE,
      status: 'da guardare',
      note: 'I segni dei giri non si sono letti (Invalid argument: date): riprovo al giro dopo.',
    })
  })
})

describe('la raccolta, appena il giro ha il suo turno', () => {
  it('sposta subito i segni di prima nell’elenco, e la riga dopo dice quelli senza rileggere le proprietà', () => {
    const { store, trace } = bench()
    leave(store, START - 10 * MINUTE, { step: CLOUDFLARE, at: START - 10 * MINUTE + 32_000 }, 'e5f6a7b8')
    trace.collect(START)
    expect([...store.values.keys()]).toEqual([UNFINISHED_KEY])
    // Un segno che arriva dopo la raccolta lo vede il giro seguente.
    leave(store, START - 20 * MINUTE, { step: 'l’invio ai soci', at: START - 20 * MINUTE }, 'c9d0e1f2')
    const row = trace.healthRow(START, romeDateTime)
    expect(row.note).toContain('Il giro del 06/12/2026 alle 20:13:59 è rimasto a metà')
    expect(row.note).toContain('Negli ultimi 7 giorni è l’unico.')
    expect([...store.values.keys()].sort()).toEqual(
      [UNFINISHED_KEY, `${OPEN_PREFIX}${START - 20 * MINUTE}:c9d0e1f2`].sort(),
    )
  })

  it('se le proprietà non rispondono il giro va avanti, e la riga lo dice', () => {
    const calls: string[] = []
    const trace = openTrace({ store: broken(calls), started: START, id: ID, now: () => START, log: () => undefined })
    expect(() => trace.collect(START)).not.toThrow()
    const asked = calls.length
    expect(trace.healthRow(START, romeDateTime)).toEqual({
      piece: CYCLES_PIECE,
      status: 'da guardare',
      note: 'I segni dei giri non si sono letti (Service Properties failed): riprovo al giro dopo.',
    })
    expect(calls).toHaveLength(asked)
  })
})
