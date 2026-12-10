// Il Foglio «Bussola · soci» visto dal motore: l'anagrafica, i pagamenti, chi entra nell'area della segreteria e i
// due registri. È un file a parte dal Foglio contenuti (ADR 0002): chi modifica i contenuti non si dà l'accesso.
// Come in content.ts, le colonne si trovano per nome e il Foglio entra come `Workbook`.
import {
  DEFAULT_DUES_SETTINGS,
  isIban,
  normalizeEmail,
  type CalendarDate,
  type DuesSettings,
  type PaymentMethod,
  type PaymentStatus,
  type SiteDues,
} from '@bussola/condiviso'
import {
  ContentError,
  readAmount,
  readCalendarDate,
  text,
  type SheetSpec,
  type Table,
  type TableRow,
  type ToCalendarDate,
} from './content.ts'
import { readBankAmount } from './bank.ts'
import type { OfficeMember, OfficePayment } from './office-api.ts'
import type { BankLine } from './reconcile.ts'

const sheet = (name: string, columns: readonly string[], required: readonly string[] = columns): SheetSpec => ({
  name,
  columns,
  required,
})

/**
 * Da T9c: i motivi per cui la porta di servizio rifiuta una richiesta, nell'ordine in cui li guarda (door.ts). Sono
 * le colonne di «Rifiuti della porta»: nel Foglio in italiano, nel codice in inglese. Da T10 i controlli nel Foglio:
 * il socio che non entra, l'impegno non aperto, il gruppo che non c'è; e già quelli della seconda sessione di T10
 * («A che punto sono», «Ho consegnato», «Confermo la consegna»), così la scheda nasce intera la prima volta.
 */
export const DOOR_REFUSAL_WORDS = {
  noSecret: 'segreto mancante',
  shortSecret: 'segreto troppo corto',
  shape: 'forma',
  expired: 'scaduta',
  signature: 'firma',
  tooMany: 'troppe',
  repeated: 'ripetuta',
  content: 'contenuto',
  cannotEnter: 'socio che non entra',
  notOpen: 'impegno non aperto',
  noGroup: "gruppo che non c'è",
  notAssignee: "non è l'incaricato",
  notVerifier: 'non è chi verifica',
} as const
export type DoorRefusal = keyof typeof DOOR_REFUSAL_WORDS

/**
 * Le schede, nell'ordine in cui le crea `setupSoci`. Link personali e Invii arrivano con T9, Canali e Risposte pronte
 * con T5, Rifiuti della porta con T9c: stanno in fondo, come in un Foglio che c'era già.
 */
