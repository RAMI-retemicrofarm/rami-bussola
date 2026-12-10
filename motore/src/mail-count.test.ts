import { romeDate } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { readTable } from './content.ts'
import {
  countMail,
  DOOR_DAILY_MAILS,
  DOOR_DAILY_WATCH,
  DOOR_REWRITE_MS,
  doorMailCount,
  doorWroteLately,
  MAIL_COUNT_KEY,
  mailRecipients,
  readMailCount,
} from './mail-count.ts'
import { DOOR_SENDER, readDispatch, SOCI_SHEETS } from './members.ts'
import { memoryState, memoryWorkbook } from './memory.ts'

describe('il conto delle mail del giorno', () => {
  it('senza mail partite è zero', () => {
    expect(readMailCount(memoryState(), '2026-11-20')).toBe(0)
  })

  it('conta i destinatari di ogni mail del giorno', () => {
    const state = memoryState()
    countMail(state, '2026-11-20', { to: 'uno@example.org' })
    countMail(state, '2026-11-20', { to: 'due@example.org, tre@example.org' })
    expect(readMailCount(state, '2026-11-20')).toBe(3)
  })

  it('conta anche i destinatari in copia, che consumano la scorta di Google come gli altri (T10)', () => {
    const state = memoryState()
    countMail(state, '2026-11-20', { to: 'uno@example.org', cc: 'segreteria@example.org' })
    countMail(state, '2026-11-20', { to: 'due@example.org', cc: '' })
    expect(readMailCount(state, '2026-11-20')).toBe(3)
    expect(mailRecipients({ to: 'a@example.org, b@example.org', cc: 'c@example.org' })).toBe(3)
    expect(mailRecipients({ to: 'a@example.org' })).toBe(1)
  })

  it('il giorno dopo riparte da zero', () => {
    const state = memoryState()
    countMail(state, '2026-11-20', { to: 'uno@example.org' })
    expect(readMailCount(state, '2026-11-21')).toBe(0)
    countMail(state, '2026-11-21', { to: 'due@example.org' })
    expect(readMailCount(state, '2026-11-21')).toBe(1)
    expect(readMailCount(state, '2026-11-20')).toBe(0)
  })

  it('nella proprietà restano solo il giorno e il numero, mai un indirizzo', () => {
    const state = memoryState()
    countMail(state, '2026-11-20', { to: 'uno@example.org' })
    expect(JSON.parse(state.get(MAIL_COUNT_KEY) ?? 'null')).toEqual({ day: '2026-11-20', sent: 1 })
  })

  it('una proprietà che non si legge vale zero', () => {
    const state = memoryState()
    state.set(MAIL_COUNT_KEY, 'non è JSON')
    expect(readMailCount(state, '2026-11-20')).toBe(0)
    state.set(MAIL_COUNT_KEY, JSON.stringify({ day: '2026-11-20', sent: 'tante' }))
    expect(readMailCount(state, '2026-11-20')).toBe(0)
    countMail(state, '2026-11-20', { to: 'uno@example.org' })
    expect(readMailCount(state, '2026-11-20')).toBe(1)
  })
})

describe('le mail di link mandate dalla porta, da «Invii»', () => {
  const at = (iso: string) => new Date(iso)
  const rows = (...cells: unknown[][]) =>
    readDispatch(
      readTable(
        memoryWorkbook({ [SOCI_SHEETS.dispatch.name]: [[...SOCI_SHEETS.dispatch.columns], ...cells] }),
        SOCI_SHEETS.dispatch,
      ),
    )

  it('conta gli istanti distinti delle righe «link» con «da» sito, del giorno: una mail a due soci è una', () => {
    const dispatch = rows(
      [1, 'link', '', 'mail', at('2026-11-20T09:00:00Z'), DOOR_SENDER],
      [2, 'link', '', 'mail', at('2026-11-20T09:00:00Z'), DOOR_SENDER],
      [3, 'link', '', 'mail', at('2026-11-20T10:00:00Z'), DOOR_SENDER],
      // Della segreteria, di un altro tipo, di un altro giorno: non contano.
      [4, 'link', '', 'mail', at('2026-11-20T11:00:00Z'), 'Mario Segretario'],
      [5, 'sollecito', '', 'mail', at('2026-11-20T12:00:00Z'), DOOR_SENDER],
      [6, 'link', '', 'mail', at('2026-11-19T12:00:00Z'), DOOR_SENDER],
      [7, 'link', '', 'mail', 'non è una data', DOOR_SENDER],
    )
    expect(doorMailCount(dispatch, '2026-11-20', romeDate)).toBe(2)
  })

  it('il giorno si conta a Roma: le 23:30 di Roma del 19 sono il 19', () => {
    const dispatch = rows([1, 'link', '', 'mail', at('2026-11-19T22:30:00Z'), DOOR_SENDER])
    expect(doorMailCount(dispatch, '2026-11-19', romeDate)).toBe(1)
    expect(doorMailCount(dispatch, '2026-11-20', romeDate)).toBe(0)
  })

  it('«Mail del giorno» avvisa a metà del tetto della porta', () => {
    expect(DOOR_DAILY_WATCH).toBe(100)
    expect(DOOR_DAILY_WATCH).toBeLessThan(DOOR_DAILY_MAILS)
  })
})

describe('la porta ha scritto da poco', () => {
  const now = new Date('2026-11-20T10:00:00Z')
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
  const rows = (...cells: unknown[][]) =>
    readDispatch(
      readTable(
        memoryWorkbook({ [SOCI_SHEETS.dispatch.name]: [[...SOCI_SHEETS.dispatch.columns], ...cells] }),
        SOCI_SHEETS.dispatch,
      ),
    )

  it('la finestra è di un’ora', () => {
    expect(DOOR_REWRITE_MS).toBe(60 * 60_000)
  })

  it('una riga della porta di 59 minuti fa è recente; una di 61 no', () => {
    expect(doorWroteLately(rows([1, 'link', '', 'mail', minutesAgo(59), DOOR_SENDER]), now)).toBe(true)
    expect(doorWroteLately(rows([1, 'link', '', 'mail', minutesAgo(61), DOOR_SENDER]), now)).toBe(false)
  })

  it('le righe del motore o della segreteria non contano, anche di adesso', () => {
    const dispatch = rows(
      [1, 'link', '', 'mail', minutesAgo(1), 'motore'],
      [2, 'link', '', 'mail', minutesAgo(1), 'Mario Segretario'],
    )
    expect(doorWroteLately(dispatch, now)).toBe(false)
  })

  it('una riga senza data non conta', () => {
    expect(doorWroteLately(rows([1, 'link', '', 'mail', '', DOOR_SENDER]), now)).toBe(false)
  })

  it('una riga con l’ora nel futuro vale come recente entro l’ora: un orologio avanti non salta la riscrittura', () => {
    expect(doorWroteLately(rows([1, 'link', '', 'mail', minutesAgo(-59), DOOR_SENDER]), now)).toBe(true)
  })

  it('un’ora scritta male, lontana nel futuro, non tiene accesa la riscrittura fino a quel giorno', () => {
    expect(doorWroteLately(rows([1, 'link', '', 'mail', minutesAgo(-61), DOOR_SENDER]), now)).toBe(false)
    expect(doorWroteLately(rows([1, 'link', '', 'mail', new Date('2027-11-20T10:00:00Z'), DOOR_SENDER]), now)).toBe(
      false,
    )
  })

  it('senza righe è falso', () => {
    expect(doorWroteLately([], now)).toBe(false)
  })
})
