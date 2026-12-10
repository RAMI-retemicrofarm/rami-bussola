// Il conto di «Mandami un nuovo link» per browser (T9): tre richieste nei 10 minuti dalla prima, poi si aspetta. Non è
// una difesa, la vera è nella porta: serve a dire subito a chi ritocca che il link è già partito.
import { describe, expect, it } from 'vitest'
import { LINK_LIMIT, LINK_WINDOW_MS, nextTally, tallyValue } from './new-link.ts'

const T = 1_795_338_000_000
const MINUTE = 60_000

describe('il conto delle richieste di un nuovo link', () => {
  it('sono 3 nei 10 minuti', () => {
    expect(LINK_LIMIT).toBe(3)
    expect(LINK_WINDOW_MS).toBe(10 * MINUTE)
  })

  it('la prima passa, col conto a uno e la finestra intera', () => {
    expect(nextTally(undefined, T)).toEqual({ allowed: true, tally: { count: 1, firstAt: T }, maxAge: 600 })
  })

  it('la seconda e la terza passano, e la finestra resta quella della prima', () => {
    const second = nextTally(tallyValue({ count: 1, firstAt: T }), T + MINUTE)
    expect(second).toEqual({ allowed: true, tally: { count: 2, firstAt: T }, maxAge: 540 })
    const third = nextTally(tallyValue({ count: 2, firstAt: T }), T + 1.5 * MINUTE)
    expect(third).toEqual({ allowed: true, tally: { count: 3, firstAt: T }, maxAge: 510 })
  })

  it('la quarta, al minuto 2 dalla prima, non passa', () => {
    expect(nextTally(tallyValue({ count: 3, firstAt: T }), T + 2 * MINUTE)).toEqual({ allowed: false })
  })

  it('al minuto 11 dalla prima passa, e il conto riparte da uno', () => {
    expect(nextTally(tallyValue({ count: 3, firstAt: T }), T + 11 * MINUTE)).toEqual({
      allowed: true,
      tally: { count: 1, firstAt: T + 11 * MINUTE },
      maxAge: 600,
    })
  })

  it('la finestra è [prima, prima + 10 minuti): un millisecondo prima della fine la quarta non passa', () => {
    expect(nextTally(tallyValue({ count: 3, firstAt: T }), T + LINK_WINDOW_MS - 1)).toEqual({ allowed: false })
  })

  it('a 10 minuti esatti dalla prima la finestra è chiusa: la quarta passa, e il conto riparte da uno', () => {
    expect(nextTally(tallyValue({ count: 3, firstAt: T }), T + LINK_WINDOW_MS)).toEqual({
      allowed: true,
      tally: { count: 1, firstAt: T + LINK_WINDOW_MS },
      maxAge: 600,
    })
  })

  it('Max-Age sono i secondi che mancano alla fine della finestra, arrotondati in su', () => {
    expect(nextTally(tallyValue({ count: 1, firstAt: T }), T + 1500)).toMatchObject({ maxAge: 599 })
  })

  it.each([
    ['vuoto', ''],
    ['di un’altra forma', 'abc'],
    ['senza ora', '2.'],
    ['col conto a zero', `0.${T}`],
    ['col conto oltre il tetto', `9.${T}`],
    ['con l’ora nel futuro', `3.${T + MINUTE}`],
    ['con l’ora non intera', `3.${T}.5`],
  ])('un cookie rovinato (%s) vale come assente', (_, value) => {
    expect(nextTally(value, T)).toEqual(nextTally(undefined, T))
  })
})