export const SOCI_SHEETS = {
  members: sheet(
    'Soci',
    ['numero', 'cognome', 'nome', 'mail', 'telefono', 'tipo', 'ammesso il', 'delibera', 'receduto il', 'note'],
    // Senza «ammesso il» ogni socio sembrerebbe nuovo, e dopo il 15/10 la quota passerebbe all'anno dopo.
    ['numero', 'cognome', 'nome', 'mail', 'ammesso il', 'receduto il'],
  ),
  payments: sheet('Pagamenti', [
    'id',
    'numero socio',
    "vale per l'anno",
    'importo',
    'data',
    'modo',
    'riferimento',
    'chi incassa',
    'registrato da',
    'account',
    'registrato il',
    'contanti ricevuti il',
    'stato',
    'motivo o nota',
    'chiave della registrazione',
  ]),
  access: sheet('Accessi', [
    'persona',
    'mail',
    'ruolo',
    "entra nell'area",
    'può registrare pagamenti',
    'può confermare pagamenti',
  ]),
  accessLog: sheet('Registro di Accessi', ['quando', 'chi', 'quali celle', 'valore prima', 'valore dopo']),
  /** Da T4: le righe della banca, incollate o importate dal CSV; «abbinato a» e «ignorato perché» li scrive il motore. */
  bank: sheet('Estratto conto', ['data', 'importo', 'causale', 'riferimento', 'abbinato a', 'ignorato perché']),
  privacyLog: sheet('Registro privacy', ['data', 'tipo', 'socio o fatto', 'cosa si è fatto', 'chiuso il'], []),
  settings: sheet('Impostazioni della segreteria', ['voce', 'valore', 'nota'], ['voce', 'valore']),
  /**
   * Da T9 (ADR 0003): un link personale per riga. Della chiave c'è solo l'impronta SHA-256; «ritirato il» lo scrive
   * solo «Ritira i link» (member-links.ts).
   */
  links: sheet('Link personali', ['impronta', 'numero socio', 'creato il', 'scade il', 'ritirato il']),
  /** Da T9: ciò che la segreteria manda a un socio. T9 scrive solo le righe «link»; gli altri tipi li usa T5. */
  dispatch: sheet('Invii', ['numero socio', 'tipo', 'anno o assemblea', 'canale', 'mandato il', 'da']),
  /**
   * Da T5, per «Messaggi»: chi segue ogni canale da cui arrivano i messaggi. Senza colonne obbligatorie: la pagina non
   * si ferma mai per questa scheda, e una cella che manca si legge vuota.
   */
  channels: sheet('Canali', ['canale', 'persona', 'sostituto'], []),
  /** Da T5: una riga per tasto di «Messaggi», col testo da copiare e, per gli altri, a chi passare e come. */
  answers: sheet('Risposte pronte', ['tasto', 'testo', 'a chi passare', 'come'], []),
  /**
   * Da T9c: le richieste che la porta di servizio rifiuta, una riga per giorno e una colonna per motivo. Le scrive la
   * porta (door-refusals.ts), al più una volta al minuto, e le legge «Salute». Della richiesta niente: né la mail, né
   * il nonce, né da dove arriva.
   */
  doorRefusals: sheet('Rifiuti della porta', ['giorno', ...Object.values(DOOR_REFUSAL_WORDS), 'scritto alle']),
} as const

/** Le parole delle celle: nel Foglio si scrive in italiano, nel codice in inglese (glossario). */
export const PAYMENT_METHOD_WORDS = { transfer: 'bonifico', cash: 'contanti', register: 'libro soci' } as const
export const PAYMENT_STATUS_WORDS = {
  recorded: 'registrato',
  pendingTreasurer: 'in attesa del tesoriere',
  cancelled: 'annullato',
} as const
export const MEMBER_TYPE_WORDS = { producer: 'professionista', supporter: 'sostenitore' } as const
export const ACCESS_ROLES = ['segretario', 'segreteria part-time', 'tesoriere'] as const
/**
 * L'indirizzo della segreteria di RAMI. Il motore gira con l'account della Bussola (ADR 0004): le mail ai soci hanno
 * qui il «rispondi a», e il controllo delle condivisioni lo ammette come il proprietario.
 */
export const OFFICE_ADDRESS = 'segreteria@retemicrofarm.it'
export type AccessRole = (typeof ACCESS_ROLES)[number]
export const PRIVACY_KINDS = ['richiesta', 'violazione'] as const
/** Le parole di «Invii»: il tipo e il canale. */
export const DISPATCH_KIND_WORDS = {
  reminder: 'sollecito',
  notice: 'convocazione',
  message: 'comunicazione',
  link: 'link',
} as const
export const DISPATCH_CHANNEL_WORDS = { mail: 'mail', whatsapp: 'WhatsApp' } as const
/**
 * Il «da» delle righe di «Invii» scritte dalla porta di servizio, quando un socio chiede il link dal sito (T9): lì non
 * c'è una persona della segreteria. I limiti della porta e «Mail del giorno» contano queste righe.
 */
export const DOOR_SENDER = 'sito'

/** Le voci di «Impostazioni della segreteria», con il valore di partenza che scrive `setupSoci`. */
export const OFFICE_SETTINGS = {
  yearSwitchDay: { voce: 'giorno di cambio anno', partenza: '15/10' },
  newMemberOnly: {
    voce: 'la regola di ottobre vale anche per chi rinnova in ritardo',
    partenza: 'no',
  },
  graceUntil: { voce: 'fine della grazia', partenza: '31/3' },
  amount: { voce: 'importo della quota', partenza: 30 },
  iban: { voce: 'IBAN', partenza: '' },
  reason: { voce: 'causale', partenza: 'tesseramento socio <anno> n. <numero>' },
  cashReceipt: { voce: 'per i contanti, la mail fa da ricevuta', partenza: 'sì' },
  instructions: { voce: 'link alle Istruzioni della segreteria', partenza: '' },
  /** Si ripete, una riga per voce fissa: la mail nel valore, il motivo nella nota. */
  reader: { voce: 'legge il Foglio soci', partenza: '' },
} as const

