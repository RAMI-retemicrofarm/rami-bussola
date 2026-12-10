import { romeDate } from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  BOUNCE_STATE_KEY,
  BOUNCE_THREADS,
  bounceSummary,
  bounceView,
  readBounceReport,
  recognizeBounce,
  runBounceCheck,
  type BounceCheckDeps,
  type BounceReport,
} from './bounces.ts'
import { demoSociSheets } from './demo-soci.ts'
import { SOCI_SHEETS } from './members.ts'
import { memoryState, memoryWorkbook } from './memory.ts'

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const print = (email: string) => sha256Hex(email).slice(0, 16)
/** Le 10:30 a Roma. */
const NOW = new Date('2026-11-23T09:30:00Z')
const minutesBefore = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)

// Indirizzi dei soci inventati di demo-soci.ts: 2 Marco Bellini, 9 Chiara Leone, 16 Rita Pace.
const MARCO = 'marco.bellini@example.org'
const CHIARA = 'chiara.leone@example.org'
const RITA = 'rita.pace@example.org'

describe('una mail tornata indietro', () => {
  const soci = new Map([
    [MARCO, ['2']],
    [CHIARA, ['9']],
  ])

  it('l’indirizzo viene da X-Failed-Recipients e il motivo dalla riga Status', () => {
    expect(
      recognizeBounce({ failedRecipients: 'Marco.Bellini@example.org', text: 'Action: failed\nStatus: 5.2.2' }, soci),
    ).toEqual([{ address: MARCO, status: '5.2.2', members: ['2'], source: 'header' }])
  })

  it('senza l’intestazione, l’indirizzo viene dalla riga Final-Recipient', () => {
    const text = `Final-Recipient: rfc822; <${CHIARA}>\nAction: failed\nStatus: 5.1.1`
    expect(recognizeBounce({ failedRecipients: '', text }, soci)).toEqual([
      { address: CHIARA, status: '5.1.1', members: ['9'], source: 'finalRecipient' },
    ])
  })

  it('senza intestazione né Final-Recipient vale l’unico indirizzo di un socio nel testo', () => {
    const text = `Il tuo messaggio non è stato consegnato a ${CHIARA}.\n\n550 5.1.1 The email account does not exist.`
    expect(recognizeBounce({ failedRecipients: '', text }, soci)).toEqual([
      { address: CHIARA, status: '5.1.1', members: ['9'], source: 'text' },
    ])
  })

  it('con due indirizzi di soci nel testo e senza intestazione non sceglie: resta senza socio', () => {
    const text = `Non consegnato a ${CHIARA}. Per il Raduno scrivi a ${MARCO}.\n550 5.1.1 no`
    expect(recognizeBounce({ failedRecipients: '', text }, soci)).toEqual([
      { address: '', status: '5.1.1', members: [], source: '' },
    ])
  })

  it('un indirizzo che non è in «Soci» resta senza socio', () => {
    expect(recognizeBounce({ failedRecipients: 'qualcuno@example.net', text: 'Status: 5.1.1' }, soci)).toEqual([
      { address: 'qualcuno@example.net', status: '5.1.1', members: [], source: 'header' },
    ])
  })

  it('due indirizzi nell’intestazione sono due mail tornate', () => {
    expect(recognizeBounce({ failedRecipients: `${MARCO}, ${CHIARA}`, text: 'Status: 5.1.1' }, soci)).toEqual([
      { address: MARCO, status: '5.1.1', members: ['2'], source: 'header' },
      { address: CHIARA, status: '5.1.1', members: ['9'], source: 'header' },
    ])
  })

  it('il codice nella risposta del server («550-5.1.1») vale se manca la riga Status', () => {
    const text = 'La risposta è stata:\n550-5.1.1 The email account that you tried to reach does not exist.'
    expect(recognizeBounce({ failedRecipients: MARCO, text }, soci)).toEqual([
      { address: MARCO, status: '5.1.1', members: ['2'], source: 'header' },
    ])
  })

  it('con l’intestazione ma senza nessun codice è una mail tornata senza motivo', () => {
    expect(recognizeBounce({ failedRecipients: MARCO, text: '' }, soci)).toEqual([
      { address: MARCO, status: '', members: ['2'], source: 'header' },
    ])
  })

  it('un avviso di ritardo («Action: delayed») non è una mail tornata', () => {
    const text = `Final-Recipient: rfc822; ${CHIARA}\nAction: delayed\nStatus: 4.4.7`
    expect(recognizeBounce({ failedRecipients: '', text }, soci)).toBeNull()
  })

  it('un codice 4.x.x senza la riga Action è un ritardo, anche con l’intestazione', () => {
    expect(recognizeBounce({ failedRecipients: CHIARA, text: '421 4.7.0 Try again later' }, soci)).toBeNull()
  })

  it('un avviso senza «failed», senza un codice 5 e senza intestazione non conta', () => {
    expect(recognizeBounce({ failedRecipients: '', text: `La casella ${CHIARA} è stata verificata.` }, soci)).toBeNull()
  })
})

