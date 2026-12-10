// La porta di servizio dei soci (ADR 0003, T9): un progetto Apps Script a parte, aperto a chiunque, che riceve dalla
// vetrina le richieste firmate (actions.ts, in condiviso). Da T9 «Mandami un nuovo link»: chi scrive una mail sul sito
// riceve, se è di un socio, un link personale nuovo. Da T10 «Mi candido» e «Voglio partecipare», col numero socio della
// sessione nel contenuto firmato: la vetrina nasconde i tasti, ma la porta ricontrolla sempre nel Foglio. Dalla seconda
// parte di T10 anche le azioni di chi ha preso un impegno, «A che punto sono» e «Ho consegnato», e «Confermo la
// consegna» di chi verifica, con la mail del JWT. La porta è aperta a tutti, quindi la spazzatura deve costare il meno
// possibile: le schede dei soci si leggono solo dopo una firma giusta, e prima il Foglio soci si apre al
// più una volta al minuto, solo per scrivere il conto dei rifiuti (door-refusals.ts, da T9c). Dopo la firma la risposta
// è sempre la stessa, per una mail nota, sconosciuta o fermata da un limite: la vetrina non può dire a nessuno chi è
// socio. Nel registro vanno solo i motivi, mai la mail, il segreto o la firma. Tutto entra come parametro: i servizi
// veri li fa google.ts (doorDeps). Non importa office.ts, che trascinerebbe nel file della porta tutta la segreteria.
import {
  ACTIONS_VECTOR,
  checkSigned,
  cleanProgressText,
  doorAnswerJson,
  entryUntil,
  isEmailShape,
  LINKS_KEY,
  normalizeEmail,
  parseApplyPayload,
  parseConfirmPayload,
  parseDeliverPayload,
  parseJoinPayload,
  parseLinkPayload,
  parseProgressPayload,
  parseSignedRequest,
  SECRET_MIN_LENGTH,
  signingInput,
  type ApplyRequest,
  type CalendarDate,
  type ConfirmRequest,
  type DeliverRequest,
  type DoorAction,
  type DoorOutcome,
  type JoinRequest,
  type ProgressRequest,
} from '@bussola/condiviso'
import { OUTCOME_WORDS, readCommitments, STATUS_WORDS, type CommitmentRow } from './commitments.ts'
import {
  columnOf,
  readCalendarDate,
  readGroups,
  readPeople,
  readTable,
  referentEmails,
  rowValues,
  SHEETS,
  text,
  type PersonRow,
  type SheetSpec,
  type Table,
  type TableRow,
  type ToCalendarDate,
  type Workbook,
} from './content.ts'
import { applyMail, confirmMail, deliverMail, joinMail, type DoorMember } from './door-mails.ts'
import { countRefusal, startRefusals, writeRefusals } from './door-refusals.ts'
import type { KvStore } from './kv.ts'
import { linkMail, linksMail } from './link-messages.ts'
import { doorMailCount, DOOR_DAILY_MAILS, isDoorLink, LINK_MAIL_MIN_QUOTA, mailRecipients } from './mail-count.ts'
import { createLinks, publishLinks, readLinks } from './member-links.ts'
import { readMembersSheets } from './members-snapshot.ts'
import {
  DOOR_SENDER,
  memberCell,
  readDispatch,
  readMembers,
  SOCI_SHEETS,
  type DoorRefusal,
  type MemberRow,
} from './members.ts'
import type { Mail } from './receipt.ts'

/** Un indirizzo con più soci di così è di comodo (un'associazione, un ufficio): si gestisce a mano. */
export const DOOR_MAX_MEMBERS = 6
/** Il doppio tocco: una seconda richiesta per gli stessi soci entro 2 minuti non manda niente. */
export const DOOR_REPEAT_MS = 120_000
/** Le mail al giorno per uno stesso indirizzo. */
export const DOOR_DAILY_PER_ADDRESS = 3
/**
 * Il freno: le richieste firmate che la porta segue in un minuto. I soci sono meno di trecento, e trenta in un minuto
 * non capitano; un'inondazione dal sito sì, e ogni richiesta seguita legge il Foglio soci. Trenta è ciò che il
 * lucchetto di requestLink riesce a servire in un minuto, circa 2 secondi a richiesta. Un tetto più alto non toglie il
 * rischio che qualcuno lo consumi apposta, e lascerebbe in attesa del lucchetto più esecuzioni di quante Google ne
 * concede all'account insieme (30): la porta gira con lo stesso account del motore, e chi inonda il sito toglierebbe il
 * posto al giro dei 10 minuti e alla pagina della segreteria.
 */
export const DOOR_PER_MINUTE = 30
/**
 * Il freno di un socio, per le azioni di T10: al più 6 azioni dello stesso numero socio in 10 minuti (per «Confermo la
 * consegna», che non ha numero socio, della stessa mail, contata sulla sua impronta), contate prima del freno di tutti, così chi tocca il tasto con uno script non toglie il posto ai link degli
 * altri. Si contano il blocco di 10 minuti di adesso e quello di prima: sei in dieci minuti non passano mai, anche a
 * cavallo di due blocchi, e chi le ha fatte aspetta al più 20 minuti. Un socio vero ne fa una o due.
 */
export const DOOR_MEMBER_ACTIONS = 6
export const DOOR_MEMBER_MINUTES = 10
/**
 * Il doppio tocco di «Voglio partecipare»: una richiesta dello stesso socio per lo stesso GdL negli ultimi 30 giorni
 * non scrive e non manda niente, e la pagina dice «già». Da confermare col titolare.
 */
export const JOIN_REPEAT_DAYS = 30

export type DoorDeps = {
  /** La proprietà PORTA_SECRET; null, o vuota dopo il trim, se manca: la porta rifiuta tutto. */
  secret: string | null
  now: Date
  /** HMAC-SHA256 di `text` col segreto, tutti e due in UTF-8, in esadecimale minuscolo. */
  hmacHex: (secret: string, text: string) => string
  /**
   * Falso se il nonce è già passato negli ultimi `NONCE_SECONDS`; se no lo ricorda. Senza lucchetto, quindi non
   * atomico: due copie della stessa richiesta arrivate nello stesso istante possono passare tutte e due, e le ferma la
   * regola dei 2 minuti dentro il lucchetto di requestLink (DOOR_REPEAT_MS).
   */
  rememberNonce: (nonce: string) => boolean
  /**
   * Un contatore che scade da solo (la cache dello script), senza lucchetto: 0 se la chiave non c'è. Due richieste
   * arrivate insieme possono contare per una: al freno basta un conto all'incirca.
   */
  counter: { get: (key: string) => number; set: (key: string, value: number, seconds: number) => void }
  /** Una riga del registro delle esecuzioni. */
  log: (line: string) => void
  /** Il Foglio soci, aperto solo dopo una firma giusta. */
  openSoci: () => Workbook
  /** Da T10, il Foglio contenuti: lo aprono solo le azioni dei soci, dentro il lucchetto. */
  openContent: () => Workbook
  /** Manda al Foglio contenuti la riga appena scritta (SpreadsheetApp.flush): prima della mail, non dopo. */
  saveContent: () => void
  toCalendarDate: ToCalendarDate
  /** Esegue dentro il lucchetto dello script della porta; se non lo prende in 30 secondi, non esegue e lo dice. */
  withLock: <T>(run: () => T) => { locked: true; value: T } | { locked: false }
  /**
   * Lo stesso lucchetto, senza aspettare: per scrivere il conto dei rifiuti, che non deve tenere in attesa nessuno. Se
   * lo tiene un'altra esecuzione, il conto resta nella cache e si scrive al minuto dopo.
   */
  withLockNow: <T>(run: () => T) => { locked: true; value: T } | { locked: false }
  /** Il Foglio soci, aperto per scrivere il conto dei rifiuti, al più una volta al minuto: le schede dei soci no. */
  openRefusals: () => Workbook
  /** Manda al Foglio il conto scritto, dentro il lucchetto: se Google non salva, il conto torna nella cache. */
  saveRefusals: () => void
  sendMail: (mail: Mail) => void
  sha256Hex: (text: string) => string
  /** Un UUID senza trattini (122 bit), per le chiavi dei link. */
  randomKey: () => string
  /** Le mail che Google lascia ancora mandare oggi; null se non si sa. */
  remainingMailQuota: (() => number) | null
  /**
   * KV, per le impronte dei link; null se le proprietà di Cloudflare mancano. Si apre solo quando c'è da scrivere:
   * le richieste rifiutate, o per una mail che non è di un socio, non leggono nemmeno le proprietà.
   */
  openKv: () => KvStore | null
}

