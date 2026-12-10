import { romeDate } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import {
  ACCESS_COPY_KEY,
  logAccessEdit,
  recentAccessChanges,
  rememberAccess,
  UNKNOWN_BEFORE,
  type AccessEdit,
} from './access-log.ts'
import { readTable } from './content.ts'
import { SOCI_SHEETS } from './members.ts'
import { memoryState, memoryWorkbook } from './memory.ts'

const when = new Date('2026-11-05T09:30:00Z')
const HEADER = [...SOCI_SHEETS.access.columns]
const ANNA = ['Anna Neri', 'anna@example.org', 'segretario', 'sì', 'sì', 'no']
const UGO = ['Ugo Bassi', 'ugo@example.org', 'tesoriere', 'sì', 'sì', 'sì']
const CARLA = ['Carla Riva', 'carla@example.org', 'segreteria part-time', 'sì', 'no', 'no']
const EMPTY = ['', '', '', '', '', '']
/** La griglia di «Accessi»: mille righe e ventisei colonne, come nasce una scheda. */
const GRID = { rows: 1000, columns: 26 }
/** «Accessi» com'è dopo il cambio, e il registro vuoto. */
const sheets = (access: unknown[][] = [ANNA, UGO]) => ({
  Accessi: [HEADER, ...access],
  'Registro di Accessi': [[...SOCI_SHEETS.accessLog.columns]],
})
/** Un cambio a mano della cella D3, «può registrare» di Ugo: Google dà il valore di prima e quello di dopo. */
const edit = (change: Partial<AccessEdit>): AccessEdit => ({
  sheet: 'Accessi',
  cells: 'D3',
  row: 2,
  column: 3,
  rows: 1,
  columns: 1,
  oldValue: 'no',
  value: 'sì',
  user: 'segreteria@example.org',
  when,
  grid: GRID,
  ...change,
})
/** Un cambio che Google non racconta: un valore incollato, o più celle insieme. */
const pasted = (cells: string, row: number, column: number, rows = 1, columns = 1): Partial<AccessEdit> => ({
  cells,
  row,
  column,
  rows,
  columns,
  oldValue: undefined,
  value: undefined,
})
/** Lo stato con «Accessi» com'era prima del cambio, come lo ricorda il motore, col registro ancora vuoto. */
const remembered = (access: unknown[][], grid = GRID) => {
  const state = memoryState()
  rememberAccess(memoryWorkbook(sheets(access)), state, grid)
  return state
}
const log = (workbook: ReturnType<typeof memoryWorkbook>) => workbook.sheets['Registro di Accessi']?.slice(1)
const USER = 'segreteria@example.org'

