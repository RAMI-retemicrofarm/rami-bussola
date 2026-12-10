// Le intestazioni di sicurezza della vetrina (cartamodello, «Sicurezza»): niente cornici, niente indici, niente
// sul telefono per le pagine riservate, solo HTTPS, niente camera, microfono e posizione. Valgono per ogni risposta,
// anche per i rifiuti e i rimandi.
import type { Context, MiddlewareHandler } from 'hono'
import { secureHeaders } from 'hono/secure-headers'

const baseHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'self'"],
    objectSrc: ["'none'"],
  },
  strictTransportSecurity: 'max-age=31536000',
  referrerPolicy: 'no-referrer',
  xFrameOptions: 'DENY',
  permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
})

/**
 * Le pagine coi moduli dei soci (T10): «Mi candido» e la sua risposta, la pagina del gruppo con «Voglio partecipare» e
 * la sua; Io con «A che punto sono» e «Ho consegnato», e la scheda in Riservata con «Confermo la consegna», con le
 * pagine che rispondono a quei moduli, che li rimostrano con l'errore. Su pages.dev valgono same-origin per lo stesso
 * motivo degli indirizzi dei soci; le altre restano no-referrer.
 */
const MEMBERS_FORMS = [
  /^\/impegni\/[^/]+\/candidati$/,
  /^\/gruppi\/[^/]+(\/partecipa)?$/,
  /^\/io(\/impegni\/[^/]+\/(a-che-punto|consegnato))?$/,
  /^\/riservata\/impegni\/[^/]+(\/conferma)?$/,
]
const hasMembersForm = (path: string) => MEMBERS_FORMS.some((pattern) => pattern.test(path))

/**
 * Le intestazioni di ogni risposta. Sugli indirizzi dei soci `Referrer-Policy` vale `same-origin` (T9): lì ci sono
 * due moduli, «Entra nella Bussola» ed «Esci», e con `no-referrer` il browser scrive `Origin: null` nella loro POST.
 * La protezione delle POST (`hono/csrf`) passerebbe solo dove c'è `Sec-Fetch-Site`, cioè non in Safari prima del 16.4:
 * su un iPhone fermo a iOS 15 «Entra nella Bussola» verrebbe rifiutato ogni volta. Verso gli altri siti `same-origin`
 * tace quanto `no-referrer`: non passa né l'indirizzo né l'origine.
 */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await baseHeaders(c, next)
  if (onMembersHost(c) || hasMembersForm(c.req.path)) c.header('Referrer-Policy', 'same-origin')
}

export const noIndex: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('X-Robots-Tag', 'noindex')
}

/** Per le pagine con i dati della Riservata: il telefono non le tiene. */
export const noStore: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
}

export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n'

/** Il sito della Riservata, dietro Access; gli indirizzi dei soci rispondono senza Access. */
export const RESERVED_ORIGIN = 'https://rami-bussola.pages.dev'

/**
 * Gli indirizzi dei soci (T9): quello di RAMI e quello di prova. Lì si entra col link personale (ADR 0003) e Access
 * non si guarda mai. Conta solo l'host esatto: un'anteprima come `xyz.bussola-soci.pages.dev` non è nell'elenco, e
 * resta dietro Access, che senza JWT rifiuta.
 */
export const MEMBERS_HOSTS: readonly string[] = ['bussola.retemicrofarm.it', 'bussola-soci.pages.dev']

/** Gli host di chi prova in locale: solo lì contano le intestazioni di prova delle E2E (qui e in access.ts). */
export const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Solo in locale: l'host per cui passare, per provare il dominio dei soci nelle E2E. */
export const LOCAL_HOST_HEADER = 'X-Bussola-Prova-Host'

/** L'host della richiesta; in locale, quello dell'intestazione di prova, se c'è. */
export function requestHost(c: Context): string {
  const host = new URL(c.req.url).hostname
  if (!LOCAL_HOSTS.has(host)) return host
  return c.req.header(LOCAL_HOST_HEADER)?.trim().toLowerCase() || host
}

export const onMembersHost = (c: Context) => MEMBERS_HOSTS.includes(requestHost(c))

/** Sugli indirizzi dei soci la Riservata non c'è: si rimanda a pages.dev, dietro Access. */
export const reservedOnPagesDev: MiddlewareHandler = async (c, next) => {
  if (!onMembersHost(c)) return next()
  const url = new URL(c.req.url)
  return c.redirect(`${RESERVED_ORIGIN}${url.pathname}${url.search}`, 302)
}