/** Le risposte di T9, per «link» e per ogni rifiuto di firma o di forma: dopo la firma sempre uguali. */
const OK = JSON.stringify({ ok: true })
const NO = JSON.stringify({ ok: false })

/** Vero se in questo minuto c'è ancora posto, e allora lo prende. Il minuto sta nella chiave, che scade da sola. */
function admit(deps: DoorDeps): boolean {
  const key = `minuto:${Math.floor(deps.now.getTime() / 60_000)}`
  const seen = deps.counter.get(key)
  if (seen >= DOOR_PER_MINUTE) return false
  deps.counter.set(key, seen + 1, 120)
  return true
}

/**
 * Vero se il socio ha ancora posto nel suo freno, e allora lo prende; il rifiuto non conta. `who` è `socio:<numero>`,
 * o per «Confermo la consegna» `mail:<SHA-256 della mail>`: la mail in chiaro non va mai nella cache. La chiave dice il
 * blocco di 10 minuti e scade da sola dopo due blocchi, quando non serve più al blocco seguente.
 */
function admitMember(deps: DoorDeps, who: string): boolean {
  const block = Math.floor(deps.now.getTime() / (DOOR_MEMBER_MINUTES * 60_000))
  const key = (at: number) => `${who}:${at}`
  const current = deps.counter.get(key(block))
  if (current + deps.counter.get(key(block - 1)) >= DOOR_MEMBER_ACTIONS) return false
  deps.counter.set(key(block), current + 1, 2 * DOOR_MEMBER_MINUTES * 60)
  return true
}

/** Le azioni dei soci: tutte tranne «link». */
type MemberActionName = Exclude<DoorAction, 'link'>

/**
 * Un'azione di T10 letta dal contenuto firmato: chi la fa, per il suo freno, e il passo da fare nel lucchetto. Null se
 * il contenuto non ha la forma della sua azione.
 */
function memberRequest(
  action: MemberActionName,
  payload: string,
  deps: DoorDeps,
): { who: string; step: (books: Books) => Step } | null {
  const member = (memberNumber: string) => `socio:${memberNumber}`
  switch (action) {
    case 'apply': {
      const apply = parseApplyPayload(payload)
      return apply && { who: member(apply.memberNumber), step: (books) => applyStep(apply, books, deps) }
    }
    case 'join': {
      const join = parseJoinPayload(payload)
      return join && { who: member(join.memberNumber), step: (books) => joinStep(join, books, deps) }
    }
    case 'progress': {
      const progress = parseProgressPayload(payload)
      return progress && { who: member(progress.memberNumber), step: (books) => progressStep(progress, books, deps) }
    }
    case 'deliver': {
      const deliver = parseDeliverPayload(payload)
      return deliver && { who: member(deliver.memberNumber), step: (books) => deliverStep(deliver, books, deps) }
    }
    case 'confirm': {
      const confirm = parseConfirmPayload(payload)
      return (
        confirm && {
          who: `mail:${deps.sha256Hex(normalizeEmail(confirm.email))}`,
          step: (books) => confirmStep(confirm, books, deps),
        }
      )
    }
  }
}

/**
 * Una richiesta che arriva alla porta, in quest'ordine: il segreto (che ci sia, e lungo abbastanza), la forma, l'ora e
 * la firma; per le azioni di T10 il contenuto e il freno del socio; il freno di tutti (solo le richieste firmate lo
 * consumano, e chi resta fuori non prende il lucchetto), il nonce (ricordato solo dopo una firma giusta, così chi prova
 * firme a caso non consuma i nonce di nessuno), poi per «link» il contenuto. Il nonce si ricorda senza lucchetto, così
 * una richiesta per una mail sconosciuta non aspetta in fila dietro quelle che mandano una mail: le copie che passassero insieme le ferma requestLink, dentro il suo lucchetto, e per le
 * azioni di T10 la riga già scritta nel Foglio contenuti. La risposta è il testo JSON da mandare: per «link» e per i
 * rifiuti di firma e di forma `{"ok":true}` o `{"ok":false}`, per le azioni di T10 quella di `doorAnswerJson`.
 */
export function handleDoor(body: string, deps: DoorDeps): string {
  const refuse = (why: DoorRefusal, detail = REFUSAL_LOG[why]): string => {
    keepCount(deps, why)
    deps.log(`porta: richiesta rifiutata (${detail})`)
    return NO
  }
  // Come la vetrina: un a capo incollato in fondo alla proprietà non deve cambiare la firma.
  const secret = deps.secret?.trim() ?? ''
  if (!secret) return refuse('noSecret')
  if (secret.length < SECRET_MIN_LENGTH) return refuse('shortSecret')
  const request = parseSignedRequest(body)
  if (!request) return refuse('shape')
  const check = checkSigned(request, deps.hmacHex(secret, signingInput(request)), deps.now.getTime())
  if (check === 'expired') return refuse('expired')
  if (check === 'signature') return refuse('signature')
  if (request.action !== 'link') {
    // Le azioni di T10: il contenuto si legge prima dei freni, per il freno del socio, che viene prima di quello di tutti.
    const action = memberRequest(request.action, request.payload, deps)
    if (!action) return refuse('content')
    if (!admitMember(deps, action.who)) return refuse('tooMany', MEMBER_TOO_MANY)
    if (!admit(deps)) return refuse('tooMany')
    if (!deps.rememberNonce(request.nonce)) return refuse('repeated')
    return memberAction(deps, request.action, action.step)
  }
  if (!admit(deps)) return refuse('tooMany')
  if (!deps.rememberNonce(request.nonce)) return refuse('repeated')
  const link = parseLinkPayload(request.payload)
  if (!link) return refuse('content')
  requestLink(link.email, deps)
  return OK
}

/** Il freno del socio nel registro: nella scheda dei rifiuti conta fra le «troppe»; il numero socio non si scrive. */
const MEMBER_TOO_MANY = `troppe: più di ${DOOR_MEMBER_ACTIONS} azioni dello stesso socio in ${DOOR_MEMBER_MINUTES} minuti`

