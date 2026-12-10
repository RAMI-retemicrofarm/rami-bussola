// La porta di servizio finta, per le prove nel browser di «Mandami un nuovo link» (T9): un piccolo server di Node che
// fa ciò che fa la porta vera prima di cercare la mail. Rilegge la richiesta con `condiviso`, rifà l'HMAC con
// node:crypto e ricorda cosa ha ricevuto. Se la mail comincia con `nota` aspetta 1500 ms prima di rispondere, come una
// porta che cerca nei Fogli: così si vede che la vetrina risponde senza aspettarla. La avvia Playwright
// (playwright.config.ts); le prove leggono `GET /richieste`, e `GET /svuota` dimentica tutto.
// Da T10 legge anche «Mi candido» (`apply`) e «Voglio partecipare» (`join`), e risponde gli esiti della porta vera coi
// dati del seme (DEMO_BOARD): `done` la prima volta, `already` col giorno di oggi alla seconda dello stesso socio per
// lo stesso impegno o GdL, `refused` per un impegno che non è aperto o un GdL che non c'è, `noReferent` per il GdL
// senza referente con la mail. Le prove sui due telefoni girano insieme, ognuna con un suo socio: `GET
// /dimentica?socio=<numero>` dimentica le richieste di quel socio, e solo quelle.
// Dalla seconda parte di T10 anche «A che punto sono» (`progress`), «Ho consegnato» (`deliver`) e «Confermo la
// consegna» (`confirm`), con la firma ricontrollata: i primi due solo dall'incaricato del seme (DEMO_BOARD.assignees),
// `already` alla seconda volta (per «A che punto sono», con lo stesso testo); il terzo solo per il consegnato e dalla
// mail di chi verifica, DEMO_EMAILS.board. Le conferme non si dimenticano: le mandano insieme i due telefoni, con la
// stessa mail. Con `&azioni=progress,deliver`, `/dimentica` dimentica solo quelle azioni del socio.
import {
  checkSigned,
  doorAnswerJson,
  normalizeEmail,
  parseApplyPayload,
  parseConfirmPayload,
  parseDeliverPayload,
  parseJoinPayload,
  parseLinkPayload,
  parseProgressPayload,
  parseSignedRequest,
  romeDate,
  signingInput,
  type DoorAction,
  type DoorAnswer,
} from '@bussola/condiviso'
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { DEMO_BOARD } from '../../motore/scripts/demo-kv.ts'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'

export const FAKE_DOOR_PORT = 8799
export const FAKE_DOOR_URL = `http://127.0.0.1:${FAKE_DOOR_PORT}`
/** Il segreto inventato della porta finta, che la vetrina locale riceve come PORTA_SECRET. Vale solo qui. */
export const FAKE_DOOR_SECRET = 'segreto-inventato-della-porta-per-le-prove-in-locale'
/** Quanto aspetta la porta finta per le mail che cominciano con `nota`. */
export const SLOW_DOOR_MS = 1500

/**
 * Ciò che la porta finta ha ricevuto: l'azione, la mail di un link nuovo o il socio e l'impegno o il GdL, se il
 * contenuto era quello giusto, l'esito della firma e quello che ha risposto.
 */
export type DoorRecord = {
  action: DoorAction | null
  /** La mail di un link nuovo o di «Confermo la consegna». */
  email: string | null
  memberNumber: string | null
  target: string | null
  /** Il testo di «A che punto sono». */
  text: string | null
  check: 'ok' | 'expired' | 'signature' | 'shape'
  outcome: DoorAnswer['outcome'] | null
  at: number
}

/** Le richieste ricevute finora, lette da una prova. */
export async function doorRecords(): Promise<DoorRecord[]> {
  return (await fetch(`${FAKE_DOOR_URL}/richieste`)).json() as Promise<DoorRecord[]>
}

/**
 * Le richieste di «Mi candido» e «Voglio partecipare» di un socio, lette da una prova. Solo quelle: le prove
 * dell'incaricato, che girano insieme con lo stesso socio, leggono le loro con `doorWorkOf`.
 */
export async function doorActionsOf(memberNumber: string): Promise<DoorRecord[]> {
  return (await doorRecords()).filter(
    (record) => record.memberNumber === memberNumber && (record.action === 'apply' || record.action === 'join'),
  )
}

/** Le richieste di «A che punto sono» e «Ho consegnato» di un socio, lette da una prova. */
export async function doorWorkOf(memberNumber: string): Promise<DoorRecord[]> {
  return (await doorRecords()).filter(
    (record) => record.memberNumber === memberNumber && (record.action === 'progress' || record.action === 'deliver'),
  )
}

/** Le richieste di «Confermo la consegna» di una mail, lette da una prova. */
export async function doorConfirmsOf(email: string): Promise<DoorRecord[]> {
  return (await doorRecords()).filter((record) => record.action === 'confirm' && record.email === normalizeEmail(email))
}

/** Prima di una prova che si candida o chiede di entrare: la porta finta dimentica ciò che quel socio ha chiesto. */
export async function forgetMember(memberNumber: string): Promise<void> {
  await fetch(`${FAKE_DOOR_URL}/dimentica?socio=${encodeURIComponent(memberNumber)}`)
}

