import { romeDate } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { readCleanupState, type CleanupDeps } from './cleanup.ts'
import { readTable, SHEETS } from './content.ts'
import { demoSheets } from './demo.ts'
import { DEMO_SOCI_NOW, demoSociSheets } from './demo-soci.ts'
import { SOCI_SHEETS } from './members.ts'
import { memoryArchive, memoryState, memoryWorkbook } from './memory.ts'
import { MONTHLY_STATE_KEY, runMonthly } from './monthly.ts'
import { readRegisterState, type RegisterStore } from './register.ts'

function setup(fails = false, change: (sheets: Record<string, unknown[][]>) => void = () => undefined) {
  const saved: string[] = []
  const store: RegisterStore = {
    save(name) {
      if (fails) throw new Error('Drive non risponde')
      saved.push(name)
      return `https://docs.google.com/spreadsheets/d/${saved.length}/edit`
    },
  }
  const sheets = demoSheets(DEMO_SOCI_NOW)
  change(sheets)
  const content = memoryWorkbook(sheets)
  const state = memoryState()
  const deps = (today: string) => ({
    content,
    soci: memoryWorkbook(demoSociSheets()),
    state,
    today,
    toCalendarDate: romeDate,
    store,
  })
  const ids = () => readTable(content, SHEETS.deadlines).rows.map((row) => String(row.get('id')))
  const usage = () => readTable(content, SHEETS.usage).rows.map((row) => SHEETS.usage.columns.map((c) => row.get(c)))
  return { deps, saved, state, ids, content, usage }
}

describe('runMonthly', () => {
  it('il primo del mese crea la scadenza «misura» del mese e salva il libro soci nel Drive, una volta sola', () => {
    const { deps, saved, state, ids } = setup()
    const first = runMonthly(deps('2026-12-01'))
    expect(first.ran).toBe(true)
    expect(first.lines).toEqual([
      'Scadenza «misura» di 2026-12 creata: MIS-O9-2026-12.',
      'Libro soci salvato nel Drive: «Libro soci al 2026-12-01».',
    ])
    expect(ids()).toContain('MIS-O9-2026-12')
    expect(saved).toEqual(['Libro soci al 2026-12-01'])
    expect(state.get(MONTHLY_STATE_KEY)).toBe('2026-12')
    // Le altre notti del mese non fa niente.
    expect(runMonthly(deps('2026-12-02'))).toEqual({ ran: false, lines: [] })
    expect(saved).toHaveLength(1)
    expect(ids().filter((id) => id === 'MIS-O9-2026-12')).toHaveLength(1)
  })

  it('se la copia non riesce, «Oggi» lo sa e la notte dopo ci riprova; la scadenza non si raddoppia', () => {
    const failing = setup(true)
    const first = runMonthly(failing.deps('2026-12-01'))
    expect(first.ran).toBe(true)
    expect(first.lines[1]).toBe('Libro soci non salvato: Drive non risponde. Ci riprovo domani notte.')
    expect(readRegisterState(failing.state)).toMatchObject({ failedOn: '2026-12-01', error: 'Drive non risponde' })
    expect(failing.state.get(MONTHLY_STATE_KEY)).toBeNull()
    const again = runMonthly(failing.deps('2026-12-02'))
    expect(again.ran).toBe(true)
    expect(again.lines).toEqual(['Libro soci non salvato: Drive non risponde. Ci riprovo domani notte.'])
    expect(failing.ids().filter((id) => id === 'MIS-O9-2026-12')).toHaveLength(1)
  })

  it('un mese saltato si recupera la prima notte utile', () => {
    const { deps, saved, state } = setup()
    runMonthly(deps('2026-12-15'))
    expect(saved).toEqual(['Libro soci al 2026-12-15'])
    expect(state.get(MONTHLY_STATE_KEY)).toBe('2026-12')
  })
})