/** Il motivo nel registro: i testi di T9, con ciò che serve a chi lo legge. */
const REFUSAL_LOG: Record<DoorRefusal, string> = {
  noSecret: 'segreto mancante: manca la proprietà PORTA_SECRET',
  shortSecret: `segreto troppo corto: PORTA_SECRET deve avere almeno ${SECRET_MIN_LENGTH} caratteri`,
  shape: 'forma',
  expired: 'scaduta',
  signature: 'firma',
  tooMany: `troppe: più di ${DOOR_PER_MINUTE} richieste in un minuto`,
  repeated: 'ripetuta',
  content: 'contenuto',
  cannotEnter: 'socio che non entra: non è in regola, o è receduto',
  notOpen: 'impegno non aperto: non c’è, o non è ratificato e aperto',
  noGroup: 'gruppo che non c’è nella scheda «GdL»',
  notAssignee: 'non è l’incaricato dell’impegno',
  notVerifier: 'non è chi verifica la consegna',
}

/**
 * Il rifiuto nel conto, e il conto nel Foglio se è il momento (door-refusals.ts): solo il giorno e il motivo, niente
 * della richiesta. Niente di questo cambia la risposta: un errore resta qui, con un testo fisso nel registro.
 */
function keepCount(deps: DoorDeps, why: DoorRefusal): void {
  try {
    countRefusal(deps, why)
  } catch {
    deps.log('porta: il rifiuto non si è contato: la cache non risponde')
    return
  }
  try {
    writeRefusals(deps)
  } catch {
    deps.log('porta: il conto dei rifiuti non si è scritto: ci riprova al minuto dopo')
  }
}

// --- Le azioni dei soci di T10: «Mi candido», «Voglio partecipare», e dalla seconda parte «A che punto sono», «Ho
// consegnato» e «Confermo la consegna».

/** I due Fogli, aperti dentro il lucchetto. */
type Books = { soci: Workbook; content: Workbook }

/** Come finisce un'azione dentro il lucchetto: una risposta, o un rifiuto da contare quando il lucchetto è lasciato. */
type Step = { answer: string } | { refused: DoorRefusal }

const answered = (outcome: DoorOutcome, on?: CalendarDate): Step => ({ answer: doorAnswerJson({ outcome, on }) })

/** Il nome dell'azione nel registro. */
const ACTION_LOG: Record<MemberActionName, string> = {
  apply: 'la candidatura',
  join: 'la richiesta di partecipare',
  progress: 'la nota di «A che punto sono»',
  deliver: 'la consegna',
  confirm: 'la conferma della consegna',
}

/**
 * Un'azione di T10, tutta dentro il lucchetto della porta: i controlli nel Foglio, il doppio tocco, la riga e la mail.
 * Così due tocchi arrivati insieme non scrivono due righe. Il rifiuto si conta dopo, a lucchetto lasciato: il conto
 * prende lo stesso lucchetto, senza aspettare (door-refusals.ts). Un errore di Google, che può citare l'id di un Foglio
 * o un indirizzo, dà `{"ok":false}` e nel registro un testo fisso.
 */
function memberAction(deps: DoorDeps, kind: MemberActionName, step: (books: Books) => Step): string {
  const { log } = deps
  const outcome = deps.withLock((): Step => {
    let books: Books
    try {
      books = { soci: deps.openSoci(), content: deps.openContent() }
    } catch {
      log('porta: il Foglio soci o il Foglio contenuti non si apre: niente scritto')
      return { answer: NO }
    }
    try {
      return step(books)
    } catch {
      log(`porta: ${ACTION_LOG[kind]} non è andata: un Foglio non si legge o non si scrive. Niente scritto`)
      return { answer: NO }
    }
  })
  if (!outcome.locked) {
    log('porta: occupata: il lucchetto non si è preso in 30 secondi, niente scritto')
    return NO
  }
  if ('answer' in outcome.value) return outcome.value.answer
  const why = outcome.value.refused
  keepCount(deps, why)
  log(`porta: richiesta rifiutata (${REFUSAL_LOG[why]})`)
  return doorAnswerJson({ outcome: 'refused' })
}

/**
 * Il socio, se oggi può entrare nella Bussola: la regola dell'elenco degli ingressi (`entryUntil`, come lo costruisce
 * il motore in member-links.ts), sulle schede lette come le legge il motore. Null per chi non c'è in «Soci», è receduto
 * o ha la quota scaduta oltre la grazia.
 */
function enteringMember(soci: Workbook, memberNumber: string, deps: DoorDeps): MemberRow | null {
  const { members, payments, settings } = readMembersSheets(soci, deps.toCalendarDate)
  const member = members.find((candidate) => candidate.number === memberNumber)
  if (!member) return null
  const own = payments.filter((payment) => payment.memberNumber === member.number)
  return entryUntil(member.leftOn, own, deps.toCalendarDate(deps.now), settings.dues.graceUntil) ? member : null
}

const doorMember = (member: MemberRow): DoorMember => ({
  number: member.number,
  firstName: member.firstName,
  lastName: member.lastName,
  email: member.email.trim(),
})

/** La scheda in cui la porta scrive; null se manca, e il registro dice chi la crea. */
function writableTable(content: Workbook, spec: SheetSpec, log: DoorDeps['log']): Table | null {
  if (content.values(spec.name)) return readTable(content, spec)
  log(`porta: nel Foglio contenuti manca la scheda «${spec.name}»: la crea setupBussola, dal motore. Niente scritto`)
  return null
}

/** Una riga dello stesso socio per la stessa cosa: l'impegno, o il GdL. */
const isSame = (row: TableRow, column: string, id: string, memberNumber: string) =>
  text(row.get(column)) === id && text(row.get('numero socio')) === memberNumber

/** I giorni delle righe dello stesso socio per la stessa cosa, quelli che si leggono, dal più vecchio. */
function sameRequestDays(table: Table, column: string, id: string, memberNumber: string, deps: DoorDeps) {
  return table.rows
    .filter((row) => isSame(row, column, id, memberNumber))
    .map((row) => readCalendarDate(row.get('quando'), deps.toCalendarDate))
    .filter((day): day is CalendarDate => typeof day === 'string')
    .sort()
}

/**
 * A chi va la mail di «Mi candido»: a chi ha proposto l'impegno, con la sua mail di «Persone della Riservata» (scelta
 * del titolare del 23/11/2026). Null, e allora la mail va alla sola segreteria, se «proposto da (numero socio)» è vuoto
 * o quel numero non è fra le persone. Per mandarla a un altro, si cambia qui.
 */
export function applyRecipient(commitment: Pick<CommitmentRow, 'proposedBy'>, people: readonly PersonRow[]) {
  return people.find((person) => commitment.proposedBy && person.memberNumber === commitment.proposedBy)?.email ?? null
}

/** «Impegni» letta come la legge il giro, con la tabella per scriverci. */
function readContentCommitments(content: Workbook, people: readonly PersonRow[], deps: DoorDeps) {
  const table = readTable(content, SHEETS.commitments)
  const rows = readCommitments(table, {
    toCalendarDate: deps.toCalendarDate,
    // Gli avvisi li dice il giro del motore in «Salute»; i gruppi e i cantieri servono solo alle etichette.
    warnings: [],
    groups: [],
    projects: [],
    memberNumbers: people.flatMap((person) => (person.memberNumber ? [person.memberNumber] : [])),
    feeVisibleDefault: false,
    today: deps.toCalendarDate(deps.now),
  })
  return { table, rows }
}

