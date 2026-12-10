// Il numero socio come lo scrive la segreteria in «Soci», e come viaggia fra la vetrina e la porta (T10). Lo stesso
// controllo che il motore fa sulle colonne degli impegni (motore/src/commitments.ts). Solo ES2020.

/** Lettere, cifre e trattini, senza spazi né chiocciole. */
const MEMBER_NUMBER = /^[\p{L}\d-]+$/u

/** Un numero socio: lettere, cifre e trattini, con almeno una cifra. Un nome («Lia-Prova») non lo è. */
export const isMemberNumber = (value: unknown): value is string =>
  typeof value === 'string' && MEMBER_NUMBER.test(value) && /\d/.test(value)