/**
 * Un messaggio di Gmail finto, col numero che Gmail gli dà (`id`; se manca, uno nuovo di 16 cifre esadecimali come
 * quelli veri). `old`: se lo si legge oltre numero, data e mittente, la prova cade.
 */
type Fake = { id?: string; at: string; from?: string; header?: string; text?: string; old?: boolean }
let nextId = 0

const BOUNCER = 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>'

function message({
  id = (++nextId).toString(16).padStart(16, '0'),
  at,
  from = BOUNCER,
  header = '',
  text = '',
  old = false,
}: Fake) {
  const read = <T>(value: T) => {
    if (old) throw new Error('letto un messaggio che non serviva leggere')
    return value
  }
  return {
    getId: () => id,
    getDate: () => new Date(at),
    getFrom: () => from,
    getHeader: (name: string) => read(name === 'X-Failed-Recipients' ? header : ''),
    getPlainBody: () => read(text),
  }
}

/** Un rimbalzo di Gmail per `address`, con la parte per le persone e quella a macchina. */
const bounce = (at: string, address: string, status = '5.1.1'): Fake => ({
  at,
  header: address,
  text: `** Indirizzo non trovato **\n\nIl tuo messaggio non è stato consegnato a ${address}.\n\nAction: failed\nStatus: ${status}`,
})

function setup(threads: Fake[][], extra: Partial<BounceCheckDeps> = {}, before?: BounceReport) {
  const queries: string[] = []
  const state = memoryState()
  if (before) state.set(BOUNCE_STATE_KEY, JSON.stringify(before))
  const sheets = demoSociSheets()
  let opened = 0
  const deps: BounceCheckDeps = {
    mail: {
      search: (query, max) => {
        queries.push(`${query} · ${max}`)
        return threads.map((thread) => thread.map(message))
      },
    },
    soci: () => (opened++, memoryWorkbook(sheets)),
    state,
    now: NOW,
    toCalendarDate: romeDate,
    sha256Hex,
    ...extra,
  }
  return { deps, queries, state, sheets, opened: () => opened }
}

const saved = (state: { get(name: string): string | null }) =>
  JSON.parse(state.get(BOUNCE_STATE_KEY) ?? 'null') as BounceReport

/** Un controllo di ieri sera alle 22, a Roma. */
const lastNight = '2026-11-22T21:00:00.000Z'