describe('le richieste di partecipare a un GdL in «Uso» (T10, seconda parte)', () => {
  const at = (iso: string) => new Date(`${iso}T10:00:00Z`)
  /** Ottobre: tre richieste da due soci; una a fine settembre, una a novembre e una senza giorno non contano. */
  const requests = (sheets: Record<string, unknown[][]>) => {
    sheets[SHEETS.joinRequests.name] = [
      [...SHEETS.joinRequests.columns],
      ['GDL-orti', 1, at('2026-09-30')],
      ['GDL-orti', 1, at('2026-10-01')],
      ['GDL-semi', 1, at('2026-10-15')],
      ['GDL-orti', 3, '31/10/2026'],
      ['GDL-semi', 4, at('2026-11-01')],
      ['GDL-semi', 5, ''],
    ]
  }

  it('il primo del mese scrive la riga del mese prima: le richieste e i soci distinti', () => {
    const { deps, usage } = setup(false, requests)
    const { lines } = runMonthly(deps('2026-11-01'))
    expect(usage()).toEqual([['2026-10', 'richieste GdL', 2, '', 3]])
    expect(lines).toContain('Richieste GdL di 2026-10 in «Uso»: 3, da 2 soci.')
  })

  it('una riga già scritta non si riscrive: nemmeno la notte dopo, se il libro soci non si era salvato', () => {
    const failing = setup(true, requests)
    runMonthly(failing.deps('2026-11-01'))
    runMonthly(failing.deps('2026-11-02'))
    expect(failing.usage()).toEqual([['2026-10', 'richieste GdL', 2, '', 3]])
  })

  it('un mese senza richieste si scrive a zero', () => {
    const { deps, usage } = setup(false, requests)
    runMonthly(deps('2027-01-01'))
    expect(usage()).toEqual([['2026-12', 'richieste GdL', 0, '', 0]])
  })

  it('gennaio conta dicembre dell’anno prima', () => {
    const { deps, usage } = setup(false, (sheets) => {
      requests(sheets)
      sheets[SHEETS.joinRequests.name]?.push(['GDL-orti', 9, at('2026-12-31')])
    })
    runMonthly(deps('2027-01-01'))
    expect(usage()).toEqual([['2026-12', 'richieste GdL', 1, '', 1]])
  })

  it('senza la scheda «Richieste GdL», niente riga e niente da dire', () => {
    const { deps, usage } = setup()
    const { lines } = runMonthly(deps('2026-11-01'))
    expect(usage()).toEqual([])
    expect(lines.join(' ')).not.toContain('Richieste GdL')
  })

  it('senza la colonna «richieste» in «Uso», niente riga, e una riga dice di lanciare setupBussola', () => {
    const { deps, content } = setup(false, (sheets) => {
      requests(sheets)
      sheets[SHEETS.usage.name] = [['mese', 'area', 'persone distinte', 'su quante']]
    })
    const { lines } = runMonthly(deps('2026-11-01'))
    expect(content.values(SHEETS.usage.name)).toEqual([['mese', 'area', 'persone distinte', 'su quante']])
    expect(lines).toContain(
      'In «Uso» manca la colonna «richieste»: le richieste GdL non si contano. Lancia setupBussola.',
    )
  })

  it('se la colonna arriva dopo il primo del mese (setupBussola lanciato tardi), la riga del mese prima arriva la notte dopo', () => {
    let usageSheet: unknown[][] = []
    const { deps, usage } = setup(false, (sheets) => {
      requests(sheets)
      usageSheet = [['mese', 'area', 'persone distinte', 'su quante']]
      sheets[SHEETS.usage.name] = usageSheet
    })
    runMonthly(deps('2026-11-01'))
    expect(usage()).toEqual([])
    usageSheet[0]?.push('richieste')
    const { lines } = runMonthly(deps('2026-11-02'))
    expect(usage()).toEqual([['2026-10', 'richieste GdL', 2, '', 3]])
    expect(lines).toContain('Richieste GdL di 2026-10 in «Uso»: 3, da 2 soci.')
    // E la notte dopo ancora non si riscrive.
    runMonthly(deps('2026-11-03'))
    expect(usage()).toHaveLength(1)
  })
})