/** Le righe di partenza di «Canali», che `setupSoci` scrive quando crea la scheda: i nomi li mette la segreteria. */
export const CHANNELS_START = [
  { canale: 'Mail della segreteria', persona: '', sostituto: '' },
  { canale: 'Instagram', persona: '', sostituto: '' },
  { canale: 'PEC', persona: '', sostituto: '' },
] as const

/**
 * I cinque tasti di «Messaggi», in quest'ordine, con le righe di partenza di «Risposte pronte» che scrive `setupSoci`
 * (i testi del designer, docs/design/flussi-critici.md). `ready`: la risposta pronta, da copiare; `pass`: a chi
 * passare il messaggio, come, e il testo da rispondere subito. La segreteria li cambia poi nella scheda. I link stanno
 * su una riga loro, senza punto attaccato.
 */
export const ANSWER_BUTTONS = [
  {
    tasto: 'Iscrizione',
    kind: 'ready',
    testo: [
      'Ciao, grazie di averci scritto e del tuo interesse per RAMI.',
      'Per iscriverti trovi tutto sul nostro sito:\nhttps://www.retemicrofarm.it/\n' +
        'Ti servono nome, cognome, residenza, data e luogo di nascita, codice fiscale, telefono e mail, e ' +
        "l'accettazione dello Statuto e della Carta dei Valori. Il Direttivo valuta la domanda e ti risponde.",
      "La quota è di 30 € all'anno, da pagare con bonifico. Se ti iscrivi dal 15 ottobre in poi, l'iscrizione vale " +
        "anche per l'anno dopo.",
      'Se hai dubbi, rispondi a questo messaggio.\nLa segreteria di RAMI',
    ].join('\n\n'),
    'a chi passare': '',
    come: '',
  },
  {
    tasto: 'Informazioni',
    kind: 'ready',
    testo: [
      'Ciao, grazie di averci scritto.',
      "RAMI, Rete Agroecologica Microfarm Italia, è un'associazione di promozione sociale: una rete nazionale di " +
        'microaziende agroecologiche, con webinar, corsi pratici e raduni.',
      'Sul sito trovi chi siamo e come funzioniamo:\nhttps://www.retemicrofarm.it/\n' +
        'I webinar registrati sono sul nostro canale YouTube:\nhttps://www.youtube.com/@ReteMicrofarm\n' +
        'Su Instagram siamo @retemicrofarm.',
      'Se cerchi altro, scrivici cosa ti serve: ti rispondiamo noi.\nLa segreteria di RAMI',
    ].join('\n\n'),
    'a chi passare': '',
    come: '',
  },
  {
    tasto: 'Collaborazioni',
    kind: 'pass',
    testo:
      'Ciao, grazie della tua proposta. La giriamo alle persone di RAMI che curano le relazioni con altre realtà: ti ' +
      'risponde una di loro. Se vuoi, intanto mandaci qualche dettaglio: chi sei, cosa proponi e cosa ti aspetti da ' +
      'noi. La segreteria di RAMI',
    'a chi passare': 'Il gruppo Pubbliche Relazioni (da confermare)',
    come: 'Copia il messaggio e mandalo al rappresentante del gruppo, per mail o su WhatsApp.',
  },
  {
    tasto: 'Stampa',
    kind: 'pass',
    testo:
      "Ciao, grazie dell'interesse per RAMI. Passiamo la tua richiesta alle persone che curano la comunicazione: ti " +
      'risponde una di loro. Per rispondere prima, scrivici per quale testata, cosa ti serve e per quando. La ' +
      'segreteria di RAMI',
    'a chi passare': 'Il gruppo Comunicazione (da confermare)',
    come: 'Copia il messaggio e mandalo al rappresentante del gruppo, per mail o su WhatsApp.',
  },
  {
    tasto: 'Coordinamento o GdL',
    kind: 'pass',
    testo:
      'Ciao, grazie del messaggio. Riguarda il lavoro di un gruppo o del Coordinamento, quindi lo passiamo a chi se ne ' +
      'occupa: ti risponde una persona del gruppo. La segreteria di RAMI',
    'a chi passare':
      'Il rappresentante del gruppo di cui parla il messaggio. Se riguarda il Coordinamento, il Coordinamento.',
    come:
      'Copia il messaggio e mandalo al rappresentante, interno o esterno (i nomi sono in «Gruppi», nella Bussola). Per ' +
      'il Coordinamento, scrivi nella chat del Coordinamento.',
  },
] as const satisfies readonly {
  tasto: string
  kind: 'ready' | 'pass'
  testo: string
  'a chi passare': string
  come: string
}[]