describe('il controllo di ogni ora', () => {
  it('date tre mail tornate oggi, salva per ognuna il giorno, il codice e il numero socio', () => {
    const { deps, state } = setup([
      [bounce('2026-11-23T09:00:00Z', RITA, '5.2.2')],
      [bounce('2026-11-23T08:30:00Z', CHIARA)],
      [bounce('2026-11-23T08:00:00Z', MARCO)],
    ])
    expect(runBounceCheck(deps).kind).toBe('done')
    expect(saved(state)).toEqual({
      checkedAt: NOW.toISOString(),
      triedAt: NOW.toISOString(),
      failed: false,
      capped: false,
      bounces: [
        { id: expect.any(String), day: '2026-11-23', status: '5.2.2', members: ['16'], print: print(RITA) },
        { id: expect.any(String), day: '2026-11-23', status: '5.1.1', members: ['9'], print: print(CHIARA) },
        { id: expect.any(String), day: '2026-11-23', status: '5.1.1', members: ['2'], print: print(MARCO) },
      ],
    })
  })

  it('conta da dove è venuto l’indirizzo, per la prova dal vero, senza salvarlo', () => {
    const { deps, state } = setup([
      [bounce('2026-11-23T09:00:00Z', MARCO)],
      [{ at: '2026-11-23T08:30:00Z', text: `Final-Recipient: rfc822; ${CHIARA}\nAction: failed\nStatus: 5.1.1` }],
      [{ at: '2026-11-23T08:00:00Z', text: 'Action: failed\nStatus: 5.1.1' }],
    ])
    const outcome = runBounceCheck(deps)
    expect(outcome.kind === 'done' && outcome.sources).toEqual({ header: 1, finalRecipient: 1, text: 0, none: 1 })
    expect(state.get(BOUNCE_STATE_KEY)).not.toContain('header')
  })

  it('di una conversazione legge ogni rimbalzo e salta la mail mandata dalla Bussola', () => {
    const { deps, state } = setup([
      [
        { at: '2026-11-23T07:59:00Z', from: 'Bussola RAMI <bussola@example.org>', text: `Ciao, ${MARCO}` },
        bounce('2026-11-23T08:00:00Z', MARCO),
        bounce('2026-11-23T08:01:00Z', 'nessuno@example.net'),
      ],
    ])
    runBounceCheck(deps)
    expect(saved(state).bounces.map((b) => b.members)).toEqual([[], ['2']])
  })

  it('un indirizzo che non è in «Soci» resta senza socio e senza impronta', () => {
    const { deps, state } = setup([[bounce('2026-11-23T08:00:00Z', 'nessuno@example.net')]])
    runBounceCheck(deps)
    expect(saved(state).bounces).toEqual([
      { id: expect.any(String), day: '2026-11-23', status: '5.1.1', members: [], print: '' },
    ])
  })

  it('una mail tornata che non dice a quale indirizzo era lo segna: non si sa se era di un socio', () => {
    const { deps, state } = setup([[{ at: '2026-11-23T08:00:00Z', text: 'Action: failed\nStatus: 5.1.1' }]])
    runBounceCheck(deps)
    expect(saved(state).bounces).toEqual([
      { id: expect.any(String), day: '2026-11-23', status: '5.1.1', members: [], print: '', noAddress: true },
    ])
  })

  it('due soci con la stessa mail: tutti e due i numeri', () => {
    const { deps, state, sheets } = setup([[bounce('2026-11-23T08:00:00Z', CHIARA)]])
    // Il socio 10 ha la stessa mail del socio 9, come in famiglia.
    const members = sheets[SOCI_SHEETS.members.name] ?? []
    const mail = SOCI_SHEETS.members.columns.indexOf('mail')
    const row = members.find((cells) => cells[0] === 10)
    if (row) row[mail] = CHIARA
    runBounceCheck(deps)
    expect(saved(state).bounces.map((b) => b.members)).toEqual([['9', '10']])
  })

  it('nelle proprietà non restano né gli indirizzi né il testo della mail', () => {
    const { deps, state } = setup([
      [bounce('2026-11-23T08:00:00Z', MARCO)],
      [bounce('2026-11-23T08:30:00Z', 'nessuno@example.net')],
    ])
    runBounceCheck(deps)
    const text = state.get(BOUNCE_STATE_KEY) ?? ''
    expect(text).not.toContain('@')
    expect(text).not.toContain('Indirizzo non trovato')
    expect(text).not.toContain('consegnato')
  })

  it('la prima volta cerca i rimbalzi di mailer-daemon e postmaster degli ultimi 7 giorni', () => {
    const { deps, queries } = setup([])
    runBounceCheck(deps)
    expect(queries).toEqual([`from:(mailer-daemon OR postmaster) newer_than:8d · ${BOUNCE_THREADS}`])
  })

  it('entro un’ora dall’ultimo tentativo non cerca', () => {
    const before = {
      checkedAt: lastNight,
      triedAt: minutesBefore(59).toISOString(),
      failed: false,
      capped: false,
      bounces: [],
    }
    const { deps, queries, opened } = setup([], {}, before)
    expect(runBounceCheck(deps).kind).toBe('notDue')
    expect(queries).toEqual([])
    expect(opened()).toBe(0)
  })

  it('dopo un’ora cerca dal giorno dell’ultimo controllo e aggiunge le mail tornate nuove, senza rileggere le altre', () => {
    const before: BounceReport = {
      checkedAt: lastNight,
      triedAt: lastNight,
      failed: false,
      capped: false,
      bounces: [
        { id: 'vecchia-22', day: '2026-11-22', status: '5.1.1', members: ['12'], print: 'ffffffffffffffff' },
        { id: 'vecchia-20', day: '2026-11-20', status: '5.1.1', members: ['4'], print: 'eeeeeeeeeeeeeeee' },
      ],
    }
    const { deps, queries, state } = setup(
      [
        [bounce('2026-11-23T08:00:00Z', MARCO)],
        // Dal più vecchio: uno di due giorni fa, che non si legge più; quello già contato ieri alle 21 a Roma, che non
        // si rilegge; uno di ieri alle 23:30, dopo l'ultimo controllo.
        [
          { ...bounce('2026-11-21T10:00:00Z', CHIARA), old: true },
          { ...bounce('2026-11-22T20:00:00Z', 'nessuno@example.net'), id: 'vecchia-22', old: true },
          bounce('2026-11-22T22:30:00Z', RITA),
        ],
      ],
      {},
      before,
    )
    expect(runBounceCheck(deps).kind).toBe('done')
    expect(queries).toEqual([`from:(mailer-daemon OR postmaster) newer_than:3d · ${BOUNCE_THREADS}`])
    expect(saved(state).bounces.map((b) => [b.day, b.members])).toEqual([
      ['2026-11-23', ['2']],
      ['2026-11-22', ['16']],
      ['2026-11-22', ['12']],
      ['2026-11-20', ['4']],
    ])
  })

  it('una mail tornata già contata resta col socio di allora, anche dopo che il suo indirizzo è cambiato in «Soci»', () => {
    const counted = { id: 'm-marco', day: '2026-11-23', status: '5.1.1', members: ['2'], print: print(MARCO) }
    const at = minutesBefore(90).toISOString()
    const before: BounceReport = { checkedAt: at, triedAt: at, failed: false, capped: false, bounces: [counted] }
    const { deps, state, sheets } = setup(
      [[{ ...bounce('2026-11-23T07:00:00Z', MARCO), id: 'm-marco', old: true }]],
      {},
      before,
    )
    const mail = SOCI_SHEETS.members.columns.indexOf('mail')
    const row = (sheets[SOCI_SHEETS.members.name] ?? []).find((cells) => cells[0] === 2)
    if (row) row[mail] = 'marco.nuovo@example.org'
    expect(runBounceCheck(deps).kind).toBe('done')
    expect(saved(state).bounces).toEqual([counted])
  })

  it('dall’editor rilegge anche le mail tornate già contate, per sapere da dove viene l’indirizzo, senza contarle due volte', () => {
    const counted = { id: 'm-marco', day: '2026-11-23', status: '5.1.1', members: ['2'], print: print(MARCO) }
    const at = minutesBefore(5).toISOString()
    const before: BounceReport = { checkedAt: at, triedAt: at, failed: false, capped: false, bounces: [counted] }
    const { deps, state } = setup(
      [[{ ...bounce('2026-11-23T07:00:00Z', MARCO), id: 'm-marco' }]],
      { force: true },
      before,
    )
    const outcome = runBounceCheck(deps)
    expect(outcome.kind === 'done' && outcome.sources).toEqual({ header: 1, finalRecipient: 0, text: 0, none: 0 })
    expect(saved(state).bounces).toEqual([counted])
  })

  it('dimentica le mail tornate di più di 7 giorni fa', () => {
    const before: BounceReport = {
      checkedAt: '2026-11-16T09:00:00.000Z',
      triedAt: '2026-11-16T09:00:00.000Z',
      failed: false,
      capped: false,
      bounces: [
        { id: 'del-17', day: '2026-11-17', status: '5.1.1', members: ['4'], print: 'eeeeeeeeeeeeeeee' },
        { id: 'del-16', day: '2026-11-16', status: '5.1.1', members: ['12'], print: 'ffffffffffffffff' },
      ],
    }
    const { deps, state, queries } = setup([], {}, before)
    runBounceCheck(deps)
    // Da oggi, il 23, al 17: sette giorni. Il 16 esce, anche dalla ricerca; il 17 resta.
    expect(queries).toEqual([`from:(mailer-daemon OR postmaster) newer_than:8d · ${BOUNCE_THREADS}`])
    expect(saved(state).bounces.map((b) => b.day)).toEqual(['2026-11-17'])
  })

  it('se Gmail non risponde lo segna, e tiene le mail tornate di prima', () => {
    const before: BounceReport = {
      checkedAt: lastNight,
      triedAt: lastNight,
      failed: false,
      capped: false,
      bounces: [{ id: 'di-ieri', day: '2026-11-22', status: '5.1.1', members: ['12'], print: 'ffffffffffffffff' }],
    }
    const { deps, state } = setup([], {}, before)
    deps.mail = {
      search: () => {
        throw new Error('Service invoked too many times for one day: gmail.')
      },
    }
    const outcome = runBounceCheck(deps)
    expect(outcome).toEqual({ kind: 'failed', error: 'Service invoked too many times for one day: gmail.' })
    expect(saved(state)).toEqual({ ...before, triedAt: NOW.toISOString(), failed: true })
  })

  it('se il giro ha già usato due minuti, la ricerca aspetta il giro dopo', () => {
    const { deps, queries, state } = setup([[bounce('2026-11-23T08:00:00Z', MARCO)]], {
      cycleStartedAt: minutesBefore(2.5),
    })
    expect(runBounceCheck(deps).kind).toBe('late')
    expect(queries).toEqual([])
    expect(state.get(BOUNCE_STATE_KEY)).toBeNull()
  })

  it('dall’editor cerca anche entro l’ora e a giro lungo, e rilegge tutti e 7 i giorni', () => {
    const before = {
      checkedAt: lastNight,
      triedAt: minutesBefore(5).toISOString(),
      failed: false,
      capped: false,
      bounces: [],
    }
    const { deps, queries } = setup([], { force: true, cycleStartedAt: minutesBefore(4) }, before)
    expect(runBounceCheck(deps).kind).toBe('done')
    expect(queries).toEqual([`from:(mailer-daemon OR postmaster) newer_than:8d · ${BOUNCE_THREADS}`])
  })

  it('un tentativo segnato nel futuro, da un orologio sbagliato, non ferma la ricerca', () => {
    const later = new Date(NOW.getTime() + 30 * 60_000).toISOString()
    const before = { checkedAt: lastNight, triedAt: later, failed: false, capped: false, bounces: [] }
    const { deps, queries } = setup([], {}, before)
    expect(runBounceCheck(deps).kind).toBe('done')
    expect(queries).toHaveLength(1)
  })

  it('«l’elenco può non essere intero» resta finché ci sono mail tornate di prima, poi si spegne', () => {
    const older = { id: 'del-20', day: '2026-11-20', status: '5.1.1', members: ['4'], print: 'eeeeeeeeeeeeeeee' }
    const recent = { id: 'del-22', day: '2026-11-22', status: '5.1.1', members: ['12'], print: 'ffffffffffffffff' }
    const before = (bounces: BounceReport['bounces']): BounceReport => ({
      checkedAt: lastNight,
      triedAt: lastNight,
      failed: false,
      capped: true,
      bounces,
    })
    const withOlder = setup([], {}, before([recent, older]))
    runBounceCheck(withOlder.deps)
    expect(saved(withOlder.state).capped).toBe(true)
    // Dal 22 si rilegge tutto: quello che mancava, se c'era, era dal 22 in poi, e si è ritrovato.
    const onlyRecent = setup([], {}, before([recent]))
    runBounceCheck(onlyRecent.deps)
    expect(saved(onlyRecent.state).capped).toBe(false)
  })

  it('dopo un riassunto di forma sbagliata il controllo lo riscrive giusto', () => {
    const { deps, state } = setup([[bounce('2026-11-23T08:00:00Z', MARCO)]])
    state.set(BOUNCE_STATE_KEY, JSON.stringify({ checkedAt: 'ieri sera', triedAt: null, bounces: [null, { day: 3 }] }))
    expect(runBounceCheck(deps).kind).toBe('done')
    expect(saved(state).bounces.map((b) => b.members)).toEqual([['2']])
  })

  it('il riassunto resta sotto gli 8.000 byte: tiene le mail tornate più recenti e dice che non è intero', () => {
    // 99 rimbalzi per un indirizzo che tre soci hanno in comune: senza tagli, più di 10.000 caratteri.
    const threads = Array.from({ length: 99 }, (_, i) => [
      bounce(`2026-11-23T08:${String(i % 60).padStart(2, '0')}:00Z`, 'famiglia@example.org'),
    ])
    const { deps, state, sheets } = setup(threads)
    const mail = SOCI_SHEETS.members.columns.indexOf('mail')
    for (const row of sheets[SOCI_SHEETS.members.name] ?? [])
      if ([10, 11, 12].includes(row[0] as number)) row[mail] = 'famiglia@example.org'
    runBounceCheck(deps)
    const text = state.get(BOUNCE_STATE_KEY) ?? ''
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(8000)
    expect(saved(state).capped).toBe(true)
    expect(saved(state).bounces.length).toBeGreaterThan(50)
  })

  it('con tutte le conversazioni che Gmail dà in una volta, l’elenco può non essere intero e lo dice', () => {
    const threads = Array.from({ length: BOUNCE_THREADS }, (_, i) => [
      bounce(`2026-11-23T08:${String(i % 60).padStart(2, '0')}:00Z`, `nessuno${i}@example.net`),
    ])
    const { deps, state } = setup(threads)
    runBounceCheck(deps)
    expect(saved(state).capped).toBe(true)
  })
})