/** Prima di una prova dell'incaricato: la porta finta dimentica i suoi «A che punto sono» e «Ho consegnato». */
export async function forgetWork(memberNumber: string): Promise<void> {
  await fetch(`${FAKE_DOOR_URL}/dimentica?socio=${encodeURIComponent(memberNumber)}&azioni=progress,deliver`)
}

function check(body: string, now: number): DoorRecord {
  const blank = { action: null, email: null, memberNumber: null, target: null, text: null, outcome: null, at: now }
  const request = parseSignedRequest(body)
  if (!request) return { ...blank, check: 'shape' }
  const expected = createHmac('sha256', FAKE_DOOR_SECRET).update(signingInput(request), 'utf8').digest('hex')
  const signed = { ...blank, action: request.action, check: checkSigned(request, expected, now) }
  const { payload } = request
  switch (request.action) {
    case 'link':
      return { ...signed, email: parseLinkPayload(payload)?.email ?? null }
    case 'confirm': {
      const confirm = parseConfirmPayload(payload)
      return { ...signed, email: confirm?.email ?? null, target: confirm?.commitmentId ?? null }
    }
    case 'join': {
      const join = parseJoinPayload(payload)
      return { ...signed, memberNumber: join?.memberNumber ?? null, target: join?.groupId ?? null }
    }
    case 'progress': {
      const progress = parseProgressPayload(payload)
      const fields = { memberNumber: progress?.memberNumber ?? null, target: progress?.commitmentId ?? null }
      return { ...signed, ...fields, text: progress?.text ?? null }
    }
    case 'apply':
    case 'deliver': {
      const parsed = request.action === 'apply' ? parseApplyPayload(payload) : parseDeliverPayload(payload)
      return { ...signed, memberNumber: parsed?.memberNumber ?? null, target: parsed?.commitmentId ?? null }
    }
  }
}

/** Il controllo nel Foglio, come lo farebbe la porta vera coi dati del seme: false se rifiuta. */
function allowed(record: DoorRecord & { target: string }): boolean {
  const { action, target } = record
  if (action === 'apply') return (DEMO_BOARD.open as readonly string[]).includes(target)
  if (action === 'join') return (DEMO_BOARD.groups as readonly string[]).includes(target)
  if (action === 'progress' || action === 'deliver') return DEMO_BOARD.assignees[target] === record.memberNumber
  if (action === 'confirm') return target === DEMO_BOARD.delivered && record.email === normalizeEmail(DEMO_EMAILS.board)
  return false
}

/** L'esito, come lo darebbe la porta vera coi dati del seme; null se la richiesta non vale (firma o forma). */
function outcomeOf(record: DoorRecord, before: readonly DoorRecord[]): DoorAnswer | null {
  const who = record.action === 'confirm' ? record.email : record.memberNumber
  if (record.check !== 'ok' || !who || !record.target) return null
  const target = record.target
  if (!allowed({ ...record, target })) return { outcome: 'refused' }
  if (record.action === 'join' && target === DEMO_BOARD.groupWithoutMail) return { outcome: 'noReferent' }
  const again = before.some(
    (other) =>
      other.action === record.action &&
      other.memberNumber === record.memberNumber &&
      other.email === record.email &&
      other.target === target &&
      other.text === record.text &&
      other.outcome === 'done',
  )
  return again ? { outcome: 'already', on: romeDate(new Date(record.at)) } : { outcome: 'done' }
}

if (import.meta.main) {
  const records: DoorRecord[] = []
  createServer((req, res) => {
    const answer = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    if (req.method === 'GET' && req.url === '/richieste') return answer(200, records)
    if (req.method === 'GET' && req.url === '/svuota') {
      records.length = 0
      return answer(200, records)
    }
    const forget = req.method === 'GET' && req.url?.startsWith('/dimentica?')
    if (forget) {
      // `azioni`, se c'è, dice quali dimenticare: le altre di quel socio restano.
      const query = new URLSearchParams(req.url?.split('?')[1])
      const member = query.get('socio')
      const actions = query.get('azioni')?.split(',')
      const forgotten = (record: DoorRecord) =>
        record.memberNumber === member && (!actions || actions.includes(record.action ?? ''))
      const kept = records.filter((record) => !forgotten(record))
      records.splice(0, records.length, ...kept)
      return answer(200, records)
    }
    if (req.method !== 'POST') return answer(404, { ok: false })
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (body += chunk))
    req.on('end', () => {
      const record = check(body, Date.now())
      if (record.action && record.action !== 'link') {
        const result = outcomeOf(record, records)
        records.push({ ...record, outcome: result?.outcome ?? null })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(result ? doorAnswerJson(result) : JSON.stringify({ ok: false }))
      }
      records.push(record)
      const ok = record.check === 'ok' && record.email !== null
      const delay = record.email?.startsWith('nota') ? SLOW_DOOR_MS : 0
      setTimeout(() => answer(200, { ok }), delay)
    })
  }).listen(FAKE_DOOR_PORT, '127.0.0.1')
}
