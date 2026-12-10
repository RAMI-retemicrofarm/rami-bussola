// Una mail o un numero di telefono in un testo libero: ciò che non va mai su Cloudflare (cartamodello, «Niente
// anagrafica conservata in chiaro fuori da Google»). Il riconoscimento serve in cinque punti. Il primo è il controllo di
// ogni istantanea prima della pubblicazione (motore, snapshots.ts), che resta l'ultima difesa. Il secondo, da TB, è la
// lettura delle risposte dei Moduli (motore, form.ts): una risposta con un contatto in un testo che andrebbe su
// Cloudflare non si applica e resta «da controllare», invece di entrare nel Foglio e fermare la pubblicazione per tutti.
// Il terzo, da T10, è la nota di «A che punto sono» (commitments.ts, `cleanProgressText`), che la vetrina, la porta e
// il motore puliscono allo stesso modo. Il quarto, da T8, sono le esportazioni di ogni mese (motore, exports.ts), che
// nei testi li tolgono; il quinto le note di chi ha receduto, che la pulizia fa guardare a una persona (cleanup.ts).
// Il riconoscimento è uno solo apposta, e per questo sta qui, nella parte condivisa: se un punto lasciasse passare ciò
// che l'istantanea ferma, il blocco tornerebbe.

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/
/** Date (12/11/2026, 3.11.2026, 2026-10-18, 12/11) e ore (18:30, 9.15): si tolgono prima di cercare un telefono. */
const DATES_AND_TIMES =
  /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\b|\b(?:[01]?\d|2[0-3])[:.][0-5]\d\b/g
/** Nove cifre o più, con al più due fra spazi, punti, trattini, barre e parentesi fra l'una e l'altra: un telefono. */
const PHONE = /\d(?:[\s.\-/()]{0,2}\d){8,}/

export const hasEmail = (text: string): boolean => EMAIL.test(text)

/** «c'è una mail» o «c'è un numero di telefono»; null se nel testo non c'è né l'una né l'altro. */
export function contactIn(text: string): string | null {
  if (hasEmail(text)) return 'c’è una mail'
  if (PHONE.test(text.replace(DATES_AND_TIMES, ' # '))) return 'c’è un numero di telefono'
  return null
}

/**
 * Il testo senza contatti: «[mail tolta]» e «[numero tolto]» al posto di ciò che `contactIn` riconosce. Date e ore si
 * coprono con segni dello stesso numero, così un telefono si ritrova al suo posto nel testo.
 */
export function maskContacts(text: string): string {
  let masked = text.replace(/\S+/g, (word) => (hasEmail(word) ? '[mail tolta]' : word))
  for (;;) {
    const found = PHONE.exec(masked.replace(DATES_AND_TIMES, (date) => '#'.repeat(date.length)))
    if (!found) return masked
    masked = `${masked.slice(0, found.index)}[numero tolto]${masked.slice(found.index + found[0].length)}`
  }
}