describe('la riga del registro delle esecuzioni', () => {
  it('dice quante, quante di un socio, da dove è venuto l’indirizzo e la scorta prima e dopo, senza indirizzi', () => {
    const { deps } = setup([
      [bounce('2026-11-23T09:00:00Z', MARCO)],
      [{ at: '2026-11-23T08:00:00Z', text: 'Action: failed\nStatus: 5.1.1' }],
    ])
    const line = bounceSummary(runBounceCheck(deps), { before: 1500, after: 1500 })
    expect(line).toBe(
      'Mail tornate indietro negli ultimi 7 giorni: 2, di cui 1 di un socio. ' +
        'In questo controllo l’indirizzo è venuto dall’intestazione: 1; da «Final-Recipient»: 0; dal testo: 0; ' +
        'senza indirizzo: 1. Mail che Google lascia mandare oggi: 1500 prima, 1500 dopo.',
    )
  })

  it('un errore di Gmail va nel registro col suo messaggio', () => {
    expect(bounceSummary({ kind: 'failed', error: 'Gmail non risponde' })).toBe(
      'Le mail tornate indietro non si sono cercate: Gmail non risponde',
    )
  })
})

describe('le mail tornate in «Oggi»', () => {
  const formatInstant = (instant: Date) =>
    new Intl.DateTimeFormat('it-IT', {
      timeZone: 'Europe/Rome',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .format(instant)
      .replace(',', '')
  const view = { now: NOW, toCalendarDate: romeDate, formatInstant, sha256Hex }
  const members = [
    { number: '2', email: 'marco@example.net' },
    { number: '9', email: CHIARA },
  ]
  const report = (changes: Partial<BounceReport> = {}): BounceReport => ({
    checkedAt: minutesBefore(20).toISOString(),
    triedAt: minutesBefore(20).toISOString(),
    failed: false,
    capped: false,
    bounces: [
      { id: 'g1', day: '2026-11-23', status: '5.1.1', members: ['9'], print: print(CHIARA) },
      { id: 'g2', day: '2026-11-22', status: '5.1.1', members: ['2'], print: print(MARCO) },
      { id: 'g3', day: '2026-11-21', status: '', members: [], print: '' },
    ],
    ...changes,
  })

  it('dice per ogni socio se la sua mail in «Soci» è cambiata dopo il rimbalzo', () => {
    expect(bounceView(report(), members, view)).toEqual({
      checkedAt: '23/11/2026 10:10',
      failedAt: '',
      stale: false,
      capped: false,
      mails: [
        {
          day: '2026-11-23',
          status: '5.1.1',
          members: [{ number: '9', corrected: false, noEmail: false }],
          noAddress: false,
        },
        {
          day: '2026-11-22',
          status: '5.1.1',
          members: [{ number: '2', corrected: true, noEmail: false }],
          noAddress: false,
        },
        { day: '2026-11-21', status: '', members: [], noAddress: false },
      ],
    })
  })

  it('un socio tolto da «Soci», o con la mail svuotata, non ha più quell’indirizzo, ma nemmeno un altro', () => {
    const removed = bounceView(report(), [members[1] ?? { number: '9', email: CHIARA }], view)?.mails
    expect(removed?.[1]?.members).toEqual([{ number: '2', corrected: true, noEmail: true }])
    const emptied = bounceView(report(), [{ number: '2', email: '' }, ...members.slice(1)], view)?.mails
    expect(emptied?.[1]?.members).toEqual([{ number: '2', corrected: true, noEmail: true }])
  })

  it('una mail tornata senza indirizzo riconosciuto lo dice anche a «Oggi»', () => {
    const nobody = { id: 'g5', day: '2026-11-23', status: '', members: [], print: '', noAddress: true as const }
    expect(bounceView(report({ bounces: [nobody] }), members, view)?.mails).toEqual([
      { day: '2026-11-23', status: '', members: [], noAddress: true },
    ])
  })

  it('prima del primo controllo non c’è niente da dire', () => {
    expect(bounceView(null, members, view)).toBeNull()
  })

  it('un tentativo non riuscito ha la sua ora; l’ultimo controllo riuscito resta', () => {
    const shown = bounceView(report({ failed: true, triedAt: minutesBefore(5).toISOString() }), members, view)
    expect([shown?.checkedAt, shown?.failedAt]).toEqual(['23/11/2026 10:10', '23/11/2026 10:25'])
  })

  it('senza tentativi da più di tre ore dice che il controllo è fermo', () => {
    const at = (minutes: number) => minutesBefore(minutes).toISOString()
    expect(bounceView(report({ triedAt: at(181) }), members, view)?.stale).toBe(true)
    expect(bounceView(report({ triedAt: at(179) }), members, view)?.stale).toBe(false)
  })

  it('a controllo fermo non mostra le mail di più di 7 giorni fa', () => {
    const old = report({
      bounces: [{ id: 'g4', day: '2026-11-16', status: '5.1.1', members: ['9'], print: print(CHIARA) }],
    })
    expect(bounceView(old, members, view)?.mails).toEqual([])
  })

  it('un riassunto che non si legge è come nessun controllo, e non ferma «Oggi»', () => {
    const state = memoryState()
    state.set(BOUNCE_STATE_KEY, '{non è json')
    expect(readBounceReport(state)).toBeNull()
  })

  it('di un riassunto con voci di forma sbagliata tiene solo quelle giuste', () => {
    const state = memoryState()
    const good = { id: 'g1', day: '2026-11-23', status: '5.1.1', members: ['9'], print: print(CHIARA) }
    const nobody = { id: 'g2', day: '2026-11-23', status: '', members: [], print: '', noAddress: true }
    const bounces = [
      null,
      { day: '2026-11-23' },
      { ...good, members: '9' },
      { ...good, day: 'ieri' },
      { ...good, id: 7 },
      { ...good, noAddress: 'sì' },
      good,
      nobody,
      { ...good, id: 'g3', extra: 'non si tiene' },
    ]
    state.set(BOUNCE_STATE_KEY, JSON.stringify({ checkedAt: 1, triedAt: NOW.toISOString(), failed: 'no', bounces }))
    expect(readBounceReport(state)).toEqual({
      checkedAt: '',
      triedAt: NOW.toISOString(),
      failed: false,
      capped: false,
      bounces: [good, nobody, { ...good, id: 'g3' }],
    })
  })
})
