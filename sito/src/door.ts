// La vetrina verso la porta di servizio (T9, ADR 0003): le richieste che la vetrina non può soddisfare da sola, perché
// servono i Fogli, partono firmate verso il secondo progetto Apps Script. La firma è HMAC-SHA256 con Web Crypto sul
// testo di `signingInput` (condiviso/src/actions.ts), col segreto PORTA_SECRET; l'indirizzo è PORTA_URL. Tutti e due
// sono segreti di Pages. `fetch`, orologio e casuale entrano come parametri: le prove usano dei finti.
import {
  bytesToHex,
  isEmailShape,
  linkPayload,
  normalizeEmail,
  parseDoorAnswer,
  SECRET_MIN_LENGTH,
  signedRequestBody,
  signingInput,
  type DoorAction,
  type DoorAnswer,
  type SignedRequest,
} from '@bussola/condiviso'

export type Door = { url: string; secret: string }

/**
 * L'indirizzo e il segreto della porta; null se ne manca uno, o se il segreto è più corto del minimo (la porta lo
 * rifiuterebbe), e allora la richiesta non parte.
 */
export function doorOf(env: { PORTA_URL?: string; PORTA_SECRET?: string }): Door | null {
  const url = env.PORTA_URL?.trim()
  const secret = env.PORTA_SECRET?.trim()
  return url && secret && secret.length >= SECRET_MIN_LENGTH ? { url, secret } : null
}

export type DoorDeps = {
  fetch: typeof fetch
  now: () => number
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>
}

/** Il `fetch`, l'orologio e il casuale veri, letti al momento: così le prove li possono sostituire. */
const realDeps: DoorDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  random: (bytes) => crypto.getRandomValues(bytes),
}

/** Apps Script risponde di solito in 1–3 secondi; oltre i 20 la richiesta si lascia cadere. */
const DOOR_TIMEOUT_MS = 20_000

const utf8 = new TextEncoder()

/** La richiesta firmata: HMAC-SHA256 di `signingInput`, in esadecimale minuscolo. */
export async function sign(
  secret: string,
  action: DoorAction,
  payload: string,
  at: number,
  nonce: string,
): Promise<SignedRequest> {
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  const unsigned = { action, at, nonce, payload }
  const signature = await crypto.subtle.sign('HMAC', key, utf8.encode(signingInput(unsigned)))
  return { ...unsigned, signature: bytesToHex(new Uint8Array(signature)) }
}

/** 128 bit casuali, in 32 cifre esadecimali: una richiesta, un nonce. */
export const newNonce = (random: DoorDeps['random'] = realDeps.random) => bytesToHex(random(new Uint8Array(16)))

/** La POST firmata alla porta. Apps Script risponde 302 verso script.googleusercontent.com, e `fetch` segue il rimando. */
async function post(door: Door, action: DoorAction, payload: string, deps: DoorDeps): Promise<Response> {
  const request = await sign(door.secret, action, payload, deps.now(), newNonce(deps.random))
  return deps.fetch(door.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: signedRequestBody(request),
    signal: AbortSignal.timeout(DOOR_TIMEOUT_MS),
  })
}

/** Come si chiamano le azioni nel registro: un testo fisso, mai ciò che la richiesta porta. */
const ACTION_NAMES: Record<Exclude<DoorAction, 'link'>, string> = {
  apply: 'Mi candido',
  join: 'Voglio partecipare',
  progress: 'A che punto sono',
  deliver: 'Ho consegnato',
  confirm: 'Confermo la consegna',
}

/**
 * Le azioni dei soci e di chi verifica (T10): «Mi candido», «Voglio partecipare», «A che punto sono», «Ho consegnato»
 * e «Confermo la consegna». La pagina aspetta l'esito, perché deve dire com'è andata. Il contenuto viene già fatto dal
 * suo `…Payload` di condiviso. Restituisce l'esito della porta, o null se non è arrivato o non si legge: allora la
 * pagina dice che non siamo riusciti. Nel registro solo un testo fisso, lo stato e il tipo del guasto: mai il numero
 * socio, la mail, l'impegno, il testo, il segreto o il corpo. Non lancia mai.
 */
export async function sendAction(
  door: Door,
  action: Exclude<DoorAction, 'link'>,
  payload: string,
  deps: DoorDeps = realDeps,
): Promise<DoorAnswer | null> {
  let status = 0
  try {
    const response = await post(door, action, payload, deps)
    status = response.status
    const answer = response.ok ? parseDoorAnswer(await response.json().catch(() => null)) : null
    if (answer) return answer
    console.error(`${ACTION_NAMES[action]}: la porta non ha dato un esito`, status)
  } catch (error) {
    console.error(`${ACTION_NAMES[action]}: la chiamata alla porta non è riuscita`, status, (error as Error)?.name)
  }
  return null
}

/**
 * «Mandami un nuovo link» verso la porta. Gira dopo la risposta al socio, che non ne sa niente: se la mail non ha la
 * forma di una mail non parte nulla, e un errore della porta finisce solo nel registro, con un testo fisso e lo stato.
 * Mai la mail, il segreto o il corpo: il registro di Pages lo legge chi gestisce l'account. Non lancia mai.
 */
export async function askForLink(door: Door, email: string, deps: DoorDeps = realDeps): Promise<void> {
  if (!isEmailShape(normalizeEmail(email))) return
  let status = 0
  try {
    const response = await post(door, 'link', linkPayload(email), deps)
    status = response.status
    const answer: unknown = response.ok ? await response.json().catch(() => null) : null
    if (typeof answer === 'object' && answer !== null && (answer as { ok?: unknown }).ok === true) return
    console.error('Mandami un nuovo link: la porta non ha risposto ok', status)
  } catch (error) {
    // Del guasto solo il tipo (TimeoutError, TypeError…): il messaggio potrebbe portare l'indirizzo o altro.
    console.error('Mandami un nuovo link: la chiamata alla porta non è riuscita', status, (error as Error)?.name)
  }
}