/** L'impegno, se c'è in «Impegni» ed è aperto come lo vede il giro: lo stato «aperto» e la ratifica del Direttivo. */
function openCommitment(content: Workbook, id: string, people: readonly PersonRow[], deps: DoorDeps) {
  const found = readContentCommitments(content, people, deps).rows.find((commitment) => commitment.id === id)
  return found && found.status === 'open' && found.ratifiedOn ? found : null
}

/**
 * «Mi candido», in quest'ordine: il socio può entrare, l'impegno è aperto, il socio non si è già candidato (allora
 * «già», col giorno della prima candidatura), la scorta di mail; poi la riga in «Candidature» e la mail.
 */
function applyStep({ memberNumber, commitmentId }: ApplyRequest, { soci, content }: Books, deps: DoorDeps): Step {
  const member = enteringMember(soci, memberNumber, deps)
  if (!member) return { refused: 'cannotEnter' }
  const people = readPeople(readTable(content, SHEETS.people), [], null)
  const commitment = openCommitment(content, commitmentId, people, deps)
  if (!commitment) return { refused: 'notOpen' }
  const table = writableTable(content, SHEETS.applications, deps.log)
  if (!table) return { answer: NO }
  // Una candidatura sola per socio e impegno, per sempre: anche una riga col giorno rovinato la ferma. «Già» ha sempre
  // un giorno, se no la vetrina non legge la risposta: quello della prima riga, e se nessuno si legge, oggi.
  if (table.rows.some((row) => isSame(row, 'impegno', commitmentId, memberNumber))) {
    deps.log('porta: candidatura già scritta per questo socio e questo impegno: niente di nuovo')
    const first = sameRequestDays(table, 'impegno', commitmentId, memberNumber, deps)[0]
    return answered('already', first ?? deps.toCalendarDate(deps.now))
  }
  const proposerEmail = applyRecipient(commitment, people)
  const input = {
    commitment: { id: commitment.id, title: commitment.title },
    member: doorMember(member),
    on: deps.toCalendarDate(deps.now),
  }
  const mail = applyMail({ ...input, proposerEmail })
  return writeAndSend(deps, content, table, { impegno: commitmentId, 'numero socio': memberCell(memberNumber) }, mail, {
    what: 'della candidatura',
    done: proposerEmail
      ? 'porta: candidatura scritta, mail a chi ha proposto l’impegno, con la segreteria in copia'
      : 'porta: candidatura scritta, mail alla sola segreteria: manca chi ha proposto l’impegno',
    // Google rifiuta la mail, di solito, per l'indirizzo di chi propone, scritto a mano: la segreteria la riceve lo
    // stesso, e la passa lei. Senza chi propone la prima era già alla sola segreteria, e rifarla non serve.
    retry: proposerEmail
      ? {
          mail: applyMail({ ...input, proposerEmail: null, proposerRejected: true }),
          done: 'porta: candidatura scritta; la mail a chi ha proposto l’impegno non è partita: mandata alla sola segreteria',
        }
      : undefined,
  })
}

const DAY_MS = 86_400_000

/**
 * «Voglio partecipare», in quest'ordine: il socio può entrare, il GdL c'è nella scheda «GdL», una richiesta dello
 * stesso socio per lo stesso GdL negli ultimi 30 giorni (allora «già», col suo giorno), un referente con la mail
 * (se no `noReferent`: la pagina dice di scrivere alla segreteria), la mail del socio (se no `noEmail`), la scorta;
 * poi la riga in «Richieste GdL» e la mail.
 */
function joinStep({ memberNumber, groupId }: JoinRequest, { soci, content }: Books, deps: DoorDeps): Step {
  const member = enteringMember(soci, memberNumber, deps)
  if (!member) return { refused: 'cannotEnter' }
  const groups = readGroups(readTable(content, SHEETS.groups))
  const group = groups.find((candidate) => candidate.id === groupId)
  if (!group) return { refused: 'noGroup' }
  const table = writableTable(content, SHEETS.joinRequests, deps.log)
  if (!table) return { answer: NO }
  const today = deps.toCalendarDate(deps.now)
  const days = sameRequestDays(table, 'GdL', groupId, memberNumber, deps)
  const last = days[days.length - 1]
  // Una riga col «quando» vuoto o rovinato conta come recente, col giorno di oggi: il doppio tocco si ferma anche lì.
  const unreadable = table.rows.filter((row) => isSame(row, 'GdL', groupId, memberNumber)).length > days.length
  if (unreadable || (last && (Date.parse(today) - Date.parse(last)) / DAY_MS <= JOIN_REPEAT_DAYS)) {
    deps.log(`porta: richiesta di partecipare già scritta da meno di ${JOIN_REPEAT_DAYS} giorni: niente di nuovo`)
    return answered('already', unreadable ? today : last)
  }
  const referents = referentEmails(content, groups).get(groupId) ?? []
  if (!referents.length) {
    deps.log('porta: il GdL non ha un referente con la mail: niente scritto, la pagina rimanda alla segreteria')
    return answered('noReferent')
  }
  const email = member.email.trim()
  if (!isEmailShape(email)) {
    deps.log('porta: il socio non ha una mail in «Soci»: niente scritto')
    return answered('noEmail')
  }
  const mail = joinMail({ groupName: group.name, member: { ...doorMember(member), email }, referentEmails: referents })
  return writeAndSend(deps, content, table, { GdL: groupId, 'numero socio': memberCell(memberNumber) }, mail, {
    what: 'della richiesta di partecipare',
    // Se Google non manda la mail ai referenti, per il socio è come un GdL senza referente: scrive alla segreteria.
    failed: answered('noReferent'),
    done: `porta: richiesta di partecipare scritta, mail a ${referents.length === 1 ? '1 referente' : `${referents.length} referenti`}`,
  })
}

/** Una cella da cambiare nel Foglio contenuti, col valore di prima per rimetterlo se la mail non parte. */
type CellEdit = { sheet: string; row: number; column: number; value: unknown; before: unknown }

/** La cella `column` della riga `row` di una scheda letta: lancia se la colonna manca, prima di scrivere niente. */
function cellEdit(table: Table, row: number, column: string, value: unknown): CellEdit {
  const before = table.rows.find((candidate) => candidate.index === row)?.get(column)
  return { sheet: table.spec.name, row, column: columnOf(table, column), value, before: before ?? '' }
}

/**
 * Scrive nel Foglio contenuti una riga in fondo, se c'è, con «quando» adesso, e le celle cambiate; poi salva. Se Google
 * non salva rimette tutto com'era e dà null; se no dà la funzione che lo rimette, per quando la mail non parte. Togliere
 * la riga è svuotare le sue celle: il Foglio della porta non cancella righe, una riga vuota non si legge, e appendRow
 * scrive la prossima proprio lì.
 */
