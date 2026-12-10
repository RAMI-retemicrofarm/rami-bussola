// La fascia «Versione di prova · Dicci com'è andata» (TB): finché dura la prova, ogni pagina porta al Modulo dei
// riscontri. Il suo indirizzo sta nella variabile BETA_FEEDBACK_URL di wrangler.jsonc, col link corto di Google; alla
// consegna la variabile si svuota, e la fascia se ne va da sola.
import { isLinkUrl } from '@bussola/condiviso'

/** Un Modulo Google: il link corto (`forms.gle/<codice>`) o quello lungo (`docs.google.com/forms/…`). */
const GOOGLE_FORM = /^https:\/\/(?:forms\.gle\/[\w-]+$|docs\.google\.com\/forms\/)/

/**
 * L'indirizzo del Modulo dei riscontri, se la variabile ne ha uno; null se è vuota o porta altrove. La fascia apre
 * solo un Modulo Google: con un indirizzo sbagliato non c'è, invece di portare chi prova chissà dove.
 */
export function feedbackUrl(value: unknown): string | null {
  const url = typeof value === 'string' ? value.trim() : ''
  return isLinkUrl(url) && GOOGLE_FORM.test(url) ? url : null
}