describe('logAccessEdit', () => {
  it('una cella di «Accessi» scritta a mano: quando, chi, quale cella, prima e dopo', () => {
    const workbook = memoryWorkbook(sheets())
    expect(logAccessEdit(workbook, memoryState(), edit({}))).toBe(true)
    expect(log(workbook)).toEqual([[when, USER, 'D3', 'no', 'sì']])
  })

  it('chi non si sa è «non noto»; una cella scritta a mano dov’era vuoto, o cancellata, resta vuota', () => {
    const workbook = memoryWorkbook(sheets([ANNA, ['Ugo Bassi', 'ugo@example.org', 'tesoriere', '', 'sì', 'sì']]))
    logAccessEdit(workbook, memoryState(), edit({ user: '', oldValue: undefined, value: 'sì' }))
    logAccessEdit(workbook, memoryState(), edit({ oldValue: 'sì', value: undefined }))
    expect(log(workbook)).toEqual([
      [when, 'non noto', 'D3', '', 'sì'],
      [when, USER, 'D3', 'sì', ''],
    ])
  })

  // Google dice che il prima manca solo se la cella era vuota. Se il motore, che ricorda «Accessi» com'era, sa che lì
  // c'era un valore, le due voci non tornano: «prima vuota» non si scrive.
  it('una cella scritta a mano senza il prima, dove il motore ricorda un valore: «non si sa», non vuota', () => {
    const workbook = memoryWorkbook(sheets())
    const state = remembered([ANNA, ['Ugo Bassi', 'ugo@example.org', 'tesoriere', 'no', 'sì', 'sì']])
    logAccessEdit(workbook, state, edit({ oldValue: undefined, value: 'sì' }))
    expect(log(workbook)).toEqual([[when, USER, 'D3', UNKNOWN_BEFORE, 'sì']])
  })

  it('una cella scritta a mano dov’era vuoto, e il motore lo ricorda vuoto o ha già il cambio: resta vuota', () => {
    const empty = memoryWorkbook(sheets())
    logAccessEdit(
      empty,
      remembered([ANNA, ['Ugo Bassi', 'ugo@example.org', 'tesoriere', '', 'sì', 'sì']]),
      edit({ oldValue: undefined, value: 'sì' }),
    )
    expect(log(empty)).toEqual([[when, USER, 'D3', '', 'sì']])
    const already = memoryWorkbook(sheets())
    logAccessEdit(already, remembered([ANNA, UGO]), edit({ oldValue: undefined, value: 'sì' }))
    expect(log(already)).toEqual([[when, USER, 'D3', '', 'sì']])
  })

  // Per una cella cancellata Google può mandare, al posto del valore di dopo, un oggetto col valore di prima.
  it('una cella cancellata, se il dopo arriva come oggetto: si legge dal Foglio, e non si scrive l’oggetto', () => {
    const workbook = memoryWorkbook(sheets([ANNA, ['Ugo Bassi', 'ugo@example.org', 'tesoriere', '', 'sì', 'sì']]))
    logAccessEdit(workbook, memoryState(), edit({ oldValue: 'sì', value: { oldValue: 'sì' } }))
    expect(log(workbook)).toEqual([[when, USER, 'D3', 'sì', '']])
  })

  // Il 13/11/2026 la mail incollata in B2 è rimasta vuota nel registro: per un valore incollato Google non dà né
  // `e.value` né `e.oldValue`, anche se la cella è una sola.
  it('una cella incollata: il dopo si legge dal Foglio; il prima, se non è ricordato, è «non si sa»', () => {
    const workbook = memoryWorkbook(sheets())
    logAccessEdit(workbook, memoryState(), edit(pasted('B2', 1, 1)))
    expect(log(workbook)).toEqual([[when, USER, 'B2', UNKNOWN_BEFORE, 'anna@example.org']])
    expect(UNKNOWN_BEFORE).toBe('non si sa')
  })

  it('una cella incollata sopra un valore: il prima viene da «Accessi» com’era', () => {
    const workbook = memoryWorkbook(sheets())
    const state = remembered([['Anna Neri', 'vecchia@example.org', 'segretario', 'sì', 'sì', 'no'], UGO])
    logAccessEdit(workbook, state, edit(pasted('B2', 1, 1)))
    expect(log(workbook)).toEqual([[when, USER, 'B2', 'vecchia@example.org', 'anna@example.org']])
  })

  it('più celle scritte insieme: dopo, i valori uniti con « · »; prima, quelli di «Accessi» com’era', () => {
    const now = [ANNA, ['Ugo', 'u@x.org', '', '', '', '']]
    const unknown = memoryWorkbook(sheets(now))
    logAccessEdit(unknown, memoryState(), edit(pasted('A3:C3', 2, 0, 1, 3)))
    expect(log(unknown)).toEqual([[when, USER, 'A3:C3', UNKNOWN_BEFORE, 'Ugo · u@x.org · ']])
    const known = memoryWorkbook(sheets(now))
    logAccessEdit(known, remembered([ANNA, ['Ada', '', 'tesoriere', '', '', '']]), edit(pasted('A3:C3', 2, 0, 1, 3)))
    expect(log(known)).toEqual([[when, USER, 'A3:C3', 'Ada ·  · tesoriere', 'Ugo · u@x.org · ']])
  })

  it('più celle scritte dov’era vuoto: il prima è vuoto, perché si sa', () => {
    const workbook = memoryWorkbook(sheets([ANNA, ['Ugo', 'u@x.org', 'tesoriere', '', '', '']]))
    logAccessEdit(workbook, remembered([ANNA, ['Ugo', '', '', '', '', '']]), edit(pasted('B3:C3', 2, 1, 1, 2)))
    expect(log(workbook)).toEqual([[when, USER, 'B3:C3', '', 'u@x.org · tesoriere']])
  })

  // Il 13/11/2026 una riga svuotata tutta insieme ha lasciato nel registro solo «A2:F2»: non si sapeva chi c'era.
  it('più celle svuotate insieme: il prima dice chi c’era', () => {
    const workbook = memoryWorkbook(sheets([ANNA, EMPTY]))
    logAccessEdit(workbook, remembered([ANNA, UGO]), edit(pasted('A3:F3', 2, 0, 1, 6)))
    expect(log(workbook)).toEqual([[when, USER, 'A3:F3', 'Ugo Bassi · ugo@example.org · tesoriere · sì · sì · sì', '']])
  })

  it('una riga intera o una colonna intera si fermano ai dati: niente code di celle vuote', () => {
    // Svuotata l'ultima riga, per Google i dati finiscono alla riga di Anna: l'intervallo «3:3» va oltre.
    const workbook = memoryWorkbook(sheets([ANNA]))
    const state = remembered([ANNA, UGO])
    logAccessEdit(workbook, state, edit(pasted('3:3', 2, 0, 1, 26)))
    logAccessEdit(workbook, state, edit(pasted('G:G', 0, 6, 1000, 1)))
    expect(log(workbook)).toEqual([
      [when, USER, '3:3', 'Ugo Bassi · ugo@example.org · tesoriere · sì · sì · sì', ''],
      [when, USER, 'G:G', UNKNOWN_BEFORE, ''],
    ])
  })

  it('se fuori dalle celle cambiate «Accessi» non è più com’era, il prima non si inventa', () => {
    // Qualcosa è cambiato senza passare dal registro: Ugo è salito alla riga 2, e ora lo si svuota.
    const workbook = memoryWorkbook(sheets([EMPTY]))
    logAccessEdit(workbook, remembered([ANNA, UGO]), edit(pasted('A2:F2', 1, 0, 1, 6)))
    expect(log(workbook)).toEqual([[when, USER, 'A2:F2', UNKNOWN_BEFORE, '']])
  })

  // «Elimina riga» non fa scattare il registro, ma toglie una riga alla griglia della scheda. Senza guardare la
  // griglia, il registro darebbe a chi svuota o incolla dopo anche ciò che un altro ha tolto prima.
  it('una riga tolta con «Elimina riga», poi le celle svuotate lì: non dice che c’era chi era già stato tolto', () => {
    // Ricordate Anna, Ugo e Carla. Tolta la riga di Ugo, Carla sale alla riga 3; poi si svuotano le righe 3 e 4.
    const workbook = memoryWorkbook(sheets([ANNA]))
    const state = remembered([ANNA, UGO, CARLA])
    logAccessEdit(workbook, state, edit({ ...pasted('A3:F4', 2, 0, 2, 6), grid: { rows: 999, columns: 26 } }))
    expect(log(workbook)).toEqual([[when, USER, 'A3:F4', UNKNOWN_BEFORE, '']])
  })

  it('una riga tolta con «Elimina riga», poi una riga incollata al suo posto: il prima non è chi era stato tolto', () => {
    const lia = ['Lia Rossi', 'lia@example.org', 'tesoriere', 'sì', 'sì', 'sì']
    const workbook = memoryWorkbook(sheets([ANNA, lia]))
    const state = remembered([ANNA, UGO])
    logAccessEdit(workbook, state, edit({ ...pasted('A3:F3', 2, 0, 1, 6), grid: { rows: 999, columns: 26 } }))
    expect(log(workbook)).toEqual([[when, USER, 'A3:F3', UNKNOWN_BEFORE, lia.join(' · ')]])
    // Da qui la scheda è ricordata con la griglia nuova: il cambio dopo ha di nuovo il suo prima.
    workbook.sheets['Accessi']?.splice(2, 1, EMPTY)
    logAccessEdit(workbook, state, edit({ ...pasted('A3:F3', 2, 0, 1, 6), grid: { rows: 999, columns: 26 } }))
    expect(log(workbook)?.[1]).toEqual([when, USER, 'A3:F3', lia.join(' · '), ''])
  })

  it('se «Accessi» com’era ha già il cambio (due cambi vicini), il prima non si sa', () => {
    const workbook = memoryWorkbook(sheets())
    logAccessEdit(workbook, remembered([ANNA, UGO]), edit(pasted('B2', 1, 1)))
    expect(log(workbook)).toEqual([[when, USER, 'B2', UNKNOWN_BEFORE, 'anna@example.org']])
  })

  // Due cambi vicini possono partire insieme, e chi ha letto per primo può ricordare per ultimo: ciò che è ricordato
  // vale solo se dal suo cambio il registro non ha avuto altre righe.
  it('se il registro ha una riga in più di quando «Accessi» è stata ricordata, il prima non si sa', () => {
    const workbook = memoryWorkbook(sheets())
    workbook.sheets['Registro di Accessi']?.push([when, 'altra@example.org', 'B3', 'x', 'ugo@example.org'])
    const state = remembered([['Anna Neri', 'vecchia@example.org', 'segretario', 'sì', 'sì', 'no'], UGO])
    logAccessEdit(workbook, state, edit(pasted('B2', 1, 1)))
    expect(log(workbook)?.[1]).toEqual([when, USER, 'B2', UNKNOWN_BEFORE, 'anna@example.org'])
  })

  it('dopo ogni cambio ricorda «Accessi» com’è, per il cambio dopo', () => {
    const workbook = memoryWorkbook(sheets())
    const state = memoryState()
    logAccessEdit(workbook, state, edit({}))
    // Ora si svuota la riga di Ugo: il prima viene da ciò che il primo cambio ha ricordato.
    workbook.sheets['Accessi']?.splice(2, 1, EMPTY)
    logAccessEdit(workbook, state, edit(pasted('A3:F3', 2, 0, 1, 6)))
    expect(log(workbook)?.[1]).toEqual([
      when,
      USER,
      'A3:F3',
      'Ugo Bassi · ugo@example.org · tesoriere · sì · sì · sì',
      '',
    ])
  })

  it('se il registro non si può scrivere, l’errore esce e ciò che era ricordato non vale più', () => {
    const access = [['Anna Neri', 'nuova@example.org', 'segretario', 'sì', 'sì', 'no'], UGO]
    const broken = memoryWorkbook({ Accessi: [HEADER, ...access] })
    const state = remembered([ANNA, UGO])
    expect(() => logAccessEdit(broken, state, edit(pasted('B2', 1, 1)))).toThrow(
      'Manca la scheda «Registro di Accessi».',
    )
    // Il registro torna, e B2 cambia ancora: il prima non è la mail di due cambi fa.
    const workbook = memoryWorkbook(sheets([['Anna Neri', 'terza@example.org', 'segretario', 'sì', 'sì', 'no'], UGO]))
    logAccessEdit(workbook, state, edit(pasted('B2', 1, 1)))
    expect(log(workbook)).toEqual([[when, USER, 'B2', UNKNOWN_BEFORE, 'terza@example.org']])
  })

  it('se le proprietà dello script non si leggono, il cambio si scrive lo stesso, senza il prima', () => {
    const workbook = memoryWorkbook(sheets())
    const state = memoryState()
    const deaf = {
      ...state,
      get: () => {
        throw new Error('Service error: Properties')
      },
    }
    expect(logAccessEdit(workbook, deaf, edit(pasted('B2', 1, 1)))).toBe(true)
    expect(log(workbook)).toEqual([[when, USER, 'B2', UNKNOWN_BEFORE, 'anna@example.org']])
  })

  it('se non si scrivono, il cambio è già nel registro e l’errore esce', () => {
    const workbook = memoryWorkbook(sheets())
    const state = remembered([['Anna Neri', 'vecchia@example.org', 'segretario', 'sì', 'sì', 'no'], UGO])
    const mute = {
      ...state,
      set: () => {
        throw new Error('Service error: Properties')
      },
    }
    expect(() => logAccessEdit(workbook, mute, edit(pasted('B2', 1, 1)))).toThrow('Service error: Properties')
    expect(log(workbook)).toEqual([[when, USER, 'B2', 'vecchia@example.org', 'anna@example.org']])
    // Ciò che è rimasto ricordato è di una riga del registro fa: al cambio dopo non vale.
    workbook.sheets['Accessi']?.splice(1, 1, ['Anna Neri', 'terza@example.org', 'segretario', 'sì', 'sì', 'no'])
    logAccessEdit(workbook, state, edit(pasted('B2', 1, 1)))
    expect(log(workbook)?.[1]).toEqual([when, USER, 'B2', UNKNOWN_BEFORE, 'terza@example.org'])
  })

  it('ciò che è ricordato in un’altra forma, o rotto, non vale e non ferma il registro', () => {
    const old = JSON.stringify([HEADER, ['Anna Neri', 'vecchia@example.org', 'segretario', 'sì', 'sì', 'no'], UGO])
    const cells = JSON.stringify([HEADER])
    for (const saved of ['{', 'null', '"x"', '[]', old, `{"grid":[1000],"logged":0,"cells":${cells}}`, '{"a":1}']) {
      const workbook = memoryWorkbook(sheets())
      const state = memoryState()
      state.set(ACCESS_COPY_KEY, saved)
      logAccessEdit(workbook, state, edit(pasted('B2', 1, 1)))
      expect(log(workbook), saved).toEqual([[when, USER, 'B2', UNKNOWN_BEFORE, 'anna@example.org']])
    }
  })

  it('le altre schede non si registrano, e non toccano ciò che è ricordato', () => {
    const workbook = memoryWorkbook(sheets())
    const state = memoryState()
    expect(logAccessEdit(workbook, state, edit({ sheet: 'Soci' }))).toBe(false)
    expect(workbook.sheets['Registro di Accessi']).toHaveLength(1)
    expect(state.values.size).toBe(0)
  })
})

