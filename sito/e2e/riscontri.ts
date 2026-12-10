/**
 * Il Modulo dei riscontri delle E2E, finto: la fascia «Versione di prova» (TB) si prova anche quando in wrangler.jsonc
 * la variabile BETA_FEEDBACK_URL è vuota, com'è prima che il Modulo vero ci sia e dopo la consegna. Lo dà al server
 * di prova playwright.config.ts.
 */
export const BETA_FEEDBACK_URL = 'https://forms.gle/prova-e2e'
