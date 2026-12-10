import {
  ACTIONS_VECTOR,
  applyPayload,
  bytesToHex,
  confirmPayload,
  deliverPayload,
  doorAnswerJson,
  ENTRY_KEY,
  joinPayload,
  linkPayload,
  LINKS_KEY,
  NONCE_SECONDS,
  parseLinksSnapshot,
  progressPayload,
  romeDate,
  SECRET_MIN_LENGTH,
  signedRequestBody,
  signingInput,
  type DoorAction,
  type SignedRequest,
} from '@bussola/condiviso'
import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { SHEETS, type Workbook } from './content.ts'
import { DEMO_SOCI_NOW, demoSociSheets } from './demo-soci.ts'
import {
  checkDoor,
  DOOR_CONTROL_TEXT,
  DOOR_MEMBER_ACTIONS,
  DOOR_MEMBER_MINUTES,
  DOOR_PER_MINUTE,
  handleDoor,
  JOIN_REPEAT_DAYS,
  requestLink,
  secretControl,
  type DoorCheckDeps,
  type DoorDeps,
} from './door.ts'
import { LINK_MAIL_MIN_QUOTA } from './mail-count.ts'
import { DOOR_SENDER, OFFICE_ADDRESS, SOCI_SHEETS } from './members.ts'
import { memoryKv, memoryWorkbook } from './memory.ts'
import type { Mail } from './receipt.ts'

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const hmacHex = (secret: string, text: string) => createHmac('sha256', secret).update(text, 'utf8').digest('hex')
const SECRET = 'segreto-inventato-della-prova-della-porta'
const LUCIA = 'lucia.abate@example.org'
const MINUTE = 60_000
/** Le risposte di T9: dopo la firma sempre uguali, per «link». */
const OK = JSON.stringify({ ok: true })
const NO = JSON.stringify({ ok: false })

describe('la firma rifatta dalla porta', () => {
  it('l’HMAC del vettore di prova, rifatto in Node, è la firma attesa', () => {
    expect(signingInput(ACTIONS_VECTOR.request)).toBe(ACTIONS_VECTOR.input)
    expect(hmacHex(ACTIONS_VECTOR.secret, ACTIONS_VECTOR.input)).toBe(ACTIONS_VECTOR.signature)
  })

  it('anche passando da byte col segno, come quelli che dà Utilities in Apps Script', () => {
    const bytes = createHmac('sha256', ACTIONS_VECTOR.secret).update(ACTIONS_VECTOR.input, 'utf8').digest()
    const signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length)
    expect([...signed].some((byte) => byte < 0)).toBe(true)
    expect(bytesToHex(signed)).toBe(ACTIONS_VECTOR.signature)
  })
})

const row = (columns: readonly string[], values: Record<string, unknown>) => columns.map((name) => values[name] ?? '')
const sheet = (spec: { name: string; columns: readonly string[] }, rows: Record<string, unknown>[] = []) => ({
  [spec.name]: [[...spec.columns], ...rows.map((values) => row(spec.columns, values))],
})
const PROPOSER = 'ugo.proponente@example.org'
const MARTA = 'marta.referente@example.org'
const IVO = 'ivo.referente@example.org'
const VERA = 'vera.verifica@example.org'
const RATIFIED = { 'ratifica del Direttivo il': '2026-10-01' }
/** Un impegno preso da Lucia (1), con chi verifica l'8 e il ruolo di chi lo prende. */
const HELD = {
  ...RATIFIED,
  'incaricato (numero socio)': 1,
  'chi verifica (numero socio)': 8,
  'ruolo di chi lo prende': 'il tesoriere',
}

/**
 * Il Foglio contenuti delle prove di T10, coi soci inventati di demo-soci.ts: 1 Lucia è in regola, 4 Donati non lo è
 * più, 5 Esposito è receduta, 15 Orlando è in regola senza mail. Il socio 3 ha proposto IMP-0001 e sta fra le Persone
 * della Riservata; il 99 ha proposto IMP-0006, ma non ci sta. GDL-orti ha due referenti con la mail, GDL-semi nessuno.
 * Da T10, seconda parte: Lucia (1) ha preso IMP-0007 (preso), IMP-0008 (in corso), IMP-0009 (consegnato) e IMP-0010
 * (preso, con chi verifica, il 2, che non sta fra le Persone); Ivo Orlando (15), senza mail, ha consegnato IMP-0011.
 * Chi verifica è l'8, Vera, fra le Persone della Riservata.
 */
function contentSheets(): Record<string, unknown[][]> {
  const commitment = (id: string, stato: string, values: Record<string, unknown> = {}) => ({
    id,
    anno: 2026,
    titolo: `Impegno ${id}`,
    stato,
    ...values,
  })
  return {
    ...sheet(SHEETS.groups, [
      { id: 'GDL-orti', nome: 'Orti e Suoli', 'codice del gruppo': 'a'.repeat(32) },
      { id: 'GDL-semi', nome: 'Semi e Biodiversità', 'codice del gruppo': 'b'.repeat(32) },
    ]),
    ...sheet(SHEETS.people, [
      { mail: PROPOSER, 'numero socio': 3, ruoli: '' },
      { mail: VERA, 'numero socio': 8, ruoli: '' },
    ]),
    ...sheet(SHEETS.commitments, [
      commitment('IMP-0001', 'aperto', { ...RATIFIED, 'proposto da (numero socio)': 3 }),
      commitment('IMP-0002', 'aperto', RATIFIED),
      commitment('IMP-0003', 'preso', { ...RATIFIED, 'incaricato (numero socio)': 7 }),
      commitment('IMP-0004', 'chiuso', { ...RATIFIED, esito: 'completato' }),
      commitment('IMP-0005', 'aperto'),
      commitment('IMP-0006', 'aperto', { ...RATIFIED, 'proposto da (numero socio)': 99 }),
      commitment('IMP-0007', 'preso', { ...HELD, consegne: 'Il rendiconto del 2026' }),
      commitment('IMP-0008', 'in corso', HELD),
      commitment('IMP-0009', 'consegnato', HELD),
      commitment('IMP-0010', 'preso', { ...HELD, 'chi verifica (numero socio)': 2 }),
      commitment('IMP-0011', 'consegnato', { ...HELD, 'incaricato (numero socio)': 15 }),
    ]),
    ...sheet(SHEETS.referents, [
      { GdL: 'GDL-orti', 'nome da mostrare': 'Marta', 'consenso dal': '2026-01-01', 'mail per la Riservata': MARTA },
      { GdL: 'Orti e Suoli', 'nome da mostrare': 'Ivo', 'consenso dal': '2026-01-01', 'mail per la Riservata': IVO },
      { GdL: 'GDL-orti', 'nome da mostrare': 'Senza mail', 'consenso dal': '2026-01-01' },
      { GdL: 'GDL-orti', 'nome da mostrare': 'Mail rotta', 'mail per la Riservata': 'marta, ivo' },
      { GdL: 'GDL-semi', 'nome da mostrare': 'Gaia', 'consenso dal': '2026-01-01' },
    ]),
    ...sheet(SHEETS.applications),
    ...sheet(SHEETS.joinRequests),
    ...sheet(SHEETS.progressNotes),
    ...sheet(SHEETS.deliveries),
  }
}

/** Il Foglio contenuti con delle righe già scritte in una scheda. */
function contentWith(spec: { name: string; columns: readonly string[] }, rows: Record<string, unknown>[]) {
  return { ...contentSheets(), ...sheet(spec, rows) }
}

type Options = {
  sheets?: Record<string, unknown[][]>
  secret?: string | null
  mailFails?: boolean
  /** Google rifiuta le mail per questo indirizzo, in «to»: le altre partono. */
  mailFailsTo?: string
  quota?: number | null
  /** Il Foglio soci non si apre: Google non risponde, o l'account non lo può aprire. */
  sociFails?: boolean
  /** Il lucchetto non si prende: un'altra richiesta lo tiene. */
  lockBusy?: boolean
  /** La memoria dei nonce lascia passare tutto: due copie della stessa richiesta arrivate nello stesso istante. */
  nonceRace?: boolean
  /** Il Foglio soci non si apre per scrivere il conto dei rifiuti. */
  refusalsFail?: boolean
  /** La cache dello script non risponde. */
  cacheFails?: boolean
  /** Il Foglio contenuti, per «Mi candido» e «Voglio partecipare» (T10). */
  content?: Record<string, unknown[][]>
  /** Il Foglio contenuti non si apre. */
  contentFails?: boolean
  /** Il Foglio contenuti non salva: SpreadsheetApp.flush lancia. */
  saveFails?: boolean
}

/**
 * La porta coi servizi finti. Il Foglio soci, KV, le mail, i nonce e il registro restano fra una richiesta e l'altra,
 * come nella porta vera; l'ora la dà ogni richiesta.
 */