describe('la pulizia dei dati scaduti, fra i lavori del mese (T8)', () => {
  function cleaning(fails = false, change: (sheets: Record<string, unknown[][]>) => void = () => undefined) {
    const { deps, state, saved, content } = setup(fails, change)
    const soci = memoryWorkbook(demoSociSheets())
    // Le schede coi soli titoli, come le lasciano le preparazioni: una che manca la pulizia la dice.
    for (const spec of Object.values(SHEETS)) content.sheets[spec.name] ??= [[...spec.columns]]
    for (const spec of Object.values(SOCI_SHEETS)) soci.sheets[spec.name] ??= [[...spec.columns]]
    const dispatch = SOCI_SHEETS.dispatch.name
    soci.sheets[dispatch] = [
      [...SOCI_SHEETS.dispatch.columns],
      [3, 'sollecito', 2024, 'mail', new Date('2024-11-30T10:00:00Z'), 'Carla'],
      [4, 'sollecito', 2026, 'mail', new Date('2026-03-01T10:00:00Z'), 'Carla'],
    ]
    const cleanup = (today: string, enabled: boolean): CleanupDeps => ({
      content,
      soci,
      forms: { updates: memoryArchive([]), meetings: memoryArchive([]), commitments: memoryArchive([]) },
      state,
      today,
      toCalendarDate: romeDate,
      enabled,
    })
    const run = (today: string, enabled = true) =>
      runMonthly({ ...deps(today), soci, cleanup: cleanup(today, enabled) })
    return { run, state, saved, sent: () => (soci.sheets[dispatch] ?? []).slice(1).map((row) => row[0]) }
  }

  it('il primo del mese toglie ciò che è scaduto e dice quanto; le altre notti niente', () => {
    const { run, sent, saved } = cleaning()
    const first = run('2026-12-01')
    expect(first.ran).toBe(true)
    expect(first.lines).toEqual([
      'Scadenza «misura» di 2026-12 creata: MIS-O9-2026-12.',
      'Richieste GdL di 2026-11 in «Uso»: 0, da 0 soci.',
      'Libro soci salvato nel Drive: «Libro soci al 2026-12-01».',
      'Pulizia dei dati scaduti. Ultimo giro, 01/12/2026: nel mese ha tolto 1 riga.',
      '«Invii»: 1 riga',
    ])
    expect(sent()).toEqual([4])
    expect(run('2026-12-02')).toEqual({ ran: false, lines: [] })
    expect(saved).toHaveLength(1)
  })

  it('spenta, com’è di partenza, dice quanto toglierebbe e non tocca niente', () => {
    const { run, sent } = cleaning()
    expect(run('2026-12-01', false).lines).toContain(
      'Pulizia dei dati scaduti. È spenta: conta e non toglie niente. La accende chi cura la Bussola. Ultimo giro, 01/12/2026: toglierebbe 1 riga.',
    )
    expect(sent()).toEqual([3, 4])
  })

  it('accesa a metà mese gira la notte dopo, anche se i lavori del mese sono già fatti', () => {
    const { run, sent } = cleaning()
    run('2026-12-01', false)
    const night = run('2026-12-10', true)
    expect(night.ran).toBe(true)
    expect(sent()).toEqual([4])
  })

  it('se il libro soci non si salva, la pulizia gira lo stesso, e non si ripete con lui', () => {
    const { run, sent, state } = cleaning(true)
    run('2026-12-01')
    expect(sent()).toEqual([4])
    const second = run('2026-12-02')
    expect(second.lines).toEqual(['Libro soci non salvato: Drive non risponde. Ci riprovo domani notte.'])
    expect(readCleanupState(state)).toMatchObject({ ranOn: '2026-12-01', applied: true })
  })

  it('se un’altra scheda ferma i lavori del mese, la pulizia gira lo stesso', () => {
    const { run, sent } = cleaning(false, (sheets) => {
      sheets[SHEETS.joinRequests.name] = [[...SHEETS.joinRequests.columns]]
      sheets[SHEETS.usage.name] = [['mese', 'zona', 'richieste']]
    })
    expect(() => run('2026-12-01')).toThrow('«Uso»: manca la colonna «area».')
    expect(sent()).toEqual([4])
  })
})