function writeDown(
  deps: DoorDeps,
  content: Workbook,
  add: { table: Table; values: Record<string, unknown> } | null,
  edits: readonly CellEdit[],
  what: string,
): (() => void) | null {
  const { log } = deps
  const name = add?.table.spec.name ?? ''
  const index = add ? (content.values(name) ?? []).length : 0
  const cells = add ? rowValues(add.table, { ...add.values, quando: deps.now }) : []
  const takeBack = () => {
    try {
      cells.forEach((_, column) => content.setCell(name, index, column, ''))
      for (const edit of edits) content.setCell(edit.sheet, edit.row, edit.column, edit.before)
      deps.saveContent()
    } catch {
      log(
        edits.length
          ? `porta: ${what} non si è tolta dal Foglio contenuti: la rimette com’era a mano chi lo cura`
          : `porta: la riga ${what} non si è tolta: la toglie a mano chi cura il Foglio contenuti`,
      )
    }
  }
  if (add) content.appendRow(name, cells)
  for (const edit of edits) content.setCell(edit.sheet, edit.row, edit.column, edit.value)
  try {
    deps.saveContent()
  } catch {
    takeBack()
    log(`porta: la riga ${what} non si è salvata nel Foglio contenuti: niente mandato`)
    return null
  }
  return takeBack
}

/**
 * La scorta, la riga e la mail. Prima la scorta: se a Google restano meno mail dei destinatari (anche in copia) più
 * quelle che servono alle ricevute, `full`, senza riga né mail. Poi la riga e le celle da cambiare (lo stato, per «Ho
 * consegnato»), salvate nel Foglio prima della mail: se Google non le salva, la mail non parte. Se la mail non parte si
 * prova, una volta, quella di riserva (per «Mi candido», alla sola segreteria); se non parte nemmeno quella, la riga
 * appena scritta si toglie, le celle tornano com'erano e la risposta è `failed`, o `{"ok":false}`, così chi riprova non
 * si sente dire «già». Le mail di T10 non entrano in «Invii», che è il registro delle mail ai soci, e quindi nemmeno
 * nel conto «mail del giorno» di «Salute»: consumano però la scorta di Google, che è dell'account, e la si guarda qui.
 */
function writeAndSend(
  deps: DoorDeps,
  content: Workbook,
  table: Table,
  values: Record<string, unknown>,
  mail: Mail,
  words: {
    what: string
    done: string
    /** Se la mail non parte: un'altra da provare una volta, con la riga già scritta, e cosa dice il registro. */
    retry?: { mail: Mail; done: string }
    /** La risposta quando nessuna mail parte e la riga si toglie; se manca, `{"ok":false}`. */
    failed?: Step
    /** Le celle da cambiare insieme alla riga, e da rimettere se nessuna mail parte. */
    edits?: readonly CellEdit[]
  },
): Step {
  const { log } = deps
  if (remainingQuota(deps) < mailRecipients(mail) + LINK_MAIL_MIN_QUOTA) {
    log('porta: a Google restano poche mail per oggi, e servono alle ricevute: niente scritto')
    return answered('full')
  }
  const takeBack = writeDown(deps, content, { table, values }, words.edits ?? [], words.what)
  if (!takeBack) return { answer: NO }
  if (sent(deps, mail)) {
    log(words.done)
    return answered('done')
  }
  if (words.retry && sent(deps, words.retry.mail)) {
    log(words.retry.done)
    return answered('done')
  }
  takeBack()
  log(`porta: la mail ${words.what} non è partita: la riga si è tolta, niente scritto`)
  return words.failed ?? { answer: NO }
}

/** Vero se la mail è partita. Il messaggio d'errore di Google può contenere l'indirizzo: nel registro non va. */
function sent(deps: DoorDeps, mail: Mail): boolean {
  try {
    deps.sendMail(mail)
    return true
  } catch {
    return false
  }
}

// --- Chi ha preso un impegno, e chi verifica (T10, seconda parte).

/** Gli stati in cui l'incaricato lavora: dice a che punto è, e consegna. */
const isWorking = (commitment: CommitmentRow) => commitment.status === 'taken' || commitment.status === 'ongoing'

/**
 * L'impegno di un incaricato: c'è in «Impegni», ratificato, e «incaricato (numero socio)» è il socio. Lo stato lo
 * guarda chi chiama.
 */
function assigneeCommitment(content: Workbook, id: string, memberNumber: string, deps: DoorDeps) {
  const people = readPeople(readTable(content, SHEETS.people), [], null)
  const { table, rows } = readContentCommitments(content, people, deps)
  const commitment = rows.find((candidate) => candidate.id === id)
  return commitment && commitment.ratifiedOn && commitment.assigneeNumber === memberNumber
    ? { table, commitment, people }
    : null
}

/** Il giorno di una riga della porta che si legge; null se no. */
const dayOf = (row: TableRow, deps: DoorDeps) => {
  const day = readCalendarDate(row.get('quando'), deps.toCalendarDate)
  return typeof day === 'string' ? day : null
}

/** L'ultima riga di «Consegne» dell'impegno: la porta accoda, e l'ultima è la più recente. */
function lastDelivery(deliveries: Table, id: string): TableRow | null {
  const rows = deliveries.rows.filter((row) => text(row.get('impegno')) === id)
  return rows[rows.length - 1] ?? null
}

/**
 * «A che punto sono», in quest'ordine: il socio può entrare, è l'incaricato di un impegno ratificato «preso» o «in
 * corso», la stessa nota non c'è già (allora «già», col giorno di quella); poi la riga in «A che punto sono», e lo
 * stato «in corso» se era «preso» (scelta s1). Nessuna mail. Il testo arriva già pulito, e nel registro non va.
 */
function progressStep({ memberNumber, commitmentId, text: note }: ProgressRequest, books: Books, deps: DoorDeps): Step {
  if (!enteringMember(books.soci, memberNumber, deps)) return { refused: 'cannotEnter' }
  const found = assigneeCommitment(books.content, commitmentId, memberNumber, deps)
  if (!found || !isWorking(found.commitment)) return { refused: 'notAssignee' }
  const table = writableTable(books.content, SHEETS.progressNotes, deps.log)
  if (!table) return { answer: NO }
  // Il doppio tocco: la stessa nota dello stesso socio per lo stesso impegno. «Già» col giorno dell'ultima, o oggi.
  const same = table.rows.filter(
    (row) => isSame(row, 'impegno', commitmentId, memberNumber) && cleanProgressText(text(row.get('cosa'))) === note,
  )
  if (same.length) {
    deps.log('porta: la stessa nota di «A che punto sono» c’è già per questo impegno: niente di nuovo')
    const days = same.flatMap((row) => dayOf(row, deps) ?? []).sort()
    return answered('already', days[days.length - 1] ?? deps.toCalendarDate(deps.now))
  }
  const taken = found.commitment.status === 'taken'
  const edits = taken ? [cellEdit(found.table, found.commitment.index, 'stato', STATUS_WORDS.cell('ongoing'))] : []
  const values = { impegno: commitmentId, 'numero socio': memberCell(memberNumber), cosa: note }
  if (!writeDown(deps, books.content, { table, values }, edits, 'della nota')) return { answer: NO }
  deps.log(
    taken
      ? 'porta: nota di «A che punto sono» scritta, e l’impegno è passato a «in corso»'
      : 'porta: nota di «A che punto sono» scritta',
  )
  return answered('done')
}

/** Le mail di chi ha quel numero socio fra le Persone della Riservata, una volta sola ciascuna. */
function emailsOf(people: readonly PersonRow[], memberNumber: string | null): string[] {
  if (!memberNumber) return []
  const emails = new Map<string, string>()
  for (const person of people)
    if (person.memberNumber === memberNumber && isEmailShape(person.email.trim()))
      emails.set(normalizeEmail(person.email), person.email.trim())
  return [...emails.values()]
}