// I lettori del Foglio soci. Le regole delle quote stanno in `dues` (condiviso): qui solo come si leggono le celle.
// Una cella che non si legge ferma tutto con un `ContentError` che dice scheda, riga e come scriverla: meglio
// fermarsi che contare male le quote.

const normalize = (value: string) => value.trim().toLowerCase()
const where = (table: Table, row: TableRow) => `«${table.spec.name}», riga ${row.index + 1}`

/** Il numero socio da scrivere: un numero se è fatto di cifre, come nella scheda Soci. */
export const memberCell = (number: string): string | number => (/^[1-9]\d*$/.test(number) ? Number(number) : number)

/** «sì», «si», «x» e vero (la casella di Google) valgono sì; tutto il resto no. */
export function isYes(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  return typeof value === 'string' && ['sì', 'si', 'x'].includes(normalize(value))
}

export type AccessRow = {
  index: number
  person: string
  /** Senza maiuscole e spazi, come `normalizeEmail`. */
  email: string
  /** Vuoto se la cella non dice uno dei tre ruoli. */
  role: AccessRole | ''
  enters: boolean
  canRecord: boolean
  canConfirm: boolean
}

export function readAccess(table: Table): AccessRow[] {
  return table.rows.map((row) => {
    const role = normalize(text(row.get('ruolo')))
    return {
      index: row.index,
      person: text(row.get('persona')),
      email: normalizeEmail(text(row.get('mail'))),
      role: ACCESS_ROLES.find((known) => known === role) ?? '',
      enters: isYes(row.get("entra nell'area")),
      canRecord: isYes(row.get('può registrare pagamenti')),
      canConfirm: isYes(row.get('può confermare pagamenti')),
    }
  })
}

const MONTHS = [
  'gennaio',
  'febbraio',
  'marzo',
  'aprile',
  'maggio',
  'giugno',
  'luglio',
  'agosto',
  'settembre',
  'ottobre',
  'novembre',
  'dicembre',
]
/** I giorni di ogni mese, col 29 febbraio: il giorno vale per tutti gli anni. */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** Un giorno dell'anno, «MM-GG»: da «15/10», «15/10/2026», «15 ottobre» o da una data di Google. Null se non vale. */
export function readDayMonth(value: unknown, toCalendarDate: ToCalendarDate): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : toCalendarDate(value).slice(5)
  if (typeof value !== 'string') return null
  const written = normalize(value)
  const numeric = /^(\d{1,2})\/(\d{1,2})(?:\/\d{4})?$/.exec(written)
  const named = /^(\d{1,2})\s+([a-z]+)$/.exec(written)
  const day = Number(numeric?.[1] ?? named?.[1])
  const month = numeric ? Number(numeric[2]) : named ? MONTHS.indexOf(named[2] ?? '') + 1 : 0
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= (MONTH_DAYS[month - 1] ?? 0))) return null
  return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export type OfficeSettings = {
  dues: DuesSettings
  /** «per i contanti, la mail fa da ricevuta». */
  cashReceipt: boolean
  /** Come è scritto, senza spazi e in maiuscolo; vuoto se manca. Se è un IBAN lo dice `siteDues`. */
  iban: string
  instructionsUrl: string
  /** Le voci fisse dell'elenco di chi legge il Foglio soci, senza maiuscole e spazi. */
  readers: string[]
}

