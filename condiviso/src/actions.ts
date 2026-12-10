// Le azioni firmate fra la vetrina e la porta di servizio (ADR 0003, T9). La vetrina firma ogni richiesta con
// HMAC-SHA256 su azione, ora, nonce e contenuto, con un segreto che conoscono solo lei e la porta. La porta rifà la
// firma e rifiuta ciò che non torna, ciò che è più vecchio di 5 minuti e ciò che ha già visto: il nonce, ricordato 10
// minuti. L'HMAC lo fa ogni runtime col suo strumento (Web Crypto nella vetrina, Utilities nella porta); qui c'è ciò
// che deve tornare uguale nei due: il testo che si firma, la forma della richiesta, la finestra, il vettore di prova.
// Ciò che arriva alla porta non è fidato finché non ha la forma giusta e la firma giusta. Solo ES2020.
import { cleanProgressText, isCommitmentId } from './commitments.ts'
import { normalizeEmail } from './fingerprint.ts'
import { isMemberNumber } from './member-number.ts'
import { isCalendarDate, type CalendarDate } from './projects.ts'

/**
 * Le azioni che la porta conosce: «Mandami un nuovo link» (T9), e da T10 «Mi candido» a un impegno aperto, «Voglio
 * partecipare» a un GdL, e per chi ha preso un impegno «A che punto sono» e «Ho consegnato»; per chi verifica
 * «Confermo la consegna».
 */
export const DOOR_ACTIONS = ['link', 'apply', 'join', 'progress', 'deliver', 'confirm'] as const
export type DoorAction = (typeof DOOR_ACTIONS)[number]

/** Una richiesta vale 5 minuti, prima e dopo: l'orologio di Cloudflare e quello di Google non sono lo stesso. */
export const SIGNATURE_WINDOW_MS = 5 * 60_000
/** Il nonce si ricorda 10 minuti, il doppio della finestra: finché una richiesta vale, non passa due volte. */
export const NONCE_SECONDS = 10 * 60
/**
 * Il segreto condiviso ha almeno 32 caratteri: un segreto più corto si rifiuta da tutte e due le parti, la vetrina non
 * firma e la porta non ascolta. Quello vero lo crea `npm run segreto -w motore`, 64 cifre esadecimali.
 */
export const SECRET_MIN_LENGTH = 32

export type SignedRequest = {
  action: DoorAction
  /** L'ora della firma, in millisecondi. */
  at: number
  /** 128 bit casuali, in 32 cifre esadecimali minuscole: una richiesta, un nonce. */
  nonce: string
  /** Il contenuto, già scritto in JSON: si firma il testo com'è, e chi riceve non deve riscriverlo uguale. */
  payload: string
  /** HMAC-SHA256 di `signingInput`, in 64 cifre esadecimali minuscole. */
  signature: string
}

const VERSION = 'bussola-porta-v1'
const NONCE = /^[0-9a-f]{32}$/
const SIGNATURE = /^[0-9a-f]{64}$/
const MAX_PAYLOAD = 2000
const MAX_BODY = 4096
const FIELDS = ['action', 'at', 'nonce', 'payload', 'signature']

/**
 * Il testo che si firma: versione, azione, ora, nonce e contenuto, uno per riga. Il contenuto sta in fondo, e gli
 * altri campi hanno una forma che non ammette un a capo: due richieste diverse non danno mai lo stesso testo.
 */
export function signingInput({ action, at, nonce, payload }: Omit<SignedRequest, 'signature'>): string {
  return [VERSION, action, String(at), nonce, payload].join('\n')
}

/** Il corpo della POST verso la porta. */
export function signedRequestBody({ action, at, nonce, payload, signature }: SignedRequest): string {
  return JSON.stringify({ action, at, nonce, payload, signature })
}

// Il testo di «A che punto sono» lo puliscono allo stesso modo la vetrina, la porta e il motore (commitments.ts).
export { cleanProgressText, PROGRESS_MAX } from './commitments.ts'

const isAction = (value: unknown): value is DoorAction =>
  typeof value === 'string' && (DOOR_ACTIONS as readonly string[]).includes(value)

/** La richiesta con la forma giusta, coi soli cinque campi; null per tutto il resto. Non guarda la firma. */
export function parseSignedRequest(text: string): SignedRequest | null {
  if (typeof text !== 'string' || text.length > MAX_BODY) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const names = Object.keys(value)
  if (names.length !== FIELDS.length || !names.every((name) => FIELDS.includes(name))) return null
  const { action, at, nonce, payload, signature } = value as Record<string, unknown>
  if (!isAction(action)) return null
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0) return null
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) return null
  if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD) return null
  if (typeof signature !== 'string' || !SIGNATURE.test(signature)) return null
  return { action, at, nonce, payload, signature }
}

/** Il confronto guarda tutte le cifre: il tempo che ci mette non dice dove sta la prima differenza. */
export function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