/**
 * «Ho consegnato», in quest'ordine: il socio può entrare ed è l'incaricato; un impegno già «consegnato» è «già», col
 * giorno dell'ultima riga di «Consegne» (oggi se non si legge); se no lo stato è «preso» o «in corso». Poi la scorta,
 * la riga di «Consegne», lo stato «consegnato» e la mail a chi verifica, con la segreteria in copia, o alla sola
 * segreteria se chi verifica non ha una mail (scelta s3). Se la mail non parte, riga e stato tornano com'erano.
 */
function deliverStep({ memberNumber, commitmentId }: DeliverRequest, books: Books, deps: DoorDeps): Step {
  if (!enteringMember(books.soci, memberNumber, deps)) return { refused: 'cannotEnter' }
  const found = assigneeCommitment(books.content, commitmentId, memberNumber, deps)
  if (!found || (found.commitment.status !== 'delivered' && !isWorking(found.commitment)))
    return { refused: 'notAssignee' }
  const table = writableTable(books.content, SHEETS.deliveries, deps.log)
  if (!table) return { answer: NO }
  const today = deps.toCalendarDate(deps.now)
  const { commitment } = found
  if (commitment.status === 'delivered') {
    deps.log('porta: l’impegno è già consegnato: niente di nuovo')
    const last = lastDelivery(table, commitmentId)
    return answered('already', (last && dayOf(last, deps)) ?? today)
  }
  const verifierEmails = emailsOf(found.people, commitment.verifierNumber)
  const mail = deliverMail({
    commitment: {
      id: commitment.id,
      title: commitment.title,
      deliverables: commitment.deliverables,
      assigneeRole: commitment.assigneeRole,
    },
    on: today,
    verifierEmails,
  })
  const values = { impegno: commitmentId, 'numero socio': memberCell(memberNumber), 'confermata il': '' }
  return writeAndSend(deps, books.content, table, values, mail, {
    what: 'della consegna',
    edits: [cellEdit(found.table, commitment.index, 'stato', STATUS_WORDS.cell('delivered'))],
    done: verifierEmails.length
      ? 'porta: consegna scritta, mail a chi verifica, con la segreteria in copia'
      : 'porta: consegna scritta, mail alla sola segreteria: chi verifica non ha una mail',
  })
}

/**
 * «Confermo la consegna», senza numero socio: chi verifica è una persona della Riservata, e la fiducia sta nella firma
 * della vetrina con la mail del JWT. In quest'ordine: l'impegno c'è e la mail è fra quelle delle Persone col numero di
 * «chi verifica»; un impegno già chiuso con «completato» è «già», col giorno di «chiuso il» (oggi se non si legge); se
 * no lo stato è «consegnato». Poi «chiuso», «completato», «chiuso il» se la colonna c'è e «confermata il» nell'ultima
 * riga di «Consegne», salvati; poi la mail all'incaricato, o alla sola segreteria (scelta s4). La chiusura resta anche
 * se la mail salta: lo dice il registro, senza indirizzi.
 */
function confirmStep({ email, commitmentId }: ConfirmRequest, { soci, content }: Books, deps: DoorDeps): Step {
  const people = readPeople(readTable(content, SHEETS.people), [], null)
  const { table, rows } = readContentCommitments(content, people, deps)
  const commitment = rows.find((candidate) => candidate.id === commitmentId)
  const signer = normalizeEmail(email)
  if (!commitment || !emailsOf(people, commitment.verifierNumber).some((own) => normalizeEmail(own) === signer))
    return { refused: 'notVerifier' }
  const deliveries = writableTable(content, SHEETS.deliveries, deps.log)
  if (!deliveries) return { answer: NO }
  const today = deps.toCalendarDate(deps.now)
  if (commitment.status === 'closed' && commitment.outcome === 'completed') {
    deps.log('porta: la consegna è già confermata: niente di nuovo')
    return answered('already', commitment.closedOn ?? today)
  }
  if (commitment.status !== 'delivered') return { refused: 'notVerifier' }
  // La mail dell'incaricato si legge prima di scrivere: un Foglio soci che non si legge non lascia una chiusura a metà.
  const assignee =
    commitment.assigneeNumber &&
    readMembers(readTable(soci, SOCI_SHEETS.members), deps.toCalendarDate).find(
      (member) => member.number === commitment.assigneeNumber,
    )
  const assigneeEmail = assignee && isEmailShape(assignee.email.trim()) ? assignee.email.trim() : null
  const edits = [
    cellEdit(table, commitment.index, 'stato', STATUS_WORDS.cell('closed')),
    cellEdit(table, commitment.index, 'esito', OUTCOME_WORDS.cell('completed')),
    // Prima di setupBussola la colonna manca: si chiude lo stesso, e «Salute» lo dice dal giro.
    ...(table.header.has('chiuso il') ? [cellEdit(table, commitment.index, 'chiuso il', today)] : []),
  ]
  const last = lastDelivery(deliveries, commitmentId)
  if (last) edits.push(cellEdit(deliveries, last.index, 'confermata il', today))
  if (!writeDown(deps, content, null, edits, 'della conferma')) return { answer: NO }
  const mail = confirmMail({ commitment: { id: commitment.id, title: commitment.title }, on: today, assigneeEmail })
  if (remainingQuota(deps) < mailRecipients(mail) + LINK_MAIL_MIN_QUOTA)
    deps.log(
      'porta: consegna confermata e impegno chiuso; a Google restano poche mail per oggi: la mail all’incaricato salta',
    )
  else if (!sent(deps, mail))
    deps.log('porta: consegna confermata e impegno chiuso; la mail all’incaricato non è partita')
  else
    deps.log(
      assigneeEmail
        ? 'porta: consegna confermata e impegno chiuso, mail all’incaricato con la segreteria in copia'
        : 'porta: consegna confermata e impegno chiuso, mail alla sola segreteria: l’incaricato non ha una mail in «Soci»',
    )
  return answered('done')
}

/** Un socio receduto non entra più: un link nuovo non gli servirebbe. Con un recesso futuro, fino a quel giorno sì. */
const isIn = (member: MemberRow, today: CalendarDate) => !(member.leftOn && member.leftOn <= today)

/** I nomi dei tasti: il nome, e nome e cognome quando due soci della stessa mail si chiamano uguale. */
function buttonNames(members: readonly MemberRow[]): string[] {
  const first = (member: MemberRow) => member.firstName || member.lastName
  return members.map((member) =>
    members.filter((other) => first(other) === first(member)).length > 1
      ? `${member.firstName} ${member.lastName}`.trim()
      : first(member),
  )
}

/**
 * «Mandami un nuovo link», per una mail già normalizzata: un'altra non la segue, e non apre il Foglio. I soci di quella
 * mail, non receduti, ricevono una mail sola, con un link nuovo per ciascuno. Prima i limiti, dentro il lucchetto: il
 * doppio tocco (che ferma anche due copie della stessa richiesta passate insieme dalla memoria dei nonce), 3 mail al
 * giorno per indirizzo, 200 in tutto per la porta, la scorta di Google per le ricevute. Le righe di «Invii» con «da»
 * sito sono il conto della porta: la porta non ha un posto suo dove contare, e il motore lo legge per «Salute».
 */
