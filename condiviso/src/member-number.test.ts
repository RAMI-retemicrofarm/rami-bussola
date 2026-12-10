import { describe, expect, it } from 'vitest'
import { isMemberNumber } from './member-number.ts'

describe('isMemberNumber', () => {
  it('un numero socio: lettere, cifre e trattini, con almeno una cifra', () => {
    for (const value of ['34', '012', 'RM-2026-07', 'A1', 'È7']) expect(isMemberNumber(value)).toBe(true)
  })

  it('un nome, una mail, un testo con gli spazi o senza cifre non lo sono', () => {
    for (const value of ['', 'Mario', 'Lia-Prova', 'socia@example.org', '3 4', ' 34', '34\n', '-', 34, null]) {
      expect(isMemberNumber(value)).toBe(false)
    }
  })
})