function door({
  sheets = demoSociSheets(),
  secret = SECRET,
  mailFails = false,
  mailFailsTo,
  quota = 1500,
  sociFails = false,
  lockBusy = false,
  nonceRace = false,
  refusalsFail = false,
  cacheFails = false,
  content = contentSheets(),
  contentFails = false,
  saveFails = false,
}: Options = {}) {
  const workbook = memoryWorkbook(sheets)
  const contentBook = memoryWorkbook(content)
  let contentOpens = 0
  let contentSaves = 0
  const kv = memoryKv()
  const mails: Mail[] = []
  const log: string[] = []
  const nonces = new Map<string, number>()
  const counters = new Map<string, number>()
  let opens = 0
  let draws = 0
  let locks = 0
  let kvOpens = 0
  let countOpens = 0
  let nowLocks = 0
  const cache = () => {
    if (cacheFails) throw new Error('Service invoked too many times for one day: cache')
  }
  const deps = (now: Date): DoorDeps => ({
    secret,
    now,
    hmacHex,
    rememberNonce(nonce) {
      if (nonceRace) return true
      const seen = nonces.get(nonce)
      if (seen !== undefined && now.getTime() - seen < NONCE_SECONDS * 1000) return false
      nonces.set(nonce, now.getTime())
      return true
    },
    counter: {
      get: (key) => (cache(), counters.get(key) ?? 0),
      set: (key, value) => (cache(), void counters.set(key, value)),
    },
    log: (line) => void log.push(line),
    openSoci(): Workbook {
      opens++
      if (sociFails) throw new Error('Documento id-del-foglio non trovato per lucia.abate@example.org')
      return workbook
    },
    toCalendarDate: romeDate,
    withLock: (run) => {
      locks++
      return lockBusy ? { locked: false } : { locked: true, value: run() }
    },
    withLockNow: (run) => {
      nowLocks++
      return lockBusy ? { locked: false } : { locked: true, value: run() }
    },
    openRefusals(): Workbook {
      countOpens++
      if (refusalsFail) throw new Error('Documento id-del-foglio non trovato per lucia.abate@example.org')
      return workbook
    },
    saveRefusals: () => undefined,
    openContent(): Workbook {
      contentOpens++
      if (contentFails) throw new Error('Documento id-del-foglio-contenuti non trovato per lucia.abate@example.org')
      return contentBook
    },
    saveContent() {
      contentSaves++
      if (saveFails) throw new Error('Servizio Fogli non disponibile per id-del-foglio-contenuti')
    },
    sendMail(mail) {
      if (mailFails || (mailFailsTo && mail.to.includes(mailFailsTo))) throw new Error(`Invalid email: ${mail.to}`)
      mails.push(mail)
    },
    sha256Hex,
    randomKey: () => (++draws).toString(16).padStart(32, '0'),
    remainingMailQuota: quota === null ? null : () => quota,
    openKv() {
      kvOpens++
      return kv
    },
  })
  let count = 0
  const nextNonce = () => (++count).toString(16).padStart(32, '0')
  /** Una richiesta firmata come la firma la vetrina; `change` la guasta dopo la firma. */
  const signed = (
    email: string,
    { now = DEMO_SOCI_NOW, at = now, nonce = nextNonce() }: { now?: Date; at?: Date; nonce?: string } = {},
  ): SignedRequest => {
    const request = { action: 'link' as const, at: at.getTime(), nonce, payload: linkPayload(email) }
    return { ...request, signature: hmacHex(SECRET, signingInput(request)) }
  }
  /** Le azioni dei soci di T10, firmate come le firma la vetrina. */
  const act = (action: Exclude<DoorAction, 'link'>, payload: string, now = DEMO_SOCI_NOW) => {
    const request = { action, at: now.getTime(), nonce: nextNonce(), payload }
    return post(signedRequestBody({ ...request, signature: hmacHex(SECRET, signingInput(request)) }), now)
  }
  const apply = (memberNumber: string, commitmentId: string, now = DEMO_SOCI_NOW) =>
    act('apply', applyPayload({ memberNumber, commitmentId }), now)
  const join = (memberNumber: string, groupId: string, now = DEMO_SOCI_NOW) =>
    act('join', joinPayload({ memberNumber, groupId }), now)
  const progress = (memberNumber: string, commitmentId: string, text: string, now = DEMO_SOCI_NOW) =>
    act('progress', progressPayload({ memberNumber, commitmentId, text }), now)
  const deliver = (memberNumber: string, commitmentId: string, now = DEMO_SOCI_NOW) =>
    act('deliver', deliverPayload({ memberNumber, commitmentId }), now)
  const confirm = (email: string, commitmentId: string, now = DEMO_SOCI_NOW) =>
    act('confirm', confirmPayload({ email, commitmentId }), now)
  /** Una cella di «Impegni», per id e colonna. */
  const commitmentCell = (id: string, column: string) => {
    const [header = [], ...rest] = contentBook.sheets[SHEETS.commitments.name] ?? []
    return rest.find((cells) => cells[0] === id)?.[header.indexOf(column)]
  }
  /** Le righe di una scheda del Foglio contenuti, senza quelle svuotate. */
  const contentRows = (spec: { name: string }) =>
    (contentBook.sheets[spec.name] ?? []).slice(1).filter((cells) => cells.some((cell) => cell !== ''))
  const post = (body: string, now = DEMO_SOCI_NOW) => handleDoor(body, deps(now))
  const ask = (email: string, now = DEMO_SOCI_NOW) => post(signedRequestBody(signed(email, { now })), now)
  const rows = (spec: { name: string }) => (workbook.sheets[spec.name] ?? []).slice(1)
  /** Il conto di un giorno nella scheda «Rifiuti della porta», coi motivi per nome. */
  const refusals = (day = romeDate(DEMO_SOCI_NOW)) => {
    const columns = SOCI_SHEETS.doorRefusals.columns
    const found = rows(SOCI_SHEETS.doorRefusals).find((cells) => cells[0] === day)
    return found ? Object.fromEntries(columns.map((column, i) => [column, found[i]])) : null
  }
  return {
    workbook,
    kv,
    mails,
    log,
    signed,
    post,
    ask,
    rows,
    deps,
    opens: () => opens,
    locks: () => locks,
    kvOpens: () => kvOpens,
    countOpens: () => countOpens,
    nowLocks: () => nowLocks,
    refusals,
    nonces,
    counters,
    act,
    apply,
    join,
    progress,
    deliver,
    confirm,
    commitmentCell,
    contentBook,
    contentRows,
    contentOpens: () => contentOpens,
    contentSaves: () => contentSaves,
  }
}

const draw = (n: number) => n.toString(16).padStart(32, '0')
/** La chiave del link numero `n` della prova: lo SHA-256 delle sue due estrazioni, tagliato a 32 cifre. */
const keyOf = (n: number) => sha256Hex(draw(2 * n - 1) + draw(2 * n)).slice(0, 32)
const linksIn = (kv: ReturnType<typeof memoryKv>) =>
  parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links ?? []

/** Il Foglio soci con la mail di un socio cambiata. */
function withEmail(sheets: Record<string, unknown[][]>, number: number, email: string, name?: string) {
  const rows = sheets[SOCI_SHEETS.members.name] ?? []
  const columns = SOCI_SHEETS.members.columns
  const row = rows.find((cells) => cells[columns.indexOf('numero')] === number)
  if (!row) throw new Error(`nessun socio ${number}`)
  row[columns.indexOf('mail')] = email
  if (name) row[columns.indexOf('nome')] = name
  return sheets
}

describe('la porta rifiuta', () => {
  /** Ogni rifiuto: `{ok:false}`, il Foglio mai aperto, una riga col motivo. */
  const refused = (o: ReturnType<typeof door>, answer: unknown, why: string) => {
    expect(answer).toBe(NO)
    expect(o.opens()).toBe(0)
    expect(o.mails).toEqual([])
    expect(o.log.at(-1)).toContain(why)
  }

  it('una firma sbagliata, e il suo nonce non si ricorda', () => {
    const o = door()
    const request = o.signed(LUCIA)
    refused(o, o.post(signedRequestBody({ ...request, signature: 'f'.repeat(64) })), 'firma')
    expect(o.nonces.has(request.nonce)).toBe(false)
    // La stessa richiesta con la firma giusta passa: il nonce era ancora libero.
    expect(o.post(signedRequestBody(request))).toBe(OK)
    expect(o.mails).toHaveLength(1)
  })

  it('una richiesta firmata da più di 5 minuti, o «dal futuro» oltre 5 minuti', () => {
    const o = door()
    const late = o.signed(LUCIA, { at: new Date(DEMO_SOCI_NOW.getTime() - 5 * MINUTE - 1000) })
    refused(o, o.post(signedRequestBody(late)), 'scaduta')
    const early = o.signed(LUCIA, { at: new Date(DEMO_SOCI_NOW.getTime() + 5 * MINUTE + 1000) })
    refused(o, o.post(signedRequestBody(early)), 'scaduta')
  })

  it('un nonce già visto, anche con la firma giusta', () => {
    const o = door()
    const request = o.signed(LUCIA)
    expect(o.post(signedRequestBody(request))).toBe(OK)
    const opens = o.opens()
    expect(o.post(signedRequestBody(request))).toBe(NO)
    expect(o.opens()).toBe(opens)
    expect(o.mails).toHaveLength(1)
    expect(o.log.at(-1)).toContain('ripetuta')
  })

  it('la stessa firma su un contenuto cambiato, o con un’azione che non c’è', () => {
    const o = door()
    const request = o.signed(LUCIA)
    refused(o, o.post(signedRequestBody({ ...request, payload: linkPayload('altra@example.org') })), 'firma')
    refused(o, o.post(JSON.stringify({ ...request, action: 'gruppo' })), 'forma')
  })

  it('un corpo che non è una richiesta', () => {
    for (const body of ['', 'ciao', '{}', '[]', JSON.stringify({ ...door().signed(LUCIA), extra: 1 })]) {
      const o = door()
      refused(o, o.post(body), 'forma')
    }
  })

  it('senza il segreto, qualunque cosa arrivi', () => {
    const o = door({ secret: null })
    refused(o, o.ask(LUCIA), 'segreto')
  })

  it('un segreto di soli spazi vale come mancante', () => {
    const o = door({ secret: ' \n ' })
    refused(o, o.ask(LUCIA), 'segreto')
  })

  it('un segreto più corto di 32 caratteri, anche con spazi ai bordi: la porta rifiuta tutto', () => {
    expect(SECRET.length).toBeGreaterThanOrEqual(SECRET_MIN_LENGTH)
    for (const secret of ['s'.repeat(SECRET_MIN_LENGTH - 1), `  ${'s'.repeat(SECRET_MIN_LENGTH - 1)}\n`]) {
      const o = door({ secret })
      refused(o, o.ask(LUCIA), 'segreto troppo corto: PORTA_SECRET deve avere almeno 32 caratteri')
    }
  })

  it('un contenuto firmato bene ma senza una mail', () => {
    const o = door()
    for (const payload of ['{}', '{"email":"non-una-mail"}', '{"email":"Lucia.Abate@example.org"}', 'nulla']) {
      const request = {
        action: 'link' as const,
        at: DEMO_SOCI_NOW.getTime(),
        nonce: draw(900 + payload.length),
        payload,
      }
      refused(
        o,
        o.post(signedRequestBody({ ...request, signature: hmacHex(SECRET, signingInput(request)) })),
        'contenuto',
      )
    }
  })
})

describe('il freno della porta', () => {
  const UNKNOWN = 'nessuno@example.org'

  it('oltre il tetto di richieste firmate in un minuto rifiuta senza aprire il Foglio; al minuto dopo riparte', () => {
    const o = door()
    for (let i = 0; i < DOOR_PER_MINUTE; i++) expect(o.ask(UNKNOWN)).toBe(OK)
    expect(o.opens()).toBe(DOOR_PER_MINUTE)
    const extra = o.signed(LUCIA)
    expect(o.post(signedRequestBody(extra))).toBe(NO)
    expect(o.log.at(-1)).toContain('troppe')
    expect(o.opens()).toBe(DOOR_PER_MINUTE)
    expect(o.mails).toEqual([])
    // Il nonce di una richiesta lasciata cadere non si ricorda: il lucchetto non si prende nemmeno.
    expect(o.nonces.has(extra.nonce)).toBe(false)
    const later = new Date(DEMO_SOCI_NOW.getTime() + MINUTE)
    expect(o.ask(LUCIA, later)).toBe(OK)
    expect(o.mails).toHaveLength(1)
  })

  it(`al più ${DOOR_MEMBER_ACTIONS} azioni dello stesso socio in ${DOOR_MEMBER_MINUTES} minuti: la settima è rifiutata e non consuma il freno di tutti`, () => {
    const o = door()
    // «Mi candido» e «Voglio partecipare» contano insieme; le ripetute («già») contano anche loro.
    for (let i = 0; i < DOOR_MEMBER_ACTIONS / 2; i++) {
      expect(o.apply('1', 'IMP-0002')).not.toBe(NO)
      expect(o.join('1', 'GDL-orti')).not.toBe(NO)
    }
    const opened = o.contentOpens()
    expect(o.apply('1', 'IMP-0001')).toBe(NO)
    expect(o.join('1', 'GDL-orti')).toBe(NO)
    expect(o.log.at(-1)).toBe(
      `porta: richiesta rifiutata (troppe: più di ${DOOR_MEMBER_ACTIONS} azioni dello stesso socio in ${DOOR_MEMBER_MINUTES} minuti)`,
    )
    expect(o.contentOpens()).toBe(opened)
    expect(o.refusals()).toMatchObject({ troppe: 1 })
    // Un altro socio passa, e «link» com'era, anche per la mail del socio fermato.
    expect(o.apply('3', 'IMP-0002')).toBe(DONE)
    expect(o.ask(LUCIA)).toBe(OK)
    // Il freno di tutti ha contato 6 + 1 + 1 richieste, non le due rifiutate al socio 1.
    for (let i = 0; i < DOOR_PER_MINUTE - DOOR_MEMBER_ACTIONS - 2; i++) expect(o.ask('nessuno@example.org')).toBe(OK)
    expect(o.ask('nessuno@example.org')).toBe(NO)
    expect(o.log.at(-1)).toContain(`più di ${DOOR_PER_MINUTE} richieste in un minuto`)
  })

  it(`il freno del socio vale anche a cavallo di due blocchi di ${DOOR_MEMBER_MINUTES} minuti, e poi riparte`, () => {
    const o = door()
    const block = DOOR_MEMBER_MINUTES * MINUTE
    const start = Math.floor(DEMO_SOCI_NOW.getTime() / block) * block
    const at = (minutes: number) => new Date(start + minutes * MINUTE)
    for (let i = 0; i < DOOR_MEMBER_ACTIONS; i++) expect(o.apply('1', 'IMP-0002', at(9))).not.toBe(NO)
    // Due minuti dopo, nel blocco seguente: sono ancora sei in meno di dieci minuti.
    expect(o.apply('1', 'IMP-0002', at(11))).toBe(NO)
    expect(o.apply('1', 'IMP-0002', at(19))).toBe(NO)
    // Nel blocco dopo ancora le sei di prima non contano più.
    expect(o.apply('1', 'IMP-0002', at(20))).toBe(doorAnswerJson({ outcome: 'already', on: romeDate(at(9)) }))
  })

  it('le richieste senza la firma giusta non consumano il freno', () => {
    const o = door()
    for (let i = 0; i < DOOR_PER_MINUTE + 10; i++)
      expect(o.post(signedRequestBody({ ...o.signed(UNKNOWN), signature: 'f'.repeat(64) }))).toBe(NO)
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.mails).toHaveLength(1)
  })
})

