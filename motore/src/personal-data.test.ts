import { describe, expect, it } from 'vitest'
import { contactIn, hasEmail, maskContacts } from './personal-data.ts'

describe('una mail o un numero di telefono in un testo', () => {
  it.each([
    'scrivere a mario.rossi@example.org',
    'Mario.Rossi@Example.ORG, grazie',
    'mail: anna+bussola@example.co.uk.',
  ])('«%s» ha una mail', (text) => {
    expect(contactIn(text)).toBe('c’è una mail')
    expect(hasEmail(text)).toBe(true)
  })

  it.each([
    'chiamare il 333 123 4567',
    'tel. 333-1234567',
    '+39 06 1234 5678',
    'il fisso è 0544/123456',
    '(0544) 123 456',
    '3331234567',
  ])('«%s» ha un numero di telefono', (text) => {
    expect(contactIn(text)).toBe('c’è un numero di telefono')
    expect(hasEmail(text)).toBe(false)
  })

  it.each([
    '',
    'Fissate le date.',
    'Ci vediamo il 12/11/2026 alle 18:30, poi il 3.12.2026 alle 9.15',
    'Dal 2026-10-18 al 2026-11-20',
    'Il 5/12 alle 21:00, sala da 120 posti',
    'Raccolti 1.250 kg di semi in 14 orti, per 3.500 euro',
    'Sui social: @rami, e il gruppo «Orti e Suoli»',
  ])('«%s» non ha né mail né telefoni', (text) => {
    expect(contactIn(text)).toBeNull()
  })

  it('con una mail e un telefono dice la mail, che viene prima', () => {
    expect(contactIn('anna@example.org o 333 123 4567')).toBe('c’è una mail')
  })
})

describe('maskContacts: un testo senza mail né numeri di telefono (T8)', () => {
  it.each([
    ['scrivere a mario.rossi@example.org', 'scrivere a [mail tolta]'],
    ['anna@example.org o 333 123 4567', '[mail tolta] o [numero tolto]'],
    ['due: a@example.org e b@example.org', 'due: [mail tolta] e [mail tolta]'],
    ['chiamare il 333 123 4567 o lo 0544/123456', 'chiamare il [numero tolto] o lo [numero tolto]'],
    ['+39 06 1234 5678', '+[numero tolto]'],
    ['il 12/11/2026 alle 18:30 chiama 3331234567', 'il 12/11/2026 alle 18:30 chiama [numero tolto]'],
    ['3331234567 entro il 2026-11-20', '[numero tolto] entro il 2026-11-20'],
    ['', ''],
    ['Fissate le date: il 12/11/2026 e il 3.12.2026.', 'Fissate le date: il 12/11/2026 e il 3.12.2026.'],
    // Date e ore vicine hanno nove cifre e più, ma non sono un telefono.
    ['Ci vediamo il 12/11/2026 18:30', 'Ci vediamo il 12/11/2026 18:30'],
    ['2026-10-18/2026-11-20', '2026-10-18/2026-11-20'],
  ])('«%s» → «%s»', (text, expected) => {
    expect(maskContacts(text)).toBe(expected)
  })

  it.each([
    'mail: anna+bussola@example.co.uk. tel (0544) 123 456',
    'x@y.z@w.it 333.123.4567 / 333-765-4321',
    'dal 12/11/2026 333 1234567 al 13/11/2026',
    '1.2.3.4.5.6.7.8.9.0',
  ])('di «%s» non resta niente che si riconosca', (text) => {
    expect(contactIn(text)).not.toBeNull()
    expect(contactIn(maskContacts(text))).toBeNull()
  })
})
