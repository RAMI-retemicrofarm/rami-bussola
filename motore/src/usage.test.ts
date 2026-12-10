import { romeDate, saltKey, usageKey } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { readTable, SHEETS } from './content.ts'
import { HEALTH } from './cycle.ts'
import { demoSheets } from './demo.ts'
import { demoSociSheets } from './demo-soci.ts'
import { SOCI_SHEETS } from './members.ts'
import { memoryKv, memoryState, memoryWorkbook } from './memory.ts'
import { closeUsageMonth } from './usage.ts'

const fingerprint = (n: number) => n.toString(16).padStart(64, '0')

function setup(soci: Record<string, unknown[][]> | null = null) {
  const kv = memoryKv()
  const state = memoryState()
  const workbook = memoryWorkbook(demoSheets(new Date('2026-10-20T10:00:00Z')))
  // Ottobre: tre persone del Coordinamento, una dei soci; il sale di ottobre e quello di novembre, già pronto.
  for (const n of [1, 2, 3]) kv.values.set(usageKey('2026-10', 'coordinamento', fingerprint(n)), '1')
  kv.values.set(usageKey('2026-10', 'soci', fingerprint(9)), '1')
  kv.values.set(saltKey('2026-10'), 'sale di ottobre')
  kv.values.set(saltKey('2026-11'), 'sale di novembre')
  // Novembre è già cominciato: una persona è entrata alle 00:20.
  kv.values.set(usageKey('2026-11', 'coordinamento', fingerprint(1)), '1')
  const close = (today: string) =>
    closeUsageMonth({
      kv,
      scope: 'ns456',
      workbook,
      state,
      today,
      randomSalt: () => 'sale nuovo',
      ...(soci ? { soci: memoryWorkbook(soci), toCalendarDate: romeDate } : {}),
    })
  const usage = () => readTable(workbook, SHEETS.usage).rows.map((row) => SHEETS.usage.columns.map((c) => row.get(c)))
  return { kv, state, workbook, close, usage }
}

describe('il primo del mese', () => {
  it('«Uso» ha il conteggio per area del mese prima, con quante persone potevano entrare', () => {
    const { close, usage } = setup()
    close('2026-11-01')
    // Persone della Riservata con Direttivo o rappresentante fra i ruoli: Direttivo, i due rappresentanti, chi cura
    // la Bussola (anche Direttivo). La segreteria no.
    expect(usage()).toEqual([
      ['2026-10', 'coordinamento', 3, 4, ''],
      ['2026-10', 'soci', 1, '', ''],
    ])
  })

  // TB: la scheda si scrive a mano, e chi ha due ruoli può finire su due righe.
  it('chi sta su due righe di «Persone della Riservata» conta una volta in «su quante»', () => {
    const { workbook, close, usage } = setup()
    const people = workbook.sheets[SHEETS.people.name] ?? []
    // Il rappresentante degli Orti è anche del Direttivo, su una seconda riga; e una mail senza «@» non conta.
    people.push(['PER-09', ' Rappresentante.Orti@Example.org', '', 'Direttivo', ''])
    people.push(['PER-10', 'senza.chiocciola.example.org', '', 'Direttivo', ''])
    close('2026-11-01')
    expect(usage()[0]).toEqual(['2026-10', 'coordinamento', 3, 4, ''])
  })

  it('le impronte e il sale del mese prima spariscono; quelle del mese nuovo restano', () => {
    const { kv, close } = setup()
    close('2026-11-01')
    expect([...kv.values.keys()].sort()).toEqual([
      saltKey('2026-11'),
      saltKey('2026-12'),
      usageKey('2026-11', 'coordinamento', fingerprint(1)),
    ])
  })

  it('prepara il sale del mese dopo, che scade da solo', () => {
    const { kv, close } = setup()
    close('2026-11-01')
    expect(kv.values.get(saltKey('2026-12'))).toBe('sale nuovo')
    expect(kv.ttls.get(saltKey('2026-12'))).toBe(70 * 86_400)
    // Il sale di novembre, già pronto, non cambia: le impronte di novembre restano le stesse.
    expect(kv.values.get(saltKey('2026-11'))).toBe('sale di novembre')
  })

  it('le altre notti del mese non fa niente', () => {
    const { kv, close, usage } = setup()
    close('2026-11-01')
    const writes = kv.writes.length
    kv.values.set(usageKey('2026-10', 'coordinamento', fingerprint(7)), '1')
    const report = close('2026-11-02')
    expect(kv.writes).toHaveLength(writes)
    expect(usage()).toHaveLength(2)
    expect(report.health).toMatchObject({ piece: HEALTH.usage, status: 'a posto' })
  })

  it('un mese senza nessuno, ma col sale, si scrive a zero', () => {
    const { kv, close, usage } = setup()
    for (const key of [...kv.values.keys()]) if (key.startsWith('uso:2026-10')) kv.values.delete(key)
    close('2026-11-01')
    expect(usage()).toEqual([['2026-10', 'coordinamento', 0, 4, '']])
  })

  it('se Cloudflare non risponde non segna il mese come chiuso, e la notte dopo riprova senza doppioni', () => {
    const { kv, close, usage, state } = setup()
    kv.down = true
    const report = close('2026-11-01')
    expect(report.health).toMatchObject({ status: 'da guardare' })
    expect(state.values.get('uso:ns456:mese')).toBeUndefined()
    kv.down = false
    close('2026-11-02')
    close('2026-11-02')
    expect(usage()).toEqual([
      ['2026-10', 'coordinamento', 3, 4, ''],
      ['2026-10', 'soci', 1, '', ''],
    ])
  })

  it('una riga già scritta per quel mese e quell’area non si scrive due volte', () => {
    const { workbook, close, usage } = setup()
    // Come la dà Google dopo setupBussola: una riga scritta prima di «richieste» ha la cella in fondo vuota.
    workbook.appendRow(SHEETS.usage.name, ['2026-10', 'coordinamento', 3, 4, ''])
    close('2026-11-01')
    expect(usage()).toEqual([
      ['2026-10', 'coordinamento', 3, 4, ''],
      ['2026-10', 'soci', 1, '', ''],
    ])
  })

  it('senza la scheda «Uso» non cancella niente, e lo dice', () => {
    const { kv, workbook, close } = setup()
    delete workbook.sheets[SHEETS.usage.name]
    const report = close('2026-11-01')
    expect(report.health).toMatchObject({ status: 'da guardare' })
    expect(report.health.note).toContain('Manca la scheda «Uso»')
    expect(kv.values.has(saltKey('2026-10'))).toBe(true)
  })
})