describe('il conto dei rifiuti', () => {
  const UNKNOWN = 'nessuno@example.org'
  const at = (minutes: number) => new Date(DEMO_SOCI_NOW.getTime() + minutes * MINUTE)
  const withoutMail = (payload: string, now: Date) => {
    const request = { action: 'link' as const, at: now.getTime(), nonce: draw(700 + now.getMinutes()), payload }
    return signedRequestBody({ ...request, signature: hmacHex(SECRET, signingInput(request)) })
  }

  it('ogni motivo finisce nel conto del suo giorno, e la risposta è sempre la stessa', () => {
    const o = door()
    const repeated = o.signed(UNKNOWN, { now: at(4) })
    const answers = [
      o.post('ciao', at(0)),
      o.post(signedRequestBody(o.signed(LUCIA, { now: at(1), at: at(-6) })), at(1)),
      o.post(signedRequestBody({ ...o.signed(LUCIA, { now: at(2) }), signature: 'f'.repeat(64) }), at(2)),
      o.post(withoutMail('{}', at(3)), at(3)),
    ]
    expect(o.post(signedRequestBody(repeated), at(4))).toBe(OK)
    answers.push(o.post(signedRequestBody(repeated), at(4)))
    for (let i = 0; i < DOOR_PER_MINUTE; i++) o.ask(UNKNOWN, at(5))
    answers.push(o.post(signedRequestBody(o.signed(UNKNOWN, { now: at(5) })), at(5)))
    // Il minuto dopo, l'ultimo rifiuto porta nella scheda anche quelli rimasti nella cache.
    o.post('ciao', at(6))
    for (const answer of answers) expect(answer).toBe('{"ok":false}')
    expect(o.refusals()).toMatchObject({ forma: 2, scaduta: 1, firma: 1, contenuto: 1, ripetuta: 1, troppe: 1 })
    expect(o.refusals()).toMatchObject({ 'segreto mancante': 0, 'segreto troppo corto': 0 })
    for (const [secret, column] of [
      [null, 'segreto mancante'],
      ['corto', 'segreto troppo corto'],
    ] as const) {
      const wrong = door({ secret })
      expect(wrong.ask(LUCIA)).toBe(NO)
      expect(wrong.refusals()?.[column]).toBe(1)
    }
  })

  it('200 richieste senza firma buona in un minuto: nessun lucchetto che aspetta, niente KV né posta, il Foglio aperto una volta', () => {
    const o = door()
    const answers = new Set<string>()
    for (let n = 0; n < 200; n++) {
      const now = new Date(DEMO_SOCI_NOW.getTime() + n * 250)
      const forged = { ...o.signed(LUCIA, { now }), signature: 'f'.repeat(64) }
      answers.add(o.post(signedRequestBody(forged), now))
    }
    expect([...answers]).toEqual(['{"ok":false}'])
    expect(o.locks()).toBe(0)
    expect(o.nowLocks()).toBe(1)
    expect(o.opens()).toBe(0)
    expect(o.countOpens()).toBe(1)
    expect(o.kvOpens()).toBe(0)
    expect(o.mails).toEqual([])
    expect(o.refusals()?.firma).toBe(1)
    // Al minuto dopo, il resto della raffica va nella scheda con una scrittura sola.
    o.post('ciao', at(1))
    expect(o.refusals()).toMatchObject({ firma: 200, forma: 1 })
    expect(o.countOpens()).toBe(2)
  })

  it('se la cache non risponde la porta rifiuta lo stesso, con la stessa risposta', () => {
    const o = door({ cacheFails: true })
    expect(o.post('ciao')).toBe(NO)
    expect(o.log).toEqual([
      'porta: il rifiuto non si è contato: la cache non risponde',
      'porta: richiesta rifiutata (forma)',
    ])
  })

  it('se il conto non si scrive nel Foglio la porta risponde lo stesso, e il registro non ha il messaggio di Google', () => {
    const o = door({ refusalsFail: true })
    expect(o.post('ciao')).toBe(NO)
    expect(o.log).toEqual([
      'porta: il conto dei rifiuti non si è scritto nel Foglio soci: resta nella cache, per il minuto dopo',
      'porta: richiesta rifiutata (forma)',
    ])
  })

  it('una richiesta buona non tocca il conto', () => {
    const o = door()
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.countOpens()).toBe(0)
    expect(o.nowLocks()).toBe(0)
    expect(o.rows(SOCI_SHEETS.doorRefusals)).toEqual([])
  })
})

describe('il segreto, letto come lo legge la vetrina', () => {
  it('con un a capo o degli spazi ai bordi dà la stessa firma: si toglie, come fa la vetrina', () => {
    for (const secret of [`${SECRET}\n`, `  ${SECRET} `, `${SECRET}\r\n`]) {
      const o = door({ secret })
      expect(o.ask(LUCIA)).toBe(OK)
      expect(o.mails).toHaveLength(1)
    }
  })
})

describe('un link chiesto dal sito', () => {
  it('a una mail nota: una mail col link, una riga in «Link personali» e una in «Invii», le impronte su KV', () => {
    const o = door()
    expect(o.ask(LUCIA)).toBe(OK)
    const url = `https://bussola-soci.pages.dev/entra#t=${keyOf(1)}`
    expect(o.mails).toHaveLength(1)
    expect(o.mails[0]).toMatchObject({ to: LUCIA, subject: 'Il tuo link per la Bussola di RAMI' })
    expect(o.mails[0]?.body).toContain(`Ciao Lucia,`)
    expect(o.mails[0]?.body).toContain(`\n${url}\n`)
    expect(o.rows(SOCI_SHEETS.links)).toEqual([[sha256Hex(keyOf(1)), 1, DEMO_SOCI_NOW, '2028-11-05', '']])
    expect(o.rows(SOCI_SHEETS.dispatch)).toEqual([[1, 'link', '', 'mail', DEMO_SOCI_NOW, DOOR_SENDER]])
    expect(o.locks()).toBe(1)
    // Il link della mail apre: la sua impronta è nell'istantanea.
    expect(linksIn(o.kv)).toContainEqual({
      fingerprint: sha256Hex(keyOf(1)),
      memberNumber: '1',
      expiresOn: '2028-11-05',
      linkVersion: 0,
    })
    expect(o.kv.writes).toEqual([LINKS_KEY])
    expect(o.kv.values.has(ENTRY_KEY)).toBe(false)
  })

  it('la mail nel Foglio con maiuscole e spazi si trova lo stesso', () => {
    const o = door({ sheets: withEmail(demoSociSheets(), 1, '  Lucia.ABATE@Example.org ') })
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.mails).toHaveLength(1)
    expect(o.rows(SOCI_SHEETS.links)).toHaveLength(1)
  })

  it('due soci con la stessa mail: una mail sola con due tasti, due righe e due righe', () => {
    const shared = 'famiglia.neri@example.org'
    const o = door({ sheets: withEmail(withEmail(demoSociSheets(), 13, shared), 14, shared) })
    expect(o.ask(shared)).toBe(OK)
    expect(o.mails).toHaveLength(1)
    const html = o.mails[0]?.htmlBody ?? ''
    expect(html).toContain(`<a href="https://bussola-soci.pages.dev/entra#t=${keyOf(1)}"`)
    expect(html).toContain('>Entra come Giulia</a>')
    expect(html).toContain('>Entra come Tommaso</a>')
    expect(o.mails[0]?.body).toContain('a questa mail risultano iscritte più persone')
    expect(o.rows(SOCI_SHEETS.links).map((row) => row[1])).toEqual([13, 14])
    expect(o.rows(SOCI_SHEETS.dispatch)).toEqual([
      [13, 'link', '', 'mail', DEMO_SOCI_NOW, DOOR_SENDER],
      [14, 'link', '', 'mail', DEMO_SOCI_NOW, DOOR_SENDER],
    ])
    expect(
      linksIn(o.kv)
        .map((link) => link.memberNumber)
        .sort(),
    ).toEqual(['13', '14'])
  })

  it('due soci con lo stesso nome sulla stessa mail: nei tasti nome e cognome', () => {
    const shared = 'casa@example.org'
    const o = door({ sheets: withEmail(withEmail(demoSociSheets(), 13, shared), 14, shared, 'Giulia') })
    o.ask(shared)
    expect(o.mails[0]?.htmlBody).toContain('>Entra come Giulia Neri</a>')
    expect(o.mails[0]?.body).toContain('Entra come Giulia Neri:')
  })

  it('più di 6 soci sulla stessa mail: niente, e una riga nel registro', () => {
    const shared = 'comodo@example.org'
    let sheets = demoSociSheets()
    for (const number of [1, 2, 3, 4, 6, 7, 8]) sheets = withEmail(sheets, number, shared)
    const o = door({ sheets })
    expect(o.ask(shared)).toBe(OK)
    expect(o.mails).toEqual([])
    expect(o.rows(SOCI_SHEETS.links)).toEqual([])
    expect(o.log.at(-1)).toContain('più di 6')
  })

  it('una mail sconosciuta: la stessa risposta, e niente mandato né scritto', () => {
    const o = door()
    expect(o.ask('nessuno@example.org')).toBe(OK)
    expect(o.mails).toEqual([])
    expect(o.rows(SOCI_SHEETS.links)).toEqual([])
    expect(o.rows(SOCI_SHEETS.dispatch)).toEqual([])
    expect(o.kv.writes).toEqual([])
  })

  it('un socio receduto: la stessa risposta, e niente; con un recesso futuro il link parte', () => {
    const o = door()
    expect(o.ask('anna.esposito@example.org')).toBe(OK)
    expect(o.mails).toEqual([])
    expect(o.rows(SOCI_SHEETS.links)).toEqual([])
    const sheets = demoSociSheets()
    const rows = sheets[SOCI_SHEETS.members.name] ?? []
    const columns = SOCI_SHEETS.members.columns
    const anna = rows.find((cells) => cells[columns.indexOf('numero')] === 5) ?? []
    anna[columns.indexOf('receduto il')] = '2026-12-31'
    const later = door({ sheets })
    later.ask('anna.esposito@example.org')
    expect(later.mails).toHaveLength(1)
  })

  it('senza la scheda «Invii» non manda niente, e lo dice nel registro', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.dispatch.name]
    const o = door({ sheets })
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.mails).toEqual([])
    expect(o.rows(SOCI_SHEETS.links)).toEqual([])
    expect(o.log.at(-1)).toContain('Invii')
  })
})