export function requestLink(email: string, deps: DoorDeps): void {
  const { log, now, toCalendarDate } = deps
  if (!isEmailShape(email) || normalizeEmail(email) !== email) {
    log('porta: mail senza la forma giusta: niente da mandare')
    return
  }
  const today = toCalendarDate(now)
  let workbook: Workbook
  let allMembers: MemberRow[]
  try {
    workbook = deps.openSoci()
    allMembers = readMembers(readTable(workbook, SOCI_SHEETS.members), toCalendarDate)
  } catch {
    // Il messaggio d'errore di Google può citare l'id del Foglio o un indirizzo: nel registro va un testo fisso.
    log('porta: il Foglio soci non si legge: niente mandato (il perché lo dice «Salute»)')
    return
  }
  const members = allMembers.filter((member) => normalizeEmail(member.email) === email && isIn(member, today))
  if (!members.length) {
    log('porta: link chiesto per una mail che non è di un socio: niente da mandare')
    return
  }
  if (members.length > DOOR_MAX_MEMBERS) {
    log(`porta: link chiesto per una mail con più di ${DOOR_MAX_MEMBERS} soci: niente mandato, si gestisce a mano`)
    return
  }
  const outcome = deps.withLock((): boolean => {
    for (const spec of [SOCI_SHEETS.links, SOCI_SHEETS.dispatch])
      if (!workbook.values(spec.name)) {
        log(`porta: nel Foglio soci manca la scheda «${spec.name}»: la crea setupSoci, dal motore. Niente mandato`)
        return false
      }
    const links = readTable(workbook, SOCI_SHEETS.links)
    const dispatch = readTable(workbook, SOCI_SHEETS.dispatch)
    const fromDoor = readDispatch(dispatch).filter(isDoorLink)
    const numbers = new Set(members.map((member) => member.number))
    const theirs = fromDoor.filter((row) => numbers.has(row.memberNumber))
    if (theirs.some((row) => row.sentAt && now.getTime() - row.sentAt.getTime() < DOOR_REPEAT_MS)) {
      log('porta: link già mandato a questi soci da meno di 2 minuti: niente di nuovo')
      return false
    }
    if (doorMailCount(theirs, today, toCalendarDate) >= DOOR_DAILY_PER_ADDRESS) {
      log(`porta: a questa mail oggi sono già partiti ${DOOR_DAILY_PER_ADDRESS} link: si riparte domani`)
      return false
    }
    if (doorMailCount(fromDoor, today, toCalendarDate) >= DOOR_DAILY_MAILS) {
      log(`porta: oggi sono già partiti ${DOOR_DAILY_MAILS} link dal sito: si riparte domani`)
      return false
    }
    if (remainingQuota(deps) < LINK_MAIL_MIN_QUOTA) {
      log('porta: a Google restano poche mail per oggi, e servono alle ricevute: niente mandato')
      return false
    }
    const names = buttonNames(members)
    const urls = createLinks(
      { workbook, now, today, sha256Hex: deps.sha256Hex, randomKey: deps.randomKey },
      links,
      members.map((member) => member.number),
      { table: dispatch, channel: 'mail', sender: DOOR_SENDER },
      (all) => {
        const [only] = members
        const mail =
          members.length === 1 && only
            ? linkMail({ firstName: only.firstName, email, url: all[0] ?? '' })
            : linksMail({ email, people: names.map((name, i) => ({ name, url: all[i] ?? '' })) })
        try {
          deps.sendMail(mail)
          return true
        } catch {
          // Il messaggio d'errore di Google può contenere l'indirizzo: nel registro non va.
          log('porta: la mail del link non è partita: niente scritto')
          return false
        }
      },
    )
    if (urls) log(`porta: link mandato, ${members.length === 1 ? '1 socio' : `${members.length} soci`} sulla mail`)
    return urls !== null
  })
  if (!outcome.locked) {
    log('porta: occupata: il lucchetto non si è preso in 30 secondi, niente mandato')
    return
  }
  if (outcome.value) publishFingerprints(deps, workbook, allMembers, today)
}

/** Se Google non lo dice, non si ferma niente: la mail prova a partire, e se non parte lo si vede. */
function remainingQuota(deps: DoorDeps): number {
  try {
    return deps.remainingMailQuota ? deps.remainingMailQuota() : Infinity
  } catch {
    return Infinity
  }
}

/** La porta non ricorda cosa ha scritto: le impronte le scrive ogni volta (publishLinks, member-links.ts). */
const FORGETFUL = { get: () => null, set: () => {} }

/**
 * Subito dopo il link, le impronte su KV, perché il link apra appena arriva. Solo `v1/link.json`, mai l'elenco degli
 * ingressi: lo scrive solo il motore (il perché sta in publishLinks). Se KV manca o non risponde, il link è comunque nel
 * Foglio, e lo pubblica il giro dei 10 minuti del motore.
 */
function publishFingerprints(deps: DoorDeps, workbook: Workbook, members: MemberRow[], today: CalendarDate): void {
  const { log } = deps
  try {
    const kv = deps.openKv()
    if (!kv) {
      log('porta: KV non è configurato: le impronte del link nuovo le pubblica il giro del motore')
      return
    }
    const links = readLinks(readTable(workbook, SOCI_SHEETS.links), deps.toCalendarDate)
    const outcome = publishLinks(
      { kv, state: FORGETFUL, sha256Hex: deps.sha256Hex, now: deps.now, scope: '' },
      { members, links },
      today,
    )
    if (outcome.violations.length) log(`porta: le impronte dei link non passano la lista ammessa: le guarda il motore`)
    else if (outcome.result?.status === 'failed')
      log('porta: KV non ha risposto: le impronte del link nuovo le pubblica il giro del motore')
  } catch {
    log('porta: KV non ha risposto: le impronte del link nuovo le pubblica il giro del motore')
  }
}

// --- setupPorta: il controllo della configurazione, dall'editor, senza mostrare nessun valore.

/** Le proprietà dello script della porta: gli stessi nomi del motore. */
export const DOOR_PROPERTIES = [
  'PORTA_SECRET',
  'SOCI_SHEET_ID',
  // Da T10: le azioni dei soci leggono e scrivono il Foglio contenuti.
  'CONTENT_SHEET_ID',
  'CF_ACCOUNT_ID',
  'CF_KV_NAMESPACE_ID',
  'CF_API_TOKEN',
] as const

/** Il testo fisso su cui si calcola il controllo del segreto. */
export const DOOR_CONTROL_TEXT = 'bussola-porta-controllo'

/**
 * Il controllo del segreto: le prime 8 cifre dell'HMAC di un testo fisso. Dice, senza mostrare il segreto, se due posti
 * (lo script della porta e Cloudflare, attraverso lo script che lo crea) hanno lo stesso.
 */
export function secretControl(hmacHex: (secret: string, text: string) => string, secret: string): string {
  return hmacHex(secret, DOOR_CONTROL_TEXT).slice(0, 8)
}

export type DoorCheckDeps = {
  /** Una proprietà dello script: dice se c'è; di PORTA_SECRET si mostra solo il controllo. */
  property: (name: string) => string | null
  /** Il Foglio soci; null se manca SOCI_SHEET_ID. */
  openSoci: (() => Workbook) | null
  /** Da T10 il Foglio contenuti; null se manca CONTENT_SHEET_ID. */
  openContent: (() => Workbook) | null
  kv: KvStore | null
  remainingMailQuota: () => number
  /** La memoria dei nonce della porta, la stessa di DoorDeps: la prima volta, Google chiede di autorizzare la cache. */
  rememberNonce: (nonce: string) => boolean
  /** Un UUID senza trattini, 32 cifre esadecimali: la forma di un nonce. */
  randomKey: () => string
  /** Prende e lascia il lucchetto della porta; lancia se non lo prende. */
  touchLock: () => void
  hmacHex: (secret: string, text: string) => string
  /** Per la riga di partenza del conto dei rifiuti (door-refusals.ts). */
  now: Date
  toCalendarDate: ToCalendarDate
}