const isBlank = (value: unknown) => value === '' || value === null || value === undefined

export function readOfficeSettings(table: Table, toCalendarDate: ToCalendarDate): OfficeSettings {
  const rows = (setting: { voce: string }) =>
    table.rows.filter((row) => normalize(text(row.get('voce'))) === normalize(setting.voce))
  /** Il valore della prima riga della voce; undefined se la voce manca o è vuota: vale la partenza. */
  const value = (setting: { voce: string }) => {
    const found = rows(setting)[0]?.get('valore')
    return isBlank(found) ? undefined : found
  }
  const wrong = (setting: { voce: string }, how: string): never => {
    const shown = text(value(setting))
    throw new ContentError(`«${table.spec.name}»: «${setting.voce}» vale «${shown}». ${how}`)
  }
  const day = (setting: { voce: string; partenza: string }) => {
    const found = value(setting)
    const read = readDayMonth(found ?? setting.partenza, toCalendarDate)
    return read ?? wrong(setting, `Scrivi giorno e mese, per esempio ${setting.partenza}.`)
  }
  const yesNo = (setting: { voce: string; partenza: string }) => {
    const found = value(setting) ?? setting.partenza
    if (isYes(found)) return true
    if (found === false || (typeof found === 'string' && normalize(found) === 'no')) return false
    return wrong(setting, 'Scrivi sì o no.')
  }

  const amount = readAmount(value(OFFICE_SETTINGS.amount) ?? OFFICE_SETTINGS.amount.partenza)
  if (!amount) wrong(OFFICE_SETTINGS.amount, 'Scrivi l’importo in euro, per esempio 30.')

  const instructionsUrl = text(value(OFFICE_SETTINGS.instructions))
  if (instructionsUrl && !/^https:\/\/\S+$/.test(instructionsUrl))
    wrong(OFFICE_SETTINGS.instructions, 'Scrivi l’indirizzo del documento, che comincia con https://.')

  const readers: string[] = []
  for (const row of rows(OFFICE_SETTINGS.reader)) {
    const email = normalizeEmail(text(row.get('valore')))
    if (!email) continue
    if (!/^[^\s@]+@[^\s@]+$/.test(email))
      throw new ContentError(
        `${where(table, row)}: «${OFFICE_SETTINGS.reader.voce}» vale «${email}». Scrivi una mail, una per riga.`,
      )
    readers.push(email)
  }

  return {
    dues: {
      yearSwitchDay: day(OFFICE_SETTINGS.yearSwitchDay),
      // La voce dice «vale anche per chi rinnova in ritardo»: sì vuol dire che non vale solo per i nuovi soci.
      newMemberOnly: !yesNo(OFFICE_SETTINGS.newMemberOnly),
      graceUntil: day(OFFICE_SETTINGS.graceUntil),
      amount: amount ?? DEFAULT_DUES_SETTINGS.amount,
    },
    cashReceipt: yesNo(OFFICE_SETTINGS.cashReceipt),
    iban: text(value(OFFICE_SETTINGS.iban)).replace(/\s+/g, '').toUpperCase(),
    instructionsUrl,
    readers,
  }
}

/**
 * Come si paga la quota, per l'istantanea del sito (T9): l'importo e l'IBAN. Senza IBAN, o con una voce che non lo è,
 * niente: «La tua quota non risulta» resta senza «Come pagare», e la segreteria non si ferma per un refuso.
 */
export const siteDues = (settings: OfficeSettings): SiteDues | null =>
  isIban(settings.iban) ? { amount: settings.dues.amount, iban: settings.iban } : null

/** Una data della riga: vuota se la cella è vuota, ferma tutto se non si legge. */
function rowDate(table: Table, row: TableRow, column: string, toCalendarDate: ToCalendarDate): CalendarDate | '' {
  const value = readCalendarDate(row.get(column), toCalendarDate)
  if (value === undefined)
    throw new ContentError(
      `${where(table, row)}: la data «${text(row.get(column))}» in «${column}» non la leggo. Scrivila come 16/10/2026.`,
    )
  return value ?? ''
}

export type MemberRow = Omit<OfficeMember, 'status' | 'payments'> & {
  index: number
  /** La «delibera» di ammissione, per il libro soci nel Drive. */
  resolution: string
}