describe('i limiti della porta', () => {
  const at = (minutes: number) => new Date(DEMO_SOCI_NOW.getTime() + minutes * MINUTE)

  it('due richieste a pochi secondi, con nonce diversi, mandano una mail sola', () => {
    const o = door()
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.ask(LUCIA, new Date(DEMO_SOCI_NOW.getTime() + 5000))).toBe(OK)
    expect(o.mails).toHaveLength(1)
    expect(o.rows(SOCI_SHEETS.links)).toHaveLength(1)
  })

  it('la quarta richiesta del giorno per la stessa mail non manda nulla; il giorno dopo si riparte', () => {
    const o = door()
    for (const minutes of [0, 3, 6, 9]) expect(o.ask(LUCIA, at(minutes))).toBe(OK)
    expect(o.mails).toHaveLength(3)
    expect(o.rows(SOCI_SHEETS.dispatch)).toHaveLength(3)
    expect(o.ask(LUCIA, at(24 * 60))).toBe(OK)
    expect(o.mails).toHaveLength(4)
  })

  it('le mail mandate dalla segreteria non contano nei limiti della porta', () => {
    const sheets = demoSociSheets()
    const dispatch = sheets[SOCI_SHEETS.dispatch.name] ?? []
    for (const minutes of [-30, -20, -10, -1]) dispatch.push([1, 'link', '', 'mail', at(minutes), 'Mario Segretario'])
    const o = door({ sheets })
    o.ask(LUCIA)
    expect(o.mails).toHaveLength(1)
  })

  it('con 200 mail della porta già partite oggi non ne parte un’altra; con 199 sì', () => {
    const filled = (count: number) => {
      const sheets = demoSociSheets()
      const dispatch = sheets[SOCI_SHEETS.dispatch.name] ?? []
      for (let n = 0; n < count; n++)
        dispatch.push([
          2,
          'link',
          '',
          'mail',
          new Date(DEMO_SOCI_NOW.getTime() - (n + 1) * 1000 - 3 * MINUTE),
          DOOR_SENDER,
        ])
      return sheets
    }
    const full = door({ sheets: filled(200) })
    expect(full.ask(LUCIA)).toBe(OK)
    expect(full.mails).toEqual([])
    expect(full.log.at(-1)).toContain('200')
    const almost = door({ sheets: filled(199) })
    almost.ask(LUCIA)
    expect(almost.mails).toHaveLength(1)
  })

  it('con la scorta di Google sotto 20 non parte: le ultime mail sono per le ricevute', () => {
    const few = door({ quota: 19 })
    expect(few.ask(LUCIA)).toBe(OK)
    expect(few.mails).toEqual([])
    expect(few.rows(SOCI_SHEETS.links)).toEqual([])
    const enough = door({ quota: 20 })
    enough.ask(LUCIA)
    expect(enough.mails).toHaveLength(1)
    // Se Google non lo dice, la mail prova a partire.
    const unknown = door({ quota: null })
    unknown.ask(LUCIA)
    expect(unknown.mails).toHaveLength(1)
  })
})

describe('quando qualcosa non va', () => {
  it('se la mail non parte non si scrive niente, e il registro non ripete l’errore di Google', () => {
    const o = door({ mailFails: true })
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.rows(SOCI_SHEETS.links)).toEqual([])
    expect(o.rows(SOCI_SHEETS.dispatch)).toEqual([])
    expect(o.kv.writes).toEqual([])
    expect(o.log.join('\n')).not.toContain('@')
  })

  it('se KV non risponde il link resta nel Foglio: lo pubblica il giro del motore', () => {
    const o = door()
    o.kv.down = true
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.mails).toHaveLength(1)
    expect(o.rows(SOCI_SHEETS.links)).toHaveLength(1)
    expect(o.log.at(-1)).toContain('KV')
  })

  /** Niente mandato, niente scritto, niente su KV: la risposta è comunque quella di una firma giusta. */
  const nothingDone = (o: ReturnType<typeof door>, answer: unknown, line: string) => {
    expect(answer).toBe(OK)
    expect(o.mails).toEqual([])
    expect(o.rows(SOCI_SHEETS.links)).toEqual([])
    expect(o.rows(SOCI_SHEETS.dispatch)).toEqual([])
    expect(o.kv.writes).toEqual([])
    expect(o.log.at(-1)).toBe(line)
  }

  it('se il Foglio soci non si apre, niente mandato, e il registro non ripete l’errore di Google', () => {
    const o = door({ sociFails: true })
    nothingDone(o, o.ask(LUCIA), 'porta: il Foglio soci non si legge: niente mandato (il perché lo dice «Salute»)')
    expect(o.log.join('\n')).not.toMatch(/@|id-del-foglio/)
  })

  it('se nel Foglio soci manca la scheda «Soci», niente mandato', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.members.name]
    const o = door({ sheets })
    nothingDone(o, o.ask(LUCIA), 'porta: il Foglio soci non si legge: niente mandato (il perché lo dice «Salute»)')
  })

  it('se il lucchetto non si prende, niente mandato, e lo dice nel registro', () => {
    const o = door({ lockBusy: true })
    nothingDone(o, o.ask(LUCIA), 'porta: occupata: il lucchetto non si è preso in 30 secondi, niente mandato')
    expect(o.locks()).toBe(1)
  })

  it('requestLink non apre il Foglio per una mail vuota o non normalizzata', () => {
    const o = door()
    for (const email of ['', 'Socia@Example.org', ' socia@example.org', 'non-una-mail']) {
      requestLink(email, o.deps(DEMO_SOCI_NOW))
      expect(o.log.at(-1)).toBe('porta: mail senza la forma giusta: niente da mandare')
    }
    expect(o.opens()).toBe(0)
    expect(o.mails).toEqual([])
  })

  it('KV si apre solo per pubblicare le impronte: non per un rifiuto, né per una mail che non è di un socio', () => {
    const o = door()
    o.post(signedRequestBody({ ...o.signed(LUCIA), signature: 'f'.repeat(64) }))
    expect(o.kvOpens()).toBe(0)
    o.ask('nessuno@example.org')
    expect(o.kvOpens()).toBe(0)
    o.ask(LUCIA)
    expect(o.kvOpens()).toBe(1)
    expect(o.kv.writes).toEqual([LINKS_KEY])
  })

  it('la stessa richiesta arrivata due volte insieme, passata a tutte e due dalla memoria dei nonce: una mail sola', () => {
    const o = door({ nonceRace: true })
    const body = signedRequestBody(o.signed(LUCIA))
    expect(o.post(body)).toBe(OK)
    expect(o.post(body)).toBe(OK)
    expect(o.mails).toHaveLength(1)
    expect(o.rows(SOCI_SHEETS.dispatch)).toHaveLength(1)
    expect(o.log.at(-1)).toBe('porta: link già mandato a questi soci da meno di 2 minuti: niente di nuovo')
  })

  it('nessuna riga del registro contiene una mail, qualunque cosa succeda', () => {
    const shared = 'famiglia.neri@example.org'
    const o = door({ sheets: withEmail(withEmail(demoSociSheets(), 13, shared), 14, shared) })
    o.ask(LUCIA)
    o.ask(LUCIA, new Date(DEMO_SOCI_NOW.getTime() + 1000))
    o.ask('nessuno@example.org')
    o.ask('anna.esposito@example.org')
    o.ask(shared)
    o.post(signedRequestBody({ ...o.signed(LUCIA), signature: '0'.repeat(64) }))
    o.post('{"email":"lucia.abate@example.org"}')
    expect(o.log.length).toBeGreaterThan(5)
    for (const line of o.log) {
      expect(line).not.toContain('@')
      expect(line).not.toContain(SECRET)
    }
  })
})

const DAY = 86_400_000
const daysLater = (days: number) => new Date(DEMO_SOCI_NOW.getTime() + days * DAY)
const DONE = doorAnswerJson({ outcome: 'done' })
const REFUSED = doorAnswerJson({ outcome: 'refused' })