// T9: «su quante» dei soci, che T7 aveva lasciato vuoto.
describe('«su quante» dei soci', () => {
  it('sono i soci che possono entrare alla chiusura del mese, tolte le Persone della Riservata', () => {
    const { close, usage } = setup(demoSociSheets())
    const report = close('2026-11-01')
    // Il 1/11/2026 entrano in 13: gli 11 in regola e i due già in regola per il 2027. Il socio 12 è del Direttivo, fra
    // le Persone della Riservata: conta nel Coordinamento, non qui.
    expect(usage()).toEqual([
      ['2026-10', 'coordinamento', 3, 4, ''],
      ['2026-10', 'soci', 1, 12, ''],
    ])
    expect(report.lines).toContain('2026-10, soci: 1 su 12.')
  })

  it('chi è da rinnovare conta finché dura la grazia: il 1/3 sì, il 1/4 no', () => {
    const march = setup(demoSociSheets())
    march.kv.values.set(usageKey('2027-02', 'soci', fingerprint(9)), '1')
    march.close('2027-03-01')
    // Il 1/3/2027 chi ha pagato il 2026 è da rinnovare ed entra ancora: gli 11 del 2026 (meno il 12) e i 2 del 2027.
    expect(march.usage().find((row) => row[0] === '2027-02' && row[1] === 'soci')).toEqual([
      '2027-02',
      'soci',
      1,
      12,
      '',
    ])
    const april = setup(demoSociSheets())
    april.kv.values.set(usageKey('2027-03', 'soci', fingerprint(9)), '1')
    april.close('2027-04-01')
    // Dal 1/4 restano i tre con la quota del 2027: 7, 8 e 16.
    expect(april.usage().find((row) => row[0] === '2027-03' && row[1] === 'soci')).toEqual([
      '2027-03',
      'soci',
      1,
      3,
      '',
    ])
  })

  it('senza il Foglio soci resta vuoto, come prima', () => {
    const { close, usage } = setup()
    close('2026-11-01')
    expect(usage()[1]).toEqual(['2026-10', 'soci', 1, '', ''])
  })

  it('un Foglio soci che non si legge non ferma la chiusura: «su quante» resta vuoto, e la riga lo dice', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.payments.name]
    const { close, usage, kv } = setup(sheets)
    const report = close('2026-11-01')
    expect(usage()[1]).toEqual(['2026-10', 'soci', 1, '', ''])
    expect(kv.values.has(saltKey('2026-10'))).toBe(false)
    expect(report.health).toMatchObject({ status: 'da guardare' })
    expect(report.health.note).toContain('«su quante» dei soci è rimasto vuoto: Manca la scheda «Pagamenti».')
  })
})