describe('rememberAccess', () => {
  it('ricorda le celle come testo, intestazione compresa, con la griglia e le righe del registro', () => {
    const state = memoryState()
    const workbook = memoryWorkbook(sheets([ANNA]))
    workbook.sheets['Registro di Accessi']?.push([when, 'altra@example.org', 'B3', 'x', 'y'])
    rememberAccess(workbook, state, GRID)
    expect(JSON.parse(state.get(ACCESS_COPY_KEY) ?? '')).toEqual({ grid: [1000, 26], logged: 1, cells: [HEADER, ANNA] })
  })

  it('senza il registro ricorda lo stesso, ma ciò che ricorda non varrà', () => {
    const state = memoryState()
    rememberAccess(memoryWorkbook({ Accessi: [HEADER, ANNA] }), state, GRID)
    expect(JSON.parse(state.get(ACCESS_COPY_KEY) ?? '')).toMatchObject({ logged: -1 })
  })

  it('una scheda troppo grande per una proprietà dello script non si ricorda: il prima non si saprà', () => {
    const state = remembered([ANNA])
    const many = Array.from({ length: 200 }, (_, i) => [
      `Persona ${i}`,
      `persona${i}@example.org`,
      'x',
      'sì',
      'sì',
      'no',
    ])
    rememberAccess(memoryWorkbook(sheets(many)), state, GRID)
    expect(state.get(ACCESS_COPY_KEY)).toBe('')
    const workbook = memoryWorkbook(sheets([EMPTY]))
    logAccessEdit(workbook, state, edit(pasted('A2:F2', 1, 0, 1, 6)))
    expect(log(workbook)).toEqual([[when, USER, 'A2:F2', UNKNOWN_BEFORE, '']])
  })

  // Una proprietà dello script tiene 9 kB, e le lettere accentate ne occupano due: si contano i byte, non i caratteri.
  it('il limite si conta in byte: tante lettere accentate pesano il doppio', () => {
    const state = memoryState()
    const accented = Array.from({ length: 60 }, () => ['è'.repeat(100), '', '', '', '', ''])
    const copy = JSON.stringify({ grid: [1000, 26], logged: 0, cells: [HEADER, ...accented] })
    expect(copy.length).toBeLessThan(8_000)
    rememberAccess(memoryWorkbook(sheets(accented)), state, GRID)
    expect(state.get(ACCESS_COPY_KEY)).toBe('')
  })
})