describe('«Mi candido» (T10)', () => {
  it('fatto: la riga in «Candidature», la mail a chi ha proposto l’impegno e la segreteria in copia', () => {
    const o = door()
    expect(o.apply('1', 'IMP-0001')).toBe(DONE)
    expect(DONE).toBe('{"ok":true,"outcome":"done"}')
    expect(o.contentRows(SHEETS.applications)).toEqual([['IMP-0001', 1, DEMO_SOCI_NOW]])
    expect(o.mails).toHaveLength(1)
    expect(o.mails[0]).toMatchObject({ to: PROPOSER, cc: OFFICE_ADDRESS, replyTo: OFFICE_ADDRESS })
    expect(o.mails[0]?.body).toContain('Lucia Abate (numero socio 1) si candida per l’impegno «Impegno IMP-0001»')
    expect(o.mails[0]?.body).toContain('La sua mail: lucia.abate@example.org')
    // La riga è salvata prima che parta la mail; nel registro niente indirizzi.
    expect(o.contentSaves()).toBeGreaterThan(0)
    expect(o.log.join('\n')).not.toContain('@')
    // Nessuna riga in «Invii»: è il registro delle mail ai soci, e queste non lo sono.
    expect(o.rows(SOCI_SHEETS.dispatch).length).toBe((demoSociSheets()[SOCI_SHEETS.dispatch.name] ?? []).length - 1)
  })

  it('senza chi propone, o se chi propone non è fra le Persone della Riservata, la mail va alla sola segreteria', () => {
    const o = door()
    expect(o.apply('1', 'IMP-0002')).toBe(DONE)
    expect(o.apply('1', 'IMP-0006')).toBe(DONE)
    expect(o.mails.map((mail) => [mail.to, mail.cc])).toEqual([
      [OFFICE_ADDRESS, undefined],
      [OFFICE_ADDRESS, undefined],
    ])
    expect(o.contentRows(SHEETS.applications)).toHaveLength(2)
  })

  it('il socio senza mail in «Soci» si candida lo stesso: la mail lo dice', () => {
    const o = door()
    expect(o.apply('15', 'IMP-0001')).toBe(DONE)
    expect(o.mails[0]?.body).toContain('Ivo Orlando non ha una mail in «Soci»: la segreteria ha gli altri contatti.')
  })

  it('già candidato: niente riga né mail, e il giorno della prima candidatura', () => {
    const o = door()
    expect(o.apply('1', 'IMP-0001')).toBe(DONE)
    const again = o.apply('1', 'IMP-0001', daysLater(3))
    expect(again).toBe(doorAnswerJson({ outcome: 'already', on: '2026-11-05' }))
    expect(again).toBe('{"ok":true,"outcome":"already","on":"2026-11-05"}')
    expect(o.contentRows(SHEETS.applications)).toHaveLength(1)
    expect(o.mails).toHaveLength(1)
    // Un altro socio allo stesso impegno, o lo stesso socio a un altro, sì.
    expect(o.apply('3', 'IMP-0001')).toBe(DONE)
    expect(o.apply('1', 'IMP-0002')).toBe(DONE)
  })

  it('due candidature dello stesso socio nel Foglio: «già», col giorno della prima', () => {
    const o = door({
      content: contentWith(SHEETS.applications, [
        { impegno: 'IMP-0001', 'numero socio': 1, quando: new Date('2026-10-20T10:00:00Z') },
        { impegno: 'IMP-0001', 'numero socio': 1, quando: new Date('2026-10-01T10:00:00Z') },
      ]),
    })
    expect(o.apply('1', 'IMP-0001')).toBe(doorAnswerJson({ outcome: 'already', on: '2026-10-01' }))
    expect(o.mails).toEqual([])
  })

  it.each([
    ['vuoto', ''],
    ['illeggibile', 'ieri'],
  ])('una candidatura col «quando» %s: «già», col giorno di oggi, così la pagina dice che c’è', (_, quando) => {
    const o = door({ content: contentWith(SHEETS.applications, [{ impegno: 'IMP-0001', 'numero socio': 1, quando }]) })
    expect(o.apply('1', 'IMP-0001')).toBe(doorAnswerJson({ outcome: 'already', on: romeDate(DEMO_SOCI_NOW) }))
    expect(o.mails).toEqual([])
    expect(o.contentRows(SHEETS.applications)).toHaveLength(1)
  })

  it('senza chi propone, una persona della Riservata senza numero socio non riceve la mail: va alla sola segreteria', () => {
    const content = {
      ...contentSheets(),
      ...sheet(SHEETS.people, [
        { mail: PROPOSER, 'numero socio': 3, ruoli: '' },
        { mail: 'senza.numero@example.org', 'numero socio': '', ruoli: '' },
      ]),
    }
    const o = door({ content })
    expect(o.apply('1', 'IMP-0002')).toBe(DONE)
    expect(o.mails.map((mail) => [mail.to, mail.cc])).toEqual([[OFFICE_ADDRESS, undefined]])
  })

  it('Google rifiuta la mail a chi propone: la candidatura va alla sola segreteria, che lo legge nella mail', () => {
    const o = door({ mailFailsTo: PROPOSER })
    expect(o.apply('1', 'IMP-0001')).toBe(DONE)
    expect(o.mails).toHaveLength(1)
    expect(o.mails[0]).toMatchObject({ to: OFFICE_ADDRESS })
    expect(o.mails[0]?.cc).toBeUndefined()
    expect(o.mails[0]?.body).toContain('quella a chi ha proposto l’impegno non è partita')
    expect(o.contentRows(SHEETS.applications)).toHaveLength(1)
    expect(o.log).toContain(
      'porta: candidatura scritta; la mail a chi ha proposto l’impegno non è partita: mandata alla sola segreteria',
    )
    expect(o.log.join('\n')).not.toContain('@')
  })

  it.each([
    ['preso', 'IMP-0003'],
    ['chiuso', 'IMP-0004'],
    ['aperto senza ratifica', 'IMP-0005'],
    ['che non c’è', 'IMP-0099'],
  ])('un impegno %s è rifiutato, col motivo «impegno non aperto»: niente riga né mail', (_, id) => {
    const o = door()
    expect(o.apply('1', id)).toBe(REFUSED)
    expect(REFUSED).toBe('{"ok":false,"outcome":"refused"}')
    expect(o.contentRows(SHEETS.applications)).toEqual([])
    expect(o.mails).toEqual([])
    expect(o.refusals()).toMatchObject({ 'impegno non aperto': 1, contenuto: 0 })
    expect(o.log).toContain('porta: richiesta rifiutata (impegno non aperto: non c’è, o non è ratificato e aperto)')
  })

  it.each([
    ['receduto', '5'],
    ['con la quota scaduta oltre la grazia', '4'],
    ['che non c’è in «Soci»', '999'],
  ])('un socio %s è rifiutato, col motivo «socio che non entra»: niente riga né mail', (_, number) => {
    const o = door()
    // Il conto passa nella scheda al più una volta al minuto: la seconda richiesta, due minuti dopo.
    expect(o.apply(number, 'IMP-0001')).toBe(REFUSED)
    expect(o.join(number, 'GDL-orti', new Date(DEMO_SOCI_NOW.getTime() + 2 * MINUTE))).toBe(REFUSED)
    expect(o.contentRows(SHEETS.applications)).toEqual([])
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([])
    expect(o.mails).toEqual([])
    expect(o.refusals()).toMatchObject({ 'socio che non entra': 2 })
  })

  it('la scorta che non basta per chi propone e la segreteria: «full», niente riga né mail', () => {
    const o = door({ quota: LINK_MAIL_MIN_QUOTA + 1 })
    expect(o.apply('1', 'IMP-0001')).toBe(doorAnswerJson({ outcome: 'full' }))
    expect(o.contentRows(SHEETS.applications)).toEqual([])
    expect(o.mails).toEqual([])
    // Per la sola segreteria basta: un destinatario.
    expect(o.apply('1', 'IMP-0002')).toBe(DONE)
  })

  it('se la mail non parte, nemmeno alla sola segreteria, la riga si toglie, la risposta è il rifiuto di sempre, e chi riprova non è «già»', () => {
    const o = door({ mailFails: true })
    expect(o.apply('1', 'IMP-0001')).toBe(NO)
    expect(o.mails).toEqual([])
    expect(o.contentRows(SHEETS.applications)).toEqual([])
    expect(o.log).toContain('porta: la mail della candidatura non è partita: la riga si è tolta, niente scritto')
    expect(o.log.join('\n')).not.toContain('@')
    const retry = door({ content: o.contentBook.sheets })
    expect(retry.apply('1', 'IMP-0001')).toBe(DONE)
    expect(retry.contentRows(SHEETS.applications)).toHaveLength(1)
  })

  it('se il Foglio contenuti non salva, la mail non parte e la riga si toglie', () => {
    const o = door({ saveFails: true })
    expect(o.apply('1', 'IMP-0001')).toBe(NO)
    expect(o.mails).toEqual([])
    expect(o.contentRows(SHEETS.applications)).toEqual([])
    expect(o.log.join('\n')).not.toContain('id-del-foglio')
  })
})

describe('«Voglio partecipare» (T10)', () => {
  it('fatto: la riga in «Richieste GdL» e una mail a tutti i referenti con la mail, per id o per nome', () => {
    const o = door()
    expect(o.join('1', 'GDL-orti')).toBe(DONE)
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([['GDL-orti', 1, DEMO_SOCI_NOW]])
    expect(o.mails).toHaveLength(1)
    expect(o.mails[0]).toMatchObject({ to: `${MARTA}, ${IVO}`, replyTo: OFFICE_ADDRESS })
    expect(o.mails[0]?.cc).toBeUndefined()
    expect(o.mails[0]?.body).toContain('Lucia Abate vuole partecipare al GdL «Orti e Suoli»')
    expect(o.mails[0]?.body).toContain('La sua mail: lucia.abate@example.org')
    expect(o.log.join('\n')).not.toContain('@')
  })

  it(`entro ${JOIN_REPEAT_DAYS} giorni è «già», col giorno di quella di prima; dopo 31 giorni si rifà`, () => {
    expect(JOIN_REPEAT_DAYS).toBe(30)
    const o = door()
    expect(o.join('1', 'GDL-orti')).toBe(DONE)
    expect(o.join('1', 'GDL-orti', daysLater(30))).toBe(doorAnswerJson({ outcome: 'already', on: '2026-11-05' }))
    expect(o.mails).toHaveLength(1)
    expect(o.join('1', 'GDL-orti', daysLater(31))).toBe(DONE)
    expect(o.mails).toHaveLength(2)
    expect(o.contentRows(SHEETS.joinRequests)).toHaveLength(2)
    // La richiesta nuova fa ripartire i 30 giorni.
    expect(o.join('1', 'GDL-orti', daysLater(40))).toBe(doorAnswerJson({ outcome: 'already', on: '2026-12-06' }))
  })

  it.each([
    ['vuoto', ''],
    ['illeggibile', 'ieri'],
  ])('una richiesta col «quando» %s conta come recente: «già», col giorno di oggi', (_, quando) => {
    const o = door({ content: contentWith(SHEETS.joinRequests, [{ GdL: 'GDL-orti', 'numero socio': 1, quando }]) })
    expect(o.join('1', 'GDL-orti')).toBe(doorAnswerJson({ outcome: 'already', on: romeDate(DEMO_SOCI_NOW) }))
    expect(o.mails).toEqual([])
    // Una richiesta per un altro GdL, o di un altro socio, no.
    expect(o.join('3', 'GDL-orti')).toBe(DONE)
  })

  it('due righe dello stesso referente: il suo indirizzo una volta sola', () => {
    const content = contentSheets()
    content[SHEETS.referents.name]?.push(
      row(SHEETS.referents.columns, {
        GdL: 'GDL-orti',
        'nome da mostrare': 'Marta',
        'consenso dal': '2026-01-01',
        'mail per la Riservata': MARTA.toUpperCase(),
      }),
    )
    const o = door({ content })
    expect(o.join('1', 'GDL-orti')).toBe(DONE)
    expect(o.mails[0]?.to).toBe(`${MARTA}, ${IVO}`)
  })

  it('se Google rifiuta la mail ai referenti, la riga si toglie e la pagina manda alla segreteria («noReferent»)', () => {
    const o = door({ mailFailsTo: MARTA })
    expect(o.join('1', 'GDL-orti')).toBe(doorAnswerJson({ outcome: 'noReferent' }))
    expect(o.mails).toEqual([])
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([])
    expect(o.log).toContain(
      'porta: la mail della richiesta di partecipare non è partita: la riga si è tolta, niente scritto',
    )
    expect(o.log.join('\n')).not.toContain('@')
  })

  it('un GdL senza referenti con la mail: «noReferent», niente riga né mail, e non è un rifiuto', () => {
    const o = door()
    expect(o.join('1', 'GDL-semi')).toBe(doorAnswerJson({ outcome: 'noReferent' }))
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([])
    expect(o.mails).toEqual([])
    expect(o.refusals()).toBeNull()
  })

  it('un socio senza mail in «Soci»: «noEmail», niente riga né mail', () => {
    const o = door()
    expect(o.join('15', 'GDL-orti')).toBe(doorAnswerJson({ outcome: 'noEmail' }))
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([])
    expect(o.mails).toEqual([])
  })

  it('un GdL che non c’è: rifiutato, col motivo «gruppo che non c’è»', () => {
    const o = door()
    expect(o.join('1', 'GDL-nessuno')).toBe(REFUSED)
    expect(o.mails).toEqual([])
    expect(o.refusals()).toMatchObject({ "gruppo che non c'è": 1 })
  })

  it('la scorta che non basta per i due referenti: «full»', () => {
    const o = door({ quota: LINK_MAIL_MIN_QUOTA + 1 })
    expect(o.join('1', 'GDL-orti')).toBe(doorAnswerJson({ outcome: 'full' }))
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([])
    expect(o.mails).toEqual([])
  })

  it('se la mail non parte per nessuno la riga si toglie, e la pagina manda alla segreteria', () => {
    const o = door({ mailFails: true })
    expect(o.join('1', 'GDL-orti')).toBe(doorAnswerJson({ outcome: 'noReferent' }))
    expect(o.contentRows(SHEETS.joinRequests)).toEqual([])
  })
})