/**
 * Il controllo della porta su una richiesta con la forma giusta: prima l'ora, poi la firma, rifatta da chi riceve
 * (`expected`) col segreto su `signingInput`. Il nonce lo ricorda chi riceve, e solo dopo questo «ok».
 */
export function checkSigned(request: SignedRequest, expected: string, now: number): 'ok' | 'expired' | 'signature' {
  if (Math.abs(now - request.at) > SIGNATURE_WINDOW_MS) return 'expired'
  return sameHex(request.signature, expected) ? 'ok' : 'signature'
}

/** Il contenuto di «Mandami un nuovo link»: la mail scritta dal socio, e nient'altro. */
export type LinkRequest = { email: string }

const EMAIL_MAX = 254
/** La forma minima di una mail: qualcosa, una chiocciola sola, qualcosa; niente spazi. Non dice se esiste. */
export const isEmailShape = (value: string): boolean => value.length <= EMAIL_MAX && /^[^\s@]+@[^\s@]+$/.test(value)

export function linkPayload(email: string): string {
  return JSON.stringify({ email: normalizeEmail(email) })
}

/** La mail di una richiesta di link, se il contenuto ha solo quella, già normalizzata; null per tutto il resto. */
export function parseLinkPayload(payload: string): LinkRequest | null {
  let value: unknown
  try {
    value = JSON.parse(payload)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { email } = value as Record<string, unknown>
  if (Object.keys(value).length !== 1 || typeof email !== 'string') return null
  return isEmailShape(email) && normalizeEmail(email) === email ? { email } : null
}

/** Il contenuto JSON di un'azione, come oggetto; null se non è un oggetto JSON. */
function payloadObject(payload: string): Record<string, unknown> | null {
  let value: unknown
  try {
    value = JSON.parse(payload)
  } catch {
    return null
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** Il contenuto ha proprio queste chiavi, e nessun'altra. */
const hasOnly = (value: Record<string, unknown>, names: readonly string[]) =>
  Object.keys(value).length === names.length && names.every((name) => Object.prototype.hasOwnProperty.call(value, name))

/** «Mi candido»: chi si candida, col numero socio della sua sessione, e a quale impegno aperto. */
export type ApplyRequest = { memberNumber: string; commitmentId: string }

export function applyPayload({ memberNumber, commitmentId }: ApplyRequest): string {
  return JSON.stringify({ memberNumber, commitmentId })
}

/** Numero socio e impegno, se il contenuto ha solo quelli e con la forma giusta; null per tutto il resto. */
export function parseApplyPayload(payload: string): ApplyRequest | null {
  const value = payloadObject(payload)
  if (!value || !hasOnly(value, ['memberNumber', 'commitmentId'])) return null
  const { memberNumber, commitmentId } = value
  return isMemberNumber(memberNumber) && isCommitmentId(commitmentId) ? { memberNumber, commitmentId } : null
}

/** «Voglio partecipare»: chi lo chiede, col numero socio della sua sessione, e a quale GdL. */
export type JoinRequest = { memberNumber: string; groupId: string }

/**
 * Gli id della scheda «GdL» li scrive a mano chi cura la Bussola, senza una forma fissa (GDL-orti): qui un testo senza
 * spazi, di al più 40 caratteri. Se il GdL c'è lo sa solo la porta, nel Foglio.
 */
const GROUP_ID = /^\S{1,40}$/

export function joinPayload({ memberNumber, groupId }: JoinRequest): string {
  return JSON.stringify({ memberNumber, groupId })
}

/** Numero socio e GdL, se il contenuto ha solo quelli e con la forma giusta; null per tutto il resto. */
export function parseJoinPayload(payload: string): JoinRequest | null {
  const value = payloadObject(payload)
  if (!value || !hasOnly(value, ['memberNumber', 'groupId'])) return null
  const { memberNumber, groupId } = value
  return isMemberNumber(memberNumber) && typeof groupId === 'string' && GROUP_ID.test(groupId)
    ? { memberNumber, groupId }
    : null
}

/**
 * «A che punto sono»: l'incaricato, col numero socio della sua sessione, l'impegno e il testo, già passato da
 * `cleanProgressText`. Il testo pulito più lungo, anche coi caratteri che JSON allunga, sta nei 2000 del contenuto.
 */
export type ProgressRequest = { memberNumber: string; commitmentId: string; text: string }

export function progressPayload({ memberNumber, commitmentId, text }: ProgressRequest): string {
  return JSON.stringify({ memberNumber, commitmentId, text })
}

/**
 * Numero socio, impegno e testo, se il contenuto ha solo quelli e con la forma giusta; null per tutto il resto. Il
 * testo deve arrivare già pulito: la porta non riscrive ciò che è stato firmato.
 */
export function parseProgressPayload(payload: string): ProgressRequest | null {
  const value = payloadObject(payload)
  if (!value || !hasOnly(value, ['memberNumber', 'commitmentId', 'text'])) return null
  const { memberNumber, commitmentId, text } = value
  if (!isMemberNumber(memberNumber) || !isCommitmentId(commitmentId) || typeof text !== 'string') return null
  return cleanProgressText(text) === text ? { memberNumber, commitmentId, text } : null
}

/** «Ho consegnato»: l'incaricato, col numero socio della sua sessione, e l'impegno. */
export type DeliverRequest = { memberNumber: string; commitmentId: string }

export function deliverPayload({ memberNumber, commitmentId }: DeliverRequest): string {
  return JSON.stringify({ memberNumber, commitmentId })
}

/** Numero socio e impegno, se il contenuto ha solo quelli e con la forma giusta; null per tutto il resto. */
export function parseDeliverPayload(payload: string): DeliverRequest | null {
  const value = payloadObject(payload)
  if (!value || !hasOnly(value, ['memberNumber', 'commitmentId'])) return null
  const { memberNumber, commitmentId } = value
  return isMemberNumber(memberNumber) && isCommitmentId(commitmentId) ? { memberNumber, commitmentId } : null
}

/**
 * «Confermo la consegna»: la mail di chi verifica, presa dal JWT verificato, e l'impegno. Niente numero socio: chi
 * verifica è una persona delle Persone della Riservata, e la porta la ritrova dalla mail.
 */
export type ConfirmRequest = { email: string; commitmentId: string }

export function confirmPayload({ email, commitmentId }: ConfirmRequest): string {
  return JSON.stringify({ email: normalizeEmail(email), commitmentId })
}

/** Mail, già normalizzata, e impegno, se il contenuto ha solo quelli e con la forma giusta; null per tutto il resto. */
export function parseConfirmPayload(payload: string): ConfirmRequest | null {
  const value = payloadObject(payload)
  if (!value || !hasOnly(value, ['email', 'commitmentId'])) return null
  const { email, commitmentId } = value
  if (typeof email !== 'string' || !isEmailShape(email) || normalizeEmail(email) !== email) return null
  return isCommitmentId(commitmentId) ? { email, commitmentId } : null
}

/**
 * Come è andata una richiesta di «Mi candido» o «Voglio partecipare»:
 * - `done`: fatto;
 * - `already`: c'era già una richiesta dello stesso socio, la candidatura allo stesso impegno o la richiesta allo
 *   stesso GdL negli ultimi 30 giorni; `on` dice il giorno di quella di prima;
 * - `refused`: il controllo nel Foglio non passa;
 * - `noReferent`: il GdL non ha un referente con una mail;
 * - `noEmail`: il socio non ha una mail in «Soci»;
 * - `full`: la scorta di mail di Google del giorno non basta.
 * Un rifiuto di firma o di forma resta il `{"ok":false}` di T9, senza esito.
 */
export const DOOR_OUTCOMES = ['done', 'already', 'refused', 'noReferent', 'noEmail', 'full'] as const
export type DoorOutcome = (typeof DOOR_OUTCOMES)[number]
export type DoorAnswer = { outcome: DoorOutcome; on?: CalendarDate }

/** «ok» è vero quando la richiesta c'è: fatta adesso, o già prima. */
const isOkOutcome = (outcome: DoorOutcome) => outcome === 'done' || outcome === 'already'

/** La risposta della porta: `{"ok":true,"outcome":"done"}`, e `on` solo per `already`. */
export function doorAnswerJson({ outcome, on }: DoorAnswer): string {
  const ok = isOkOutcome(outcome)
  return JSON.stringify(outcome === 'already' && on !== undefined ? { ok, outcome, on } : { ok, outcome })
}

/** La risposta della porta, già passata da JSON; null se non è una risposta con un esito, con le sue regole. */
export function parseDoorAnswer(value: unknown): DoorAnswer | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const fields = value as Record<string, unknown>
  const { ok, outcome, on } = fields
  if (typeof outcome !== 'string' || !(DOOR_OUTCOMES as readonly string[]).includes(outcome)) return null
  const known = outcome as DoorOutcome
  if (!hasOnly(fields, known === 'already' ? ['ok', 'outcome', 'on'] : ['ok', 'outcome'])) return null
  if (ok !== isOkOutcome(known)) return null
  if (known !== 'already') return { outcome: known }
  return isCalendarDate(on) ? { outcome: known, on } : null
}

/** Il vettore di prova, uguale nei due runtime: il segreto è inventato, e serve solo a questo. */
export const ACTIONS_VECTOR = {
  secret: 'segreto-inventato-per-il-vettore-di-prova',
  request: {
    action: 'link',
    at: 1795338000000,
    nonce: '000102030405060708090a0b0c0d0e0f',
    payload: '{"email":"socia@example.org"}',
  },
  input: 'bussola-porta-v1\nlink\n1795338000000\n000102030405060708090a0b0c0d0e0f\n{"email":"socia@example.org"}',
  signature: 'f3330edaf2551790486da9db93af6ff0c61b6879a4a99a320999c7a76853cd92',
} as const