const MEMBER_TYPES: Record<string, OfficeMember['type']> = {
  [MEMBER_TYPE_WORDS.producer]: 'producer',
  [MEMBER_TYPE_WORDS.supporter]: 'supporter',
}

export function readMembers(table: Table, toCalendarDate: ToCalendarDate): MemberRow[] {
  const members: MemberRow[] = []
  const firstRow = new Map<string, number>()
  for (const row of table.rows) {
    const number = text(row.get('numero'))
    if (!number) throw new ContentError(`${where(table, row)}: manca il numero del socio.`)
    const first = firstRow.get(number)
    if (first !== undefined)
      throw new ContentError(`${where(table, row)}: il numero ${number} c’è già alla riga ${first + 1}.`)
    firstRow.set(number, row.index)
    members.push({
      index: row.index,
      number,
      lastName: text(row.get('cognome')),
      firstName: text(row.get('nome')),
      email: normalizeEmail(text(row.get('mail'))),
      phone: text(row.get('telefono')),
      type: MEMBER_TYPES[normalize(text(row.get('tipo')))] ?? '',
      admittedOn: rowDate(table, row, 'ammesso il', toCalendarDate),
      resolution: text(row.get('delibera')),
      leftOn: rowDate(table, row, 'receduto il', toCalendarDate),
    })
  }
  return members
}

export type PaymentRow = OfficePayment & {
  index: number
  /** L'account di Google con cui è stato registrato. */
  account: string
  cashReceivedOn: CalendarDate | ''
  /** La «chiave della registrazione»: uno per schermo, contro la doppia registrazione. */
  requestKey: string
}

const METHODS = Object.fromEntries(Object.entries(PAYMENT_METHOD_WORDS).map(([code, word]) => [word, code])) as Record<
  string,
  PaymentMethod
>
const STATUSES = Object.fromEntries(Object.entries(PAYMENT_STATUS_WORDS).map(([code, word]) => [word, code])) as Record<
  string,
  PaymentStatus
>

export const paymentMethodCell = (method: PaymentMethod): string => PAYMENT_METHOD_WORDS[method]
export const paymentStatusCell = (status: PaymentStatus): string => {
  const words: Record<PaymentStatus, string> = PAYMENT_STATUS_WORDS
  return words[status]
}

/** Un anno intero, da numero o da testo: «2027». */
export function readYear(value: unknown): number | null {
  const year = typeof value === 'number' ? value : /^\d{4}$/.test(text(value)) ? Number(text(value)) : NaN
  return Number.isInteger(year) ? year : null
}

export function readPayments(table: Table, toCalendarDate: ToCalendarDate): PaymentRow[] {
  // Una riga copiata a mano farebbe due pagamenti con lo stesso id: annullare e cambiare l'anno toccherebbero il primo.
  const firstRow = new Map<string, number>()
  return table.rows.map((row) => {
    const stop = (message: string): never => {
      throw new ContentError(`${where(table, row)}: ${message}`)
    }
    const id = text(row.get('id'))
    const first = id ? firstRow.get(id) : undefined
    if (first !== undefined) stop(`il numero ${id} c’è già alla riga ${first + 1}.`)
    if (id) firstRow.set(id, row.index)
    const year = readYear(row.get("vale per l'anno"))
    const validYear = year ?? stop(`l’anno «${text(row.get("vale per l'anno"))}» in «vale per l'anno» non lo leggo.`)
    const amount = readAmount(row.get('importo'))
    if (amount === undefined) stop(`l’importo «${text(row.get('importo'))}» non lo leggo. Scrivilo come 30.`)
    const methodWord = normalize(text(row.get('modo')))
    const method =
      METHODS[methodWord] ??
      stop(`il modo «${text(row.get('modo'))}» non lo conosco: scrivi bonifico, contanti o libro soci.`)
    const statusWord = normalize(text(row.get('stato')))
    return {
      index: row.index,
      id,
      memberNumber: text(row.get('numero socio')),
      validYear,
      amount: amount ?? 0,
      date: rowDate(table, row, 'data', toCalendarDate),
      method,
      reference: text(row.get('riferimento')),
      collectedBy: text(row.get('chi incassa')),
      recordedBy: text(row.get('registrato da')),
      account: normalizeEmail(text(row.get('account'))),
      recordedOn: rowDate(table, row, 'registrato il', toCalendarDate),
      cashReceivedOn: rowDate(table, row, 'contanti ricevuti il', toCalendarDate),
      // Vuoto vale registrato; una parola sconosciuta non conta, come «in attesa»: nessuno è in regola per un refuso.
      status: statusWord ? (STATUSES[statusWord] ?? 'pendingTreasurer') : 'recorded',
      note: text(row.get('motivo o nota')),
      requestKey: text(row.get('chiave della registrazione')),
    }
  })
}