const NOTE = 'Ho scritto la prima parte del rendiconto'
const TODAY = romeDate(DEMO_SOCI_NOW)

describe('«A che punto sono» (T10, seconda parte)', () => {
  it('fatto: la riga con impegno, socio, ora e testo; «preso» diventa «in corso»; nessuna mail', () => {
    const o = door()
    expect(o.progress('1', 'IMP-0007', NOTE)).toBe(DONE)
    expect(o.contentRows(SHEETS.progressNotes)).toEqual([['IMP-0007', 1, DEMO_SOCI_NOW, NOTE]])
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('in corso')
    expect(o.mails).toEqual([])
    expect(o.contentSaves()).toBeGreaterThan(0)
    // Nel registro niente indirizzi, e mai il testo della nota.
    expect(o.log.join('\n')).not.toContain('@')
    expect(o.log.join('\n')).not.toContain(NOTE)
  })

  it('«in corso» resta «in corso»', () => {
    const o = door()
    expect(o.progress('1', 'IMP-0008', NOTE)).toBe(DONE)
    expect(o.commitmentCell('IMP-0008', 'stato')).toBe('in corso')
    expect(o.contentRows(SHEETS.progressNotes)).toHaveLength(1)
  })

  it('lo stesso testo una seconda volta è «già», col giorno della prima; un testo nuovo è una riga nuova', () => {
    const o = door()
    expect(o.progress('1', 'IMP-0008', NOTE)).toBe(DONE)
    expect(o.progress('1', 'IMP-0008', NOTE, daysLater(2))).toBe(doorAnswerJson({ outcome: 'already', on: TODAY }))
    expect(o.contentRows(SHEETS.progressNotes)).toHaveLength(1)
    expect(o.progress('1', 'IMP-0008', 'Ho finito la seconda parte', daysLater(2))).toBe(DONE)
    expect(o.contentRows(SHEETS.progressNotes)).toHaveLength(2)
  })

  it('una riga uguale col «quando» che non si legge: «già», col giorno di oggi', () => {
    const o = door({
      content: contentWith(SHEETS.progressNotes, [{ impegno: 'IMP-0008', 'numero socio': 1, quando: '', cosa: NOTE }]),
    })
    expect(o.progress('1', 'IMP-0008', NOTE)).toBe(doorAnswerJson({ outcome: 'already', on: TODAY }))
    expect(o.contentRows(SHEETS.progressNotes)).toHaveLength(1)
  })

  it.each([
    ['un socio che non è l’incaricato', '3', 'IMP-0007'],
    ['un impegno consegnato', '1', 'IMP-0009'],
    ['un impegno aperto', '1', 'IMP-0001'],
    ['un impegno chiuso', '1', 'IMP-0004'],
    ['un impegno che non c’è', '1', 'IMP-0099'],
  ])('%s: rifiutato, col motivo «non è l’incaricato»; niente riga, stato com’era', (_, number, id) => {
    const o = door()
    const before = o.commitmentCell(id, 'stato')
    expect(o.progress(number, id, NOTE)).toBe(REFUSED)
    expect(o.contentRows(SHEETS.progressNotes)).toEqual([])
    expect(o.commitmentCell(id, 'stato')).toBe(before)
    expect(o.mails).toEqual([])
    expect(o.refusals()).toMatchObject({ "non è l'incaricato": 1 })
    expect(o.log).toContain('porta: richiesta rifiutata (non è l’incaricato dell’impegno)')
  })

  it('un impegno preso, ma senza la ratifica: rifiutato', () => {
    const content = contentSheets()
    const commitments = content[SHEETS.commitments.name] ?? []
    const at = (commitments[0] ?? []).indexOf('ratifica del Direttivo il')
    const row = commitments.find((cells) => cells[0] === 'IMP-0007') ?? []
    row[at] = ''
    const o = door({ content })
    expect(o.progress('1', 'IMP-0007', NOTE)).toBe(REFUSED)
    expect(o.contentRows(SHEETS.progressNotes)).toEqual([])
  })

  it('un incaricato receduto è rifiutato, col motivo «socio che non entra»', () => {
    const content = contentSheets()
    const commitments = content[SHEETS.commitments.name] ?? []
    const at = (commitments[0] ?? []).indexOf('incaricato (numero socio)')
    const row = commitments.find((cells) => cells[0] === 'IMP-0008') ?? []
    row[at] = 5
    const o = door({ content })
    expect(o.progress('5', 'IMP-0008', NOTE)).toBe(REFUSED)
    expect(o.refusals()).toMatchObject({ 'socio che non entra': 1 })
  })

  it('un testo non pulito non passa dalla forma: rifiuto «contenuto», senza aprire i Fogli', () => {
    const o = door()
    const payload = JSON.stringify({ memberNumber: '1', commitmentId: 'IMP-0007', text: '  due  spazi ' })
    expect(o.act('progress', payload)).toBe(NO)
    expect(o.refusals()).toMatchObject({ contenuto: 1 })
    expect(o.contentOpens()).toBe(0)
  })

  it('senza la scheda «A che punto sono»: il rifiuto di sempre, e il registro dice chi la crea', () => {
    const content = contentSheets()
    delete content[SHEETS.progressNotes.name]
    const o = door({ content })
    expect(o.progress('1', 'IMP-0007', NOTE)).toBe(NO)
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('preso')
    expect(o.log).toContain(
      'porta: nel Foglio contenuti manca la scheda «A che punto sono»: la crea setupBussola, dal motore. Niente scritto',
    )
  })

  it('se il Foglio contenuti non salva: la riga si toglie e lo stato torna «preso»', () => {
    const o = door({ saveFails: true })
    expect(o.progress('1', 'IMP-0007', NOTE)).toBe(NO)
    expect(o.contentRows(SHEETS.progressNotes)).toEqual([])
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('preso')
    expect(o.log.join('\n')).not.toContain('id-del-foglio')
  })
})

describe('«Ho consegnato» (T10, seconda parte)', () => {
  it('fatto: la riga di «Consegne», lo stato «consegnato» e la mail a chi verifica, con la segreteria in copia', () => {
    const o = door()
    expect(o.deliver('1', 'IMP-0007')).toBe(DONE)
    expect(o.contentRows(SHEETS.deliveries)).toEqual([['IMP-0007', 1, DEMO_SOCI_NOW, '']])
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('consegnato')
    expect(o.mails).toHaveLength(1)
    expect(o.mails[0]).toMatchObject({ to: VERA, cc: OFFICE_ADDRESS, replyTo: OFFICE_ADDRESS })
    expect(o.mails[0]?.subject).toBe('Consegna dell’impegno «Impegno IMP-0007» (IMP-0007)')
    expect(o.mails[0]?.body).toContain('Le consegne previste dalla scheda: Il rendiconto del 2026')
    expect(o.mails[0]?.body).toContain('chi lo ha preso (il tesoriere)')
    expect(o.mails[0]?.body).toContain('/riservata/impegni/IMP-0007')
    expect(o.mails[0]?.body).toContain('tocca «Confermo la consegna»')
    // Dell'incaricato niente nome né numero.
    expect(o.mails[0]?.body).not.toMatch(/Lucia|Abate|numero socio/)
    expect(o.log.join('\n')).not.toContain('@')
  })

  it('da «in corso» anche', () => {
    const o = door()
    expect(o.deliver('1', 'IMP-0008')).toBe(DONE)
    expect(o.commitmentCell('IMP-0008', 'stato')).toBe('consegnato')
  })

  it('chi verifica senza una mail fra le Persone: la mail va alla sola segreteria, e lo dice', () => {
    const o = door()
    expect(o.deliver('1', 'IMP-0010')).toBe(DONE)
    expect(o.mails.map((mail) => [mail.to, mail.cc])).toEqual([[OFFICE_ADDRESS, undefined]])
    expect(o.mails[0]?.body).toContain('nella scheda manca chi verifica')
    expect(o.log).toContain('porta: consegna scritta, mail alla sola segreteria: chi verifica non ha una mail')
  })

  it('già consegnato: «già», col giorno dell’ultima riga di «Consegne»; senza righe, oggi', () => {
    const o = door({
      content: contentWith(SHEETS.deliveries, [
        { impegno: 'IMP-0009', 'numero socio': 1, quando: new Date('2026-10-20T10:00:00Z') },
        { impegno: 'IMP-0009', 'numero socio': 1, quando: new Date('2026-11-01T10:00:00Z') },
        { impegno: 'IMP-0007', 'numero socio': 1, quando: new Date('2026-11-03T10:00:00Z') },
      ]),
    })
    expect(o.deliver('1', 'IMP-0009')).toBe(doorAnswerJson({ outcome: 'already', on: '2026-11-01' }))
    expect(o.contentRows(SHEETS.deliveries)).toHaveLength(3)
    expect(o.mails).toEqual([])
    const bare = door()
    expect(bare.deliver('1', 'IMP-0009')).toBe(doorAnswerJson({ outcome: 'already', on: TODAY }))
    // Il doppio tocco: la seconda volta è «già», col giorno della prima.
    expect(bare.deliver('1', 'IMP-0007')).toBe(DONE)
    expect(bare.deliver('1', 'IMP-0007', daysLater(1))).toBe(doorAnswerJson({ outcome: 'already', on: TODAY }))
    expect(bare.mails).toHaveLength(1)
  })

  it.each([
    ['un socio che non è l’incaricato', '3', 'IMP-0007'],
    ['un socio che non è l’incaricato, su un consegnato', '3', 'IMP-0009'],
    ['un impegno aperto', '1', 'IMP-0001'],
    ['un impegno chiuso', '1', 'IMP-0004'],
  ])('%s: rifiutato, col motivo «non è l’incaricato»; niente riga né mail, stato com’era', (_, number, id) => {
    const o = door()
    const before = o.commitmentCell(id, 'stato')
    expect(o.deliver(number, id)).toBe(REFUSED)
    expect(o.contentRows(SHEETS.deliveries)).toEqual([])
    expect(o.commitmentCell(id, 'stato')).toBe(before)
    expect(o.mails).toEqual([])
    expect(o.refusals()).toMatchObject({ "non è l'incaricato": 1 })
  })

  it('se la mail non parte: lo stato torna «preso», la riga di «Consegne» si svuota, e la risposta è il rifiuto di sempre', () => {
    const o = door({ mailFails: true })
    expect(o.deliver('1', 'IMP-0007')).toBe(NO)
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('preso')
    expect(o.contentRows(SHEETS.deliveries)).toEqual([])
    expect(o.mails).toEqual([])
    expect(o.log).toContain('porta: la mail della consegna non è partita: la riga si è tolta, niente scritto')
    expect(o.log.join('\n')).not.toContain('@')
    // Chi riprova, con la mail che parte, consegna.
    const retry = door({ content: o.contentBook.sheets })
    expect(retry.deliver('1', 'IMP-0007')).toBe(DONE)
    expect(retry.commitmentCell('IMP-0007', 'stato')).toBe('consegnato')
  })

  it('se il Foglio contenuti non salva: niente mail, lo stato torna com’era', () => {
    const o = door({ saveFails: true })
    expect(o.deliver('1', 'IMP-0008')).toBe(NO)
    expect(o.commitmentCell('IMP-0008', 'stato')).toBe('in corso')
    expect(o.contentRows(SHEETS.deliveries)).toEqual([])
    expect(o.mails).toEqual([])
  })

  it('la scorta che non basta per chi verifica e la segreteria: «full», niente riga né mail, stato com’era', () => {
    const o = door({ quota: LINK_MAIL_MIN_QUOTA + 1 })
    expect(o.deliver('1', 'IMP-0007')).toBe(doorAnswerJson({ outcome: 'full' }))
    expect(o.contentRows(SHEETS.deliveries)).toEqual([])
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('preso')
    expect(o.mails).toEqual([])
  })

  it('senza la scheda «Consegne»: il rifiuto di sempre, niente mail', () => {
    const content = contentSheets()
    delete content[SHEETS.deliveries.name]
    const o = door({ content })
    expect(o.deliver('1', 'IMP-0007')).toBe(NO)
    expect(o.commitmentCell('IMP-0007', 'stato')).toBe('preso')
    expect(o.mails).toEqual([])
  })
})