/**
 * La riga del conto dei rifiuti: setupPorta scrive la riga di oggi a zero, e da lì «Salute» sa che la porta conta
 * (T9c). Lanciato dopo il caricamento della porta nuova, è il passo che accende la riga.
 */
function refusalsLine(workbook: Workbook, deps: DoorCheckDeps): string {
  const name = SOCI_SHEETS.doorRefusals.name
  try {
    const outcome = startRefusals(workbook, deps)
    if (outcome === 'missing')
      return `conto dei rifiuti: nel Foglio soci manca la scheda «${name}»: la crea setupSoci, dal motore.`
    return outcome === 'started'
      ? 'conto dei rifiuti: scritta la riga di oggi, a zero: da qui «Salute» sa che la porta conta.'
      : 'conto dei rifiuti: la riga di oggi c’è già.'
  } catch {
    return `conto dei rifiuti: la scheda «${name}» non si legge: controlla che abbia tutte le sue colonne.`
  }
}

/** Le schede del Foglio contenuti che leggono e scrivono le azioni di T10. */
const CONTENT_SHEETS = [
  SHEETS.groups,
  SHEETS.people,
  SHEETS.referents,
  SHEETS.commitments,
  SHEETS.applications,
  SHEETS.joinRequests,
  SHEETS.progressNotes,
  SHEETS.deliveries,
].map((spec) => spec.name)

/** La riga del Foglio contenuti: che ci sia la proprietà, che si apra, e le schede di T10. */
function contentLine(deps: DoorCheckDeps): string {
  if (!deps.openContent)
    return 'Foglio contenuti: manca CONTENT_SHEET_ID, e senza la porta non accetta le azioni dei soci: «Mi candido», «Voglio partecipare» e quelle di chi prende un impegno.'
  try {
    const opened = deps.openContent()
    const absent = CONTENT_SHEETS.filter((name) => !opened.values(name))
    return absent.length
      ? `Foglio contenuti: si apre, ma mancano ${quoted(absent)}: le crea setupBussola, dal motore.`
      : `Foglio contenuti: si apre, con ${quoted(CONTENT_SHEETS)}.`
  } catch {
    return 'Foglio contenuti: non si apre. Controlla CONTENT_SHEET_ID, e che l’account della porta lo possa aprire.'
  }
}

const quoted = (names: readonly string[]) => {
  const all = names.map((name) => `«${name}»`)
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} e ${all[all.length - 1] ?? ''}` : (all[0] ?? '')
}

/**
 * Le righe di setupPorta: cosa manca e cosa risponde. Mai un valore delle proprietà, mai un messaggio d'errore di
 * Google, che può citarli: solo testi fissi. Ogni riga è provata da sola, e una che non va non ferma le altre.
 */
export function checkDoor(deps: DoorCheckDeps): string[] {
  const missing = DOOR_PROPERTIES.filter((name) => !deps.property(name)?.trim())
  const lines = [
    missing.length
      ? `proprietà che mancano: ${missing.join(', ')}.` +
        (missing.includes('PORTA_SECRET') ? ' Senza PORTA_SECRET la porta rifiuta tutto.' : '')
      : 'proprietà: ci sono tutte.',
  ]

  // Del segreto esce solo il controllo, calcolato su ciò che legge la porta: senza spazi ai bordi.
  const secret = deps.property('PORTA_SECRET')?.trim()
  if (secret && secret.length < SECRET_MIN_LENGTH)
    lines.push(
      `PORTA_SECRET: troppo corto, la porta rifiuta tutto: servono almeno ${SECRET_MIN_LENGTH} caratteri. Uno nuovo lo crea \`npm run segreto -w motore\`.`,
    )
  else if (secret)
    try {
      lines.push(
        `PORTA_SECRET: c’è. Controllo: ${secretControl(deps.hmacHex, secret)}: deve essere lo stesso stampato da \`npm run segreto -w motore\` quando è stato creato.`,
      )
    } catch {
      lines.push('PORTA_SECRET: c’è, ma il controllo non si calcola: lo dice la riga della firma.')
    }

  let workbook: Workbook | null = null
  if (!deps.openSoci) lines.push('Foglio soci: manca SOCI_SHEET_ID, e senza la porta non trova nessun socio.')
  else
    try {
      const opened = deps.openSoci()
      workbook = opened
      const sheets = [SOCI_SHEETS.members, SOCI_SHEETS.links, SOCI_SHEETS.dispatch].map((spec) => spec.name)
      const absent = sheets.filter((name) => !opened.values(name))
      lines.push(
        absent.length
          ? `Foglio soci: si apre, ma mancano ${quoted(absent)}: le crea setupSoci, dal motore.`
          : `Foglio soci: si apre, con ${quoted(sheets)}.`,
      )
    } catch {
      lines.push('Foglio soci: non si apre. Controlla SOCI_SHEET_ID, e che l’account della porta lo possa aprire.')
    }
  if (workbook) lines.push(refusalsLine(workbook, deps))
  lines.push(contentLine(deps))

  if (!deps.kv)
    lines.push('Cloudflare: mancano le proprietà: le impronte dei link le pubblica solo il giro del motore.')
  else
    try {
      lines.push(
        deps.kv.list(LINKS_KEY).includes(LINKS_KEY)
          ? `Cloudflare: risponde, e ${LINKS_KEY} c’è.`
          : `Cloudflare: risponde, ma ${LINKS_KEY} non c’è ancora: lo scrive il giro del motore.`,
      )
    } catch {
      lines.push('Cloudflare: non risponde. Controlla CF_ACCOUNT_ID, CF_KV_NAMESPACE_ID e CF_API_TOKEN.')
    }

  try {
    lines.push(`mail: oggi Google ne lascia mandare ancora ${deps.remainingMailQuota()}.`)
  } catch {
    lines.push('mail: Google non dice quante ne restano per oggi.')
  }

  // Lo stesso nonce due volte: la prima passa, la seconda no. Se passano tutte e due, la porta non riconosce le copie.
  try {
    const nonce = deps.randomKey()
    const first = deps.rememberNonce(nonce)
    const second = deps.rememberNonce(nonce)
    lines.push(
      first && !second
        ? 'memoria delle richieste: a posto.'
        : 'memoria delle richieste: non ricorda le richieste già viste: da guardare prima di aprire la porta.',
    )
  } catch {
    lines.push('memoria delle richieste: non risponde. Rilancia setupPorta fra un momento.')
  }

  try {
    deps.touchLock()
    lines.push('lucchetto: a posto.')
  } catch {
    lines.push('lucchetto: non si prende.')
  }

  let signature = ''
  try {
    signature = deps.hmacHex(ACTIONS_VECTOR.secret, signingInput(ACTIONS_VECTOR.request))
  } catch {
    // Resta vuota: non torna.
  }
  lines.push(
    signature === ACTIONS_VECTOR.signature
      ? 'firma: a posto.'
      : 'firma: non torna col vettore di prova. La porta rifiuterebbe ogni richiesta.',
  )
  return lines
}
