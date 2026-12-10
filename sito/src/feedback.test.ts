import { describe, expect, it } from 'vitest'
import { feedbackUrl } from './feedback.ts'

describe('l’indirizzo del Modulo dei riscontri (TB)', () => {
  it.each([
    'https://forms.gle/AbC123xyz',
    'https://forms.gle/a-b_c9',
    'https://docs.google.com/forms/d/e/1FAIpQLSprova/viewform',
    'https://docs.google.com/forms/d/e/1FAIpQLSprova/viewform?usp=sf_link',
  ])('%s è di un Modulo Google', (url) => {
    expect(feedbackUrl(url)).toBe(url)
  })

  it('gli spazi attorno si tolgono', () => {
    expect(feedbackUrl('  https://forms.gle/AbC123xyz\n')).toBe('https://forms.gle/AbC123xyz')
  })

  it.each([
    ['la variabile che manca', undefined],
    ['la variabile vuota', ''],
    ['solo spazi', '   '],
    ['un altro sito', 'https://example.org/modulo'],
    ['senza https', 'http://forms.gle/AbC123xyz'],
    ['il link corto senza il codice', 'https://forms.gle/'],
    ['un sito che finge il link corto', 'https://forms.gle.example.org/AbC123xyz'],
    ['un sito che finge Google', 'https://docs.google.com.example.org/forms/d/e/x/viewform'],
    ['un documento di Google che non è un Modulo', 'https://docs.google.com/document/d/abc/edit'],
    ['un nome utente prima dell’host', 'https://forms.gle@example.org/AbC123xyz'],
    ['uno script', 'javascript:alert(1)'],
    ['un Modulo con una mail dentro', 'https://docs.google.com/forms/d/e/x/viewform?entry.1=anna@example.org'],
    ['un valore che non è un testo', 42],
  ])('%s non vale: niente fascia', (_, value) => {
    expect(feedbackUrl(value)).toBeNull()
  })
})