describe('«Confermo la consegna» (T10, seconda parte)', () => {
  const delivered = () =>
    contentWith(SHEETS.deliveries, [
      { impegno: 'IMP-0009', 'numero socio': 1, quando: new Date('2026-11-01T10:00:00Z') },
      { impegno: 'IMP-0007', 'numero socio': 1, quando: new Date('2026-11-02T10:00:00Z') },
      { impegno: 'IMP-0009', 'numero socio': 1, quando: new Date('2026-11-03T10:00:00Z') },
    ])

  it('fatto: «chiuso», esito «completato», «chiuso il» e «confermata il» oggi; la mail all’incaricato, con la segreteria in copia', () => {
    const o = door({ content: delivered() })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(DONE)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('chiuso')
    expect(o.commitmentCell('IMP-0009', 'esito')).toBe('completato')
    expect(o.commitmentCell('IMP-0009', 'chiuso il')).toBe(TODAY)
    // «confermata il» solo nell'ultima riga dell'impegno.
    expect(o.contentRows(SHEETS.deliveries).map((cells) => cells[3])).toEqual(['', '', TODAY])
    expect(o.mails).toHaveLength(1)
    expect(o.mails[0]).toMatchObject({ to: LUCIA, cc: OFFICE_ADDRESS })
    expect(o.mails[0]?.subject).toBe('Consegna confermata: «Impegno IMP-0009» (IMP-0009)')
    expect(o.log.join('\n')).not.toContain('@')
  })

  it('la mail firmata vale anche scritta con le maiuscole nel Foglio', () => {
    const content = {
      ...delivered(),
      ...sheet(SHEETS.people, [{ mail: ' Vera.Verifica@Example.org ', 'numero socio': 8 }]),
    }
    const o = door({ content })
    expect(o.confirm(VERA.toUpperCase(), 'IMP-0009')).toBe(DONE)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('chiuso')
  })

  it('l’incaricato senza mail in «Soci»: la mail va alla sola segreteria, e lo dice', () => {
    const o = door()
    expect(o.confirm(VERA, 'IMP-0011')).toBe(DONE)
    expect(o.commitmentCell('IMP-0011', 'stato')).toBe('chiuso')
    expect(o.mails.map((mail) => [mail.to, mail.cc])).toEqual([[OFFICE_ADDRESS, undefined]])
  })

  it.each([
    ['chi ha proposto, che sta fra le Persone ma non verifica', PROPOSER, 'IMP-0009'],
    ['un socio che non sta fra le Persone', LUCIA, 'IMP-0009'],
    ['chi verifica, su un impegno in corso', VERA, 'IMP-0008'],
    ['chi verifica, su un impegno preso', VERA, 'IMP-0007'],
    ['chi verifica, su un impegno che non c’è', VERA, 'IMP-0099'],
  ])('%s: rifiutato, col motivo «non è chi verifica»; niente cambia, nessuna mail', (_, email, id) => {
    const o = door({ content: delivered() })
    const before = o.commitmentCell(id, 'stato')
    expect(o.confirm(email, id)).toBe(REFUSED)
    expect(o.commitmentCell(id, 'stato')).toBe(before)
    expect(o.contentRows(SHEETS.deliveries).map((cells) => cells[3])).toEqual(['', '', ''])
    expect(o.mails).toEqual([])
    expect(o.refusals()).toMatchObject({ 'non è chi verifica': 1 })
    expect(o.log).toContain('porta: richiesta rifiutata (non è chi verifica la consegna)')
    expect(o.log.join('\n')).not.toContain('@')
  })

  it('già confermata: «già», col giorno di «chiuso il»; senza «chiuso il», oggi', () => {
    const o = door({ content: delivered() })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(DONE)
    expect(o.confirm(VERA, 'IMP-0009', daysLater(2))).toBe(doorAnswerJson({ outcome: 'already', on: TODAY }))
    expect(o.mails).toHaveLength(1)
    const content = contentSheets()
    const commitments = content[SHEETS.commitments.name] ?? []
    const [header = []] = commitments
    const row = commitments.find((cells) => cells[0] === 'IMP-0009') ?? []
    row[header.indexOf('stato')] = 'chiuso'
    row[header.indexOf('esito')] = 'completato'
    expect(door({ content }).confirm(VERA, 'IMP-0009')).toBe(doorAnswerJson({ outcome: 'already', on: TODAY }))
    row[header.indexOf('chiuso il')] = '2026-11-01'
    expect(door({ content }).confirm(VERA, 'IMP-0009')).toBe(doorAnswerJson({ outcome: 'already', on: '2026-11-01' }))
    // Chiuso con un altro esito: non è una conferma già fatta.
    row[header.indexOf('esito')] = 'revocato'
    expect(door({ content }).confirm(VERA, 'IMP-0009')).toBe(REFUSED)
  })

  it('se la mail non parte, la chiusura resta, e il registro lo dice senza indirizzi', () => {
    const o = door({ content: delivered(), mailFails: true })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(DONE)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('chiuso')
    expect(o.mails).toEqual([])
    expect(o.log).toContain('porta: consegna confermata e impegno chiuso; la mail all’incaricato non è partita')
    expect(o.log.join('\n')).not.toContain('@')
  })

  it('con la scorta finita, la chiusura resta e la mail salta', () => {
    const o = door({ content: delivered(), quota: LINK_MAIL_MIN_QUOTA })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(DONE)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('chiuso')
    expect(o.mails).toEqual([])
    expect(o.log).toContain(
      'porta: consegna confermata e impegno chiuso; a Google restano poche mail per oggi: la mail all’incaricato salta',
    )
  })

  it('senza la colonna «chiuso il» chiude lo stesso; senza righe in «Consegne» anche', () => {
    const content = contentSheets()
    const commitments = content[SHEETS.commitments.name] ?? []
    const at = (commitments[0] ?? []).indexOf('chiuso il')
    for (const cells of commitments) cells.splice(at, 1)
    const o = door({ content })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(DONE)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('chiuso')
    expect(o.commitmentCell('IMP-0009', 'esito')).toBe('completato')
  })

  it('se il Foglio contenuti non salva: niente mail, e lo stato torna «consegnato»', () => {
    const o = door({ content: delivered(), saveFails: true })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(NO)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('consegnato')
    expect(o.commitmentCell('IMP-0009', 'esito')).toBe('')
    expect(o.contentRows(SHEETS.deliveries).map((cells) => cells[3])).toEqual(['', '', ''])
    expect(o.mails).toEqual([])
  })

  it('senza la scheda «Consegne»: il rifiuto di sempre, e niente cambia', () => {
    const content = contentSheets()
    delete content[SHEETS.deliveries.name]
    const o = door({ content })
    expect(o.confirm(VERA, 'IMP-0009')).toBe(NO)
    expect(o.commitmentCell('IMP-0009', 'stato')).toBe('consegnato')
    expect(o.mails).toEqual([])
  })

  it(`il freno vale sull’impronta della mail: al più ${DOOR_MEMBER_ACTIONS} in ${DOOR_MEMBER_MINUTES} minuti, e la mail non sta nella chiave`, () => {
    const o = door()
    // La prima chiude, le altre cinque sono «già»: contano anche loro.
    expect(o.confirm(VERA, 'IMP-0009')).toBe(DONE)
    for (let i = 1; i < DOOR_MEMBER_ACTIONS; i++) expect(o.confirm(VERA, 'IMP-0009')).not.toBe(NO)
    expect(o.confirm(VERA, 'IMP-0011')).toBe(NO)
    expect(o.refusals()).toMatchObject({ troppe: 1 })
    expect(o.commitmentCell('IMP-0011', 'stato')).toBe('consegnato')
    const keys = [...o.counters.keys()]
    expect(keys.some((key) => key.includes(sha256Hex(VERA)))).toBe(true)
    expect(keys.join('\n')).not.toMatch(/@|vera/)
    // La stessa mail scritta con le maiuscole conta insieme; un'altra mail no.
    expect(o.confirm(VERA.toUpperCase(), 'IMP-0011')).toBe(NO)
    expect(o.confirm(PROPOSER, 'IMP-0011')).toBe(REFUSED)
  })

  it('il freno del socio conta insieme le azioni di chi ha preso un impegno', () => {
    const o = door()
    for (let i = 0; i < DOOR_MEMBER_ACTIONS / 2; i++) {
      expect(o.progress('1', 'IMP-0008', NOTE)).not.toBe(NO)
      expect(o.deliver('1', 'IMP-0009')).not.toBe(NO)
    }
    expect(o.progress('1', 'IMP-0008', 'Un’altra nota')).toBe(NO)
    expect(o.refusals()).toMatchObject({ troppe: 1 })
  })
})

describe('le azioni di T10, quando qualcosa non va', () => {
  it('un contenuto che non si legge è il rifiuto «contenuto», e non apre nessun Foglio', () => {
    const o = door()
    const at = (minutes: number) => new Date(DEMO_SOCI_NOW.getTime() + minutes * MINUTE)
    expect(o.act('apply', JSON.stringify({ memberNumber: '1' }))).toBe(NO)
    expect(o.act('join', JSON.stringify({ memberNumber: 'Lucia', groupId: 'GDL-orti' }), at(2))).toBe(NO)
    expect(o.act('apply', linkPayload(LUCIA), at(4))).toBe(NO)
    expect(o.refusals()).toMatchObject({ contenuto: 3 })
    expect(o.opens()).toBe(0)
    expect(o.contentOpens()).toBe(0)
  })

  it('una firma sbagliata non apre nessun Foglio', () => {
    const o = door()
    const request = {
      action: 'apply' as const,
      at: DEMO_SOCI_NOW.getTime(),
      nonce: 'f'.repeat(32),
      payload: applyPayload({ memberNumber: '1', commitmentId: 'IMP-0001' }),
    }
    expect(o.post(signedRequestBody({ ...request, signature: '0'.repeat(64) }))).toBe(NO)
    expect(o.opens()).toBe(0)
    expect(o.contentOpens()).toBe(0)
    expect(o.refusals()).toMatchObject({ firma: 1 })
  })

  it('il Foglio contenuti che non si apre: il rifiuto di sempre, e nel registro un testo fisso', () => {
    const o = door({ contentFails: true })
    expect(o.apply('1', 'IMP-0001')).toBe(NO)
    expect(o.join('1', 'GDL-orti')).toBe(NO)
    expect(o.mails).toEqual([])
    expect(o.log).toContain('porta: il Foglio soci o il Foglio contenuti non si apre: niente scritto')
    expect(o.log.join('\n')).not.toMatch(/@|id-del-foglio/)
  })

  it('una scheda che manca: il rifiuto di sempre, e il registro dice chi la crea', () => {
    const content = contentSheets()
    delete content[SHEETS.applications.name]
    const o = door({ content })
    expect(o.apply('1', 'IMP-0001')).toBe(NO)
    expect(o.mails).toEqual([])
    expect(o.log).toContain(
      'porta: nel Foglio contenuti manca la scheda «Candidature»: la crea setupBussola, dal motore. Niente scritto',
    )
  })

  it('il lucchetto occupato: il rifiuto di sempre, senza aprire i Fogli', () => {
    const o = door({ lockBusy: true })
    expect(o.apply('1', 'IMP-0001')).toBe(NO)
    expect(o.join('1', 'GDL-orti')).toBe(NO)
    expect(o.contentOpens()).toBe(0)
    expect(o.mails).toEqual([])
  })

  it('«link» non apre il Foglio contenuti', () => {
    const o = door()
    expect(o.ask(LUCIA)).toBe(OK)
    expect(o.mails).toHaveLength(1)
    expect(o.contentOpens()).toBe(0)
  })
})