/**
 * Le righe di «Estratto conto», senza fermarsi: una data o un importo che non si leggono restano vuoti, e
 * l'abbinamento dice il perché. Una riga vuota di data, importo, causale e riferimento non c'è.
 */
export function readBankLines(table: Table, toCalendarDate: ToCalendarDate): BankLine[] {
  const lines: BankLine[] = []
  for (const row of table.rows) {
    const date = readCalendarDate(row.get('data'), toCalendarDate)
    const amountCell = row.get('importo')
    const amount = typeof amountCell === 'number' ? amountCell : readBankAmount(text(amountCell))
    const line: BankLine = {
      index: row.index,
      date: date || '',
      amount: Number.isFinite(amount) ? amount : null,
      reason: text(row.get('causale')),
      reference: text(row.get('riferimento')),
      matchedTo: text(row.get('abbinato a')),
      ignoredWhy: text(row.get('ignorato perché')),
    }
    if (line.date || line.amount !== null || line.reason || line.reference) lines.push(line)
  }
  return lines
}

/**
 * Una riga di «Invii». «mandato il» è null se non è un'ora: la riga non conta in nessun limite. Tipo e canale sono
 * senza maiuscole; «anno o assemblea» (`ref`) come è scritto.
 */
export type DispatchRow = {
  memberNumber: string
  kind: string
  ref: string
  channel: string
  sentAt: Date | null
  sender: string
}

/**
 * Le righe di «Invii», senza fermarsi: le legge la porta per i suoi limiti, il giro per «Mail del giorno» e, da T5,
 * «Scrivi ai soci» per riprendere un invio e per l'invio dello stesso tipo nella settimana.
 */
export function readDispatch(table: Table): DispatchRow[] {
  return table.rows.map((row) => {
    const sentAt = row.get('mandato il')
    return {
      memberNumber: text(row.get('numero socio')),
      kind: normalize(text(row.get('tipo'))),
      ref: text(row.get('anno o assemblea')),
      channel: normalize(text(row.get('canale'))),
      sentAt: sentAt instanceof Date && !Number.isNaN(sentAt.getTime()) ? sentAt : null,
      sender: text(row.get('da')),
    }
  })
}

/** Le righe di «Canali» con un canale scritto. */
export function readChannels(table: Table): { channel: string; person: string; substitute: string }[] {
  return table.rows
    .map((row) => ({
      channel: text(row.get('canale')),
      person: text(row.get('persona')),
      substitute: text(row.get('sostituto')),
    }))
    .filter((row) => row.channel)
}

export type ReadyAnswer = {
  button: string
  kind: 'ready' | 'pass'
  /** False se la scheda non ha la riga del tasto: la pagina lo dice, e i testi sono vuoti. */
  found: boolean
  text: string
  passTo: string
  how: string
}

/** Sempre i cinque tasti, nel loro ordine: per ognuno la prima riga col suo nome, senza badare a maiuscole e spazi. */
export function readAnswers(table: Table): ReadyAnswer[] {
  return ANSWER_BUTTONS.map(({ tasto, kind }) => {
    const row = table.rows.find((candidate) => normalize(text(candidate.get('tasto'))) === normalize(tasto))
    return {
      button: tasto,
      kind,
      found: row !== undefined,
      text: row ? text(row.get('testo')) : '',
      passTo: row ? text(row.get('a chi passare')) : '',
      how: row ? text(row.get('come')) : '',
    }
  })
}