describe('recentAccessChanges', () => {
  const day = (days: number) => new Date(when.getTime() - days * 86_400_000)
  const formatInstant = (instant: Date) => `${romeDate(instant)} ore x`

  it('i cambi degli ultimi 30 giorni, dal più recente; uno di 31 giorni fa non c’è più', () => {
    const workbook = memoryWorkbook({
      'Registro di Accessi': [
        [...SOCI_SHEETS.accessLog.columns],
        [day(31), 'a@example.org', 'B2', 'x', 'y'],
        [day(30), 'b@example.org', 'C2', '', 'sì'],
        [day(10), 'non noto', 'A3:F3', '', 'Ugo · sì'],
        [day(12), 'c@example.org', 'D2', 'sì', 'no'],
      ],
    })
    const changes = recentAccessChanges(
      readTable(workbook, SOCI_SHEETS.accessLog),
      '2026-11-05',
      romeDate,
      formatInstant,
    )
    expect(changes).toEqual([
      { when: '2026-10-26 ore x', who: 'non noto', cells: 'A3:F3', before: '', after: 'Ugo · sì' },
      { when: '2026-10-24 ore x', who: 'c@example.org', cells: 'D2', before: 'sì', after: 'no' },
      { when: '2026-10-06 ore x', who: 'b@example.org', cells: 'C2', before: '', after: 'sì' },
    ])
  })
})