describe('il controllo del segreto', () => {
  it('sono le prime 8 cifre dell’HMAC di un testo fisso: dice se due posti hanno lo stesso segreto, senza mostrarlo', () => {
    const control = secretControl(hmacHex, SECRET)
    expect(control).toBe(hmacHex(SECRET, DOOR_CONTROL_TEXT).slice(0, 8))
    expect(control).toMatch(/^[0-9a-f]{8}$/)
    expect(secretControl(hmacHex, `${SECRET}x`)).not.toBe(control)
  })
})

describe('setupPorta: il controllo della configurazione', () => {
  /** La memoria dei nonce come la cache dello script: ricorda ciò che ha visto. */
  const memory = () => {
    const seen = new Set<string>()
    return (nonce: string) => (seen.has(nonce) ? false : (seen.add(nonce), true))
  }
  const check = (change: Partial<DoorCheckDeps> = {}) => {
    const kv = memoryKv()
    kv.values.set(LINKS_KEY, '{}')
    const properties: Record<string, string> = {
      PORTA_SECRET: 'valore-segreto-che-non-si-mostra',
      SOCI_SHEET_ID: 'id-del-foglio-che-non-si-mostra',
      CONTENT_SHEET_ID: 'id-del-foglio-contenuti-che-non-si-mostra',
      CF_ACCOUNT_ID: 'account-che-non-si-mostra',
      CF_KV_NAMESPACE_ID: 'namespace-che-non-si-mostra',
      CF_API_TOKEN: 'token-che-non-si-mostra',
    }
    const deps: DoorCheckDeps = {
      property: (name) => properties[name] ?? null,
      openSoci: () => memoryWorkbook(demoSociSheets()),
      openContent: () => memoryWorkbook(contentSheets()),
      kv,
      remainingMailQuota: () => 1234,
      rememberNonce: memory(),
      randomKey: () => 'a'.repeat(32),
      touchLock: () => undefined,
      hmacHex,
      now: DEMO_SOCI_NOW,
      toCalendarDate: romeDate,
      ...change,
    }
    return { lines: checkDoor(deps), properties }
  }

  it('con tutto a posto lo dice riga per riga, con le mail che restano e la firma del vettore', () => {
    const { lines, properties } = check()
    const control = hmacHex('valore-segreto-che-non-si-mostra', DOOR_CONTROL_TEXT).slice(0, 8)
    expect(lines).toEqual([
      'proprietà: ci sono tutte.',
      `PORTA_SECRET: c’è. Controllo: ${control}: deve essere lo stesso stampato da \`npm run segreto -w motore\` quando è stato creato.`,
      'Foglio soci: si apre, con «Soci», «Link personali» e «Invii».',
      'conto dei rifiuti: scritta la riga di oggi, a zero: da qui «Salute» sa che la porta conta.',
      'Foglio contenuti: si apre, con «GdL», «Persone della Riservata», «Referenti», «Impegni», «Candidature», «Richieste GdL», «A che punto sono» e «Consegne».',
      'Cloudflare: risponde, e v1/link.json c’è.',
      'mail: oggi Google ne lascia mandare ancora 1234.',
      'memoria delle richieste: a posto.',
      'lucchetto: a posto.',
      'firma: a posto.',
    ])
    for (const value of Object.values(properties)) expect(lines.join('\n')).not.toContain(value)
  })

  it('il controllo si fa sul segreto senza spazi ai bordi, come lo legge la porta', () => {
    const { lines } = check({ property: (name) => (name === 'PORTA_SECRET' ? `  ${SECRET}\n` : 'qualcosa') })
    expect(lines[1]).toContain(`Controllo: ${secretControl(hmacHex, SECRET)}:`)
  })

  it('un segreto troppo corto lo dice, con il comando che ne crea uno, e non lo mostra', () => {
    const short = 'corto-da-non-mostrare'
    const { lines } = check({ property: (name) => (name === 'PORTA_SECRET' ? short : 'qualcosa') })
    expect(lines[1]).toBe(
      'PORTA_SECRET: troppo corto, la porta rifiuta tutto: servono almeno 32 caratteri. Uno nuovo lo crea `npm run segreto -w motore`.',
    )
    expect(lines.join('\n')).not.toContain(short)
  })

  it('senza PORTA_SECRET non c’è la riga del controllo', () => {
    const { lines } = check({ property: (name) => (name === 'PORTA_SECRET' ? null : 'qualcosa') })
    expect(lines.some((line) => line.startsWith('PORTA_SECRET:'))).toBe(false)
  })

  it('prova la memoria delle richieste con lo stesso nonce due volte: la seconda deve dire di no', () => {
    const seen: string[] = []
    const { lines } = check({
      rememberNonce: (nonce) => {
        seen.push(nonce)
        return seen.length === 1
      },
    })
    expect(seen).toEqual(['a'.repeat(32), 'a'.repeat(32)])
    expect(lines).toContain('memoria delle richieste: a posto.')
  })

  it('una memoria che non ricorda, o che non risponde, lo dice', () => {
    expect(check({ rememberNonce: () => true }).lines).toContain(
      'memoria delle richieste: non ricorda le richieste già viste: da guardare prima di aprire la porta.',
    )
    expect(check({ rememberNonce: () => false }).lines).toContain(
      'memoria delle richieste: non ricorda le richieste già viste: da guardare prima di aprire la porta.',
    )
    const { lines } = check({
      rememberNonce: () => {
        throw new Error('Cache di lucia.abate@example.org non disponibile')
      },
    })
    expect(lines).toContain('memoria delle richieste: non risponde. Rilancia setupPorta fra un momento.')
    expect(lines.join('\n')).not.toContain('@')
  })

  it('un HMAC che non risponde non ferma le altre righe', () => {
    const { lines } = check({
      hmacHex: () => {
        throw new Error('Utilities non risponde')
      },
    })
    expect(lines[1]).toBe('PORTA_SECRET: c’è, ma il controllo non si calcola: lo dice la riga della firma.')
    expect(lines.at(-1)).toBe('firma: non torna col vettore di prova. La porta rifiuterebbe ogni richiesta.')
  })

  it('un lucchetto che non si prende lo dice', () => {
    const { lines } = check({
      touchLock: () => {
        throw new Error('Lock timeout')
      },
    })
    expect(lines).toContain('lucchetto: non si prende.')
    expect(lines.join('\n')).not.toContain('timeout')
  })

  it('dice le proprietà che mancano solo per nome, e cosa resta fermo', () => {
    const { lines } = check({
      property: (name) => (name === 'PORTA_SECRET' || name === 'CF_API_TOKEN' ? null : 'qualcosa'),
      kv: null,
    })
    expect(lines[0]).toBe(
      'proprietà che mancano: PORTA_SECRET, CF_API_TOKEN. Senza PORTA_SECRET la porta rifiuta tutto.',
    )
    expect(lines).toContain(
      'Cloudflare: mancano le proprietà: le impronte dei link le pubblica solo il giro del motore.',
    )
  })

  it('una proprietà di soli spazi conta come mancante', () => {
    const { lines } = check({ property: (name) => (name === 'PORTA_SECRET' ? ' \n' : 'qualcosa') })
    expect(lines[0]).toBe('proprietà che mancano: PORTA_SECRET. Senza PORTA_SECRET la porta rifiuta tutto.')
  })

  it('dice le schede che mancano, e chi le crea', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.links.name]
    delete sheets[SOCI_SHEETS.dispatch.name]
    const { lines } = check({ openSoci: () => memoryWorkbook(sheets) })
    expect(lines[2]).toBe('Foglio soci: si apre, ma mancano «Link personali» e «Invii»: le crea setupSoci, dal motore.')
  })

  it('il Foglio contenuti: senza la proprietà, con le schede di T10 che mancano, o che non si apre', () => {
    const line = (lines: string[]) => lines.find((candidate) => candidate.startsWith('Foglio contenuti:'))
    expect(line(check({ openContent: null }).lines)).toBe(
      'Foglio contenuti: manca CONTENT_SHEET_ID, e senza la porta non accetta le azioni dei soci: «Mi candido», «Voglio partecipare» e quelle di chi prende un impegno.',
    )
    const content = contentSheets()
    delete content[SHEETS.applications.name]
    delete content[SHEETS.joinRequests.name]
    expect(line(check({ openContent: () => memoryWorkbook(content) }).lines)).toBe(
      'Foglio contenuti: si apre, ma mancano «Candidature» e «Richieste GdL»: le crea setupBussola, dal motore.',
    )
    const { lines } = check({
      openContent: () => {
        throw new Error('Documento id-segreto mancante')
      },
    })
    expect(line(lines)).toBe(
      'Foglio contenuti: non si apre. Controlla CONTENT_SHEET_ID, e che l’account della porta lo possa aprire.',
    )
    expect(lines.join('\n')).not.toContain('id-segreto')
    expect(check({ property: (name) => (name === 'CONTENT_SHEET_ID' ? null : 'qualcosa') }).lines[0]).toBe(
      'proprietà che mancano: CONTENT_SHEET_ID.',
    )
  })

  it('un Foglio che non si apre, Cloudflare che non risponde, una firma che non torna', () => {
    const kv = memoryKv()
    kv.down = true
    const { lines } = check({
      openSoci: () => {
        throw new Error('Documento id-segreto mancante')
      },
      kv,
      hmacHex: () => '0'.repeat(64),
    })
    expect(lines[2]).toBe(
      'Foglio soci: non si apre. Controlla SOCI_SHEET_ID, e che l’account della porta lo possa aprire.',
    )
    expect(lines[4]).toBe('Cloudflare: non risponde. Controlla CF_ACCOUNT_ID, CF_KV_NAMESPACE_ID e CF_API_TOKEN.')
    expect(lines.at(-1)).toBe('firma: non torna col vettore di prova. La porta rifiuterebbe ogni richiesta.')
    expect(lines.join('\n')).not.toContain('id-segreto')
  })
})
