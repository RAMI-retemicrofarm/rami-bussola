// I link personali dei soci (ADR 0003, T9), visti dal motore: la chiave, la scheda «Link personali» del Foglio soci,
// «Ritira i link» e le due istantanee che la vetrina legge per far entrare un socio senza averne l'anagrafica,
// l'elenco degli ingressi (`v1/ingressi.json`) e le impronte dei link (`v1/link.json`). Nel Foglio e in KV c'è solo
// l'impronta SHA-256 della chiave: la chiave in chiaro esiste nel testo della mail o del messaggio, e in nessun
// registro. Fino a quando entra un socio lo dice `entryUntil` (condiviso). Tutto entra come parametro.
import {
  ENTRY_KEY,
  entryUntil,
  isFingerprint,
  isLinkKey,
  LINKS_KEY,
  type CalendarDate,
  type DuesPayment,
  type EntrySnapshot,
  type LinksSnapshot,
} from '@bussola/condiviso'
import { readCalendarDate, rowValues, text, type Table, type ToCalendarDate, type Workbook } from './content.ts'
import { memberLink } from './link-messages.ts'
import { DISPATCH_CHANNEL_WORDS, DISPATCH_KIND_WORDS, memberCell, type MemberRow } from './members.ts'
import { publish, type PublishDeps, type PublishResult, type PublishState } from './publish.ts'
import { findViolations, type Shape } from './snapshots.ts'

/** Un link vale al più 24 mesi dalla creazione. */
export const LINK_MONTHS = 24
/** Un socio ha al più tre link attivi: il quarto fa smettere il più vecchio. */
export const ACTIVE_LINKS = 3
/** L'«impronta» della riga segnaposto di un ritiro senza link da ritirare: non è un'impronta, e chi legge la salta. */
export const RETIRED_MARK = 'ritiro'

/**
 * Una chiave nuova: le prime 32 cifre dello SHA-256 di due estrazioni. Un'estrazione è un UUID v4, 122 bit: due
 * insieme passano i 128 bit che restano dopo il taglio.
 */
export function newLinkKey(random: () => string, sha256Hex: (text: string) => string): string {
  return sha256Hex(random() + random()).slice(0, 32)
}

/** Una riga di «Link personali». */
export type LinkRow = {
  index: number
  /** Come è scritta: nella riga segnaposto di un ritiro non è un'impronta. */
  fingerprint: string
  memberNumber: string
  /** L'ora della creazione; null se non si legge: il link conta come il più vecchio. */
  createdAt: Date | null
  /** Vuota se manca o non si legge: il link non vale. */
  expiresOn: CalendarDate | ''
  /** «ritirato il» non è vuoto, anche se non è una data: il link è spento. */
  retired: boolean
  retiredAt: Date | null
}

const instant = (value: unknown): Date | null =>
  value instanceof Date && !Number.isNaN(value.getTime()) ? value : null

export function readLinks(table: Table, toCalendarDate: ToCalendarDate): LinkRow[] {
  return table.rows.map((row) => ({
    index: row.index,
    fingerprint: text(row.get('impronta')),
    memberNumber: text(row.get('numero socio')),
    createdAt: instant(row.get('creato il')),
    expiresOn: readCalendarDate(row.get('scade il'), toCalendarDate) || '',
    retired: text(row.get('ritirato il')) !== '',
    retiredAt: instant(row.get('ritirato il')),
  }))
}

/**
 * I link con cui un socio entra oggi: non ritirati, non scaduti, i tre più recenti. Il più vecchio di quattro smette
 * di valere senza che nessuno scriva niente: «ritirato il» lo scrive solo «Ritira i link».
 */
export function activeLinks(links: readonly LinkRow[], memberNumber: string, today: CalendarDate): LinkRow[] {
  return links
    .filter(
      (link) =>
        link.memberNumber === memberNumber &&
        isFingerprint(link.fingerprint) &&
        !link.retired &&
        link.expiresOn !== '' &&
        link.expiresOn >= today,
    )
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) || b.index - a.index)
    .slice(0, ACTIVE_LINKS)
}

/**
 * La versione dei link di un socio: i secondi dell'ultimo «ritirato il» fra le sue righe, 0 se non ce n'è. Il
 * telefono che si ricorda una versione di prima non entra più. Il ritiro scrive un'ora intera in secondi, e qui si
 * arrotonda: un'ora riletta dal Foglio con un millisecondo in meno dà la stessa versione.
 */
export function linkVersion(links: readonly LinkRow[], memberNumber: string): number {
  let version = 0
  for (const link of links)
    if (link.memberNumber === memberNumber && link.retiredAt)
      version = Math.max(version, Math.round(link.retiredAt.getTime() / 1000))
  return version
}

/** Lo stesso giorno, 24 mesi dopo; dal 29 febbraio, l'ultimo di febbraio. */
function expiryOf(createdOn: CalendarDate): CalendarDate {
  const [year = 0, month = 1, day = 1] = createdOn.split('-').map(Number)
  const target = month - 1 + LINK_MONTHS
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, target, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

/** Le celle della riga di un link nuovo. Della chiave resta solo l'impronta. */
export function newLinkCells(input: {
  key: string
  memberNumber: string
  now: Date
  today: CalendarDate
  sha256Hex: (text: string) => string
}): Record<string, unknown> {
  return {
    impronta: input.sha256Hex(input.key),
    'numero socio': memberCell(input.memberNumber),
    'creato il': input.now,
    'scade il': expiryOf(input.today),
    'ritirato il': '',
  }
}

/** Ciò che serve per creare un link: il Foglio soci, l'ora, il giorno di Roma, le impronte e le estrazioni. */
export type NewLinksDeps = {
  workbook: Workbook
  now: Date
  today: CalendarDate
  sha256Hex: (text: string) => string
  /** Un UUID senza trattini (122 bit): ne servono due per chiave. */
  randomKey: () => string
}

/** La riga di «Invii» che accompagna un link: il canale e chi l'ha mandato (una persona della segreteria, o il sito). */
export type LinkDispatch = { table: Table; channel: keyof typeof DISPATCH_CHANNEL_WORDS; sender: string }

/**
 * Il cuore della creazione dei link, lo stesso per «Manda il link» e per WhatsApp (office.ts), per la ricevuta e per
 * la porta dei soci (door.ts): una chiave per socio, la consegna dei link, poi per ognuno la riga in «Link personali»,
 * con la sola impronta, e, se c'è `dispatch`, quella in «Invii», tutte con la stessa ora. Se la consegna non riesce non
 * resta niente: un link che nessuno ha ricevuto toglierebbe il posto a uno dei tre che valgono. Chi chiama tiene il
 * lucchetto. Restituisce i link, nell'ordine dei soci, o null.
 */
export function createLinks(
  deps: NewLinksDeps,
  links: Table,
  memberNumbers: readonly string[],
  dispatch: LinkDispatch | null,
  deliver: (urls: string[]) => boolean,
): string[] | null {
  const { workbook, now, today, sha256Hex } = deps
  const keys = memberNumbers.map(() => newLinkKey(deps.randomKey, sha256Hex))
  const urls = keys.map(memberLink)
  if (!deliver(urls)) return null
  memberNumbers.forEach((memberNumber, i) => {
    const key = keys[i] ?? ''
    workbook.appendRow(links.spec.name, rowValues(links, newLinkCells({ key, memberNumber, now, today, sha256Hex })))
    if (dispatch)
      workbook.appendRow(
        dispatch.table.spec.name,
        rowValues(dispatch.table, {
          'numero socio': memberCell(memberNumber),
          tipo: DISPATCH_KIND_WORDS.link,
          canale: DISPATCH_CHANNEL_WORDS[dispatch.channel],
          'mandato il': now,
          da: dispatch.sender,
        }),
      )
  })
  return urls
}

/**
 * «Ritira i link» di un socio: `rows` sono le righe non ritirate, su cui scrivere «ritirato il» con `at`. Se non ce
 * n'è nessuna, `placeholder` è la riga segnaposto da aggiungere, così la versione cambia comunque e il telefono che
 * si ricordava non entra più.
 */
export function retireLinks(
  links: readonly LinkRow[],
  memberNumber: string,
  now: Date,
): { at: Date; rows: number[]; placeholder: Record<string, unknown> | null } {
  const at = new Date(Math.floor(now.getTime() / 1000) * 1000)
  const rows = links.filter((link) => link.memberNumber === memberNumber && !link.retired).map((link) => link.index)
  const placeholder = rows.length
    ? null
    : {
        impronta: RETIRED_MARK,
        'numero socio': memberCell(memberNumber),
        'creato il': at,
        'scade il': '',
        'ritirato il': at,
      }
  return { at, rows, placeholder }
}

export type EntryContent = Omit<EntrySnapshot, 'publishedAt'>
export type LinksContent = Omit<LinksSnapshot, 'publishedAt'>

/** Ciò che serve dal Foglio soci per dire chi entra: i soci, i pagamenti, la fine della grazia e i link. */
export type EntranceSheets = {
  members: readonly Pick<MemberRow, 'number' | 'leftOn'>[]
  payments: readonly DuesPayment[]
  /** «MM-GG», dalle Impostazioni della segreteria. */
  graceUntil: string
  links: readonly LinkRow[]
}

const isNumber = (value: string) => /^\d+$/.test(value)
/** In ordine di numero: 9 prima di 34; i numeri che non sono cifre in fondo, in ordine di testo. */
const byNumber = (a: string, b: string) =>
  isNumber(a) && isNumber(b)
    ? Number(a) - Number(b)
    : isNumber(a) !== isNumber(b)
      ? isNumber(a)
        ? -1
        : 1
      : a < b
        ? -1
        : a > b
          ? 1
          : 0

/**
 * Ciò che serve alle sole impronte: i soci e i link. Pagamenti e grazia possono esserci (chi ha già tutto il Foglio li
 * passa), ma non contano: un link vale anche per chi non è in regola.
 */
export type LinksSheets = Pick<EntranceSheets, 'members' | 'links'> & Partial<EntranceSheets>

/** L'elenco degli ingressi: chi può entrare oggi, fino a quando, e la versione dei suoi link. */
export function buildEntrySnapshot(sheets: EntranceSheets, today: CalendarDate): EntryContent {
  const members = sheets.members.flatMap((member) => {
    const own = sheets.payments.filter((payment) => payment.memberNumber === member.number)
    const until = entryUntil(member.leftOn, own, today, sheets.graceUntil)
    return until ? [{ memberNumber: member.number, until, linkVersion: linkVersion(sheets.links, member.number) }] : []
  })
  return { version: 1, members: members.sort((a, b) => byNumber(a.memberNumber, b.memberNumber)) }
}

/**
 * Le impronte dei link: i link attivi dei soci non receduti, anche di chi non è in regola, perché la vetrina possa
 * dire «La tua quota non risulta» col numero del socio. In ordine di impronta: l'ordine non dice chi l'ha avuto prima.
 * Ogni impronta porta la versione dei link del suo socio, la stessa dell'elenco degli ingressi: le due istantanee
 * stanno in due chiavi, e la vetrina fa entrare solo quando le due versioni coincidono.
 */
export function buildLinksSnapshot(sheets: LinksSheets, today: CalendarDate): LinksContent {
  const links = sheets.members
    .filter((member) => !(member.leftOn && member.leftOn <= today))
    .flatMap((member) => {
      const version = linkVersion(sheets.links, member.number)
      return activeLinks(sheets.links, member.number, today).map((link) => ({
        fingerprint: link.fingerprint,
        memberNumber: member.number,
        expiresOn: link.expiresOn as CalendarDate,
        linkVersion: version,
      }))
    })
  return { version: 1, links: links.sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : 1)) }
}

/** La lista ammessa dell'elenco degli ingressi: numeri soci, fino a quando entrano, versione dei link. Nient'altro. */
export const ENTRY_SHAPE: Shape = {
  version: 'number',
  publishedAt: 'instant',
  members: [{ memberNumber: 'id', until: 'date', linkVersion: 'number' }],
}

/** La lista ammessa delle impronte dei link: impronte, numeri soci, scadenze, versione dei link. Nient'altro. */
export const LINKS_SHAPE: Shape = {
  version: 'number',
  publishedAt: 'instant',
  links: [{ fingerprint: 'fingerprint', memberNumber: 'id', expiresOn: 'date', linkVersion: 'number' }],
}

/** Ciò che la forma «id» non vede: una chiave in chiaro passerebbe per un numero socio. */
function keysAsNumbers(rows: unknown, path: string): string[] {
  if (!Array.isArray(rows)) return []
  return rows.flatMap((row: unknown, i) =>
    isLinkKey((row as { memberNumber?: unknown } | null)?.memberNumber)
      ? [`${path}[${i}].memberNumber: è una chiave, non un numero socio`]
      : [],
  )
}

export function findEntryViolations(snapshot: Record<string, unknown>): string[] {
  return [...findViolations(snapshot, ENTRY_SHAPE), ...keysAsNumbers(snapshot.members, 'members')]
}

export function findLinksViolations(snapshot: Record<string, unknown>): string[] {
  return [...findViolations(snapshot, LINKS_SHAPE), ...keysAsNumbers(snapshot.links, 'links')]
}

/** Com'è andata una delle due: le violazioni che l'hanno fermata, oppure l'esito della scrittura. */
export type EntranceOutcome = { violations: string[]; result?: PublishResult }
export type EntrancePublication = { entry: EntranceOutcome; links: EntranceOutcome }

/** Una delle due istantanee: prima la sua lista ammessa, che la ferma da sola, poi la scrittura se è cambiata. */
function publishOne(
  deps: PublishDeps,
  key: string,
  content: EntryContent | LinksContent,
  find: (snapshot: Record<string, unknown>) => string[],
): EntranceOutcome {
  const violations = find({ ...content, publishedAt: deps.now.toISOString() })
  if (violations.length) return { violations }
  return { violations, result: publish([{ key, content }], deps)[0] ?? { key, status: 'unchanged' } }
}

/**
 * Uno stato che prima di scrivere dimentica: toglie il ricordo dell'ultima versione scritta e dice di non averne, così
 * `publish` scrive anche ciò che è uguale. Il ricordo si toglie davvero, non per finta: se Cloudflare non risponde, o
 * il giro si ferma a metà, la volta dopo si riprova anche senza `rewriteLinks`, finché la scrittura non riesce.
 */
const forgetting = (state: PublishState): PublishState => ({
  get: (name) => {
    state.set(name, '')
    return null
  },
  set: (name, value) => state.set(name, value),
})

/**
 * Pubblica l'elenco degli ingressi e le impronte dei link, come le altre istantanee: ognuna passa prima dalla sua
 * lista ammessa e si ferma da sola; si scrive solo se è cambiata. La chiamano il giro dei 10 minuti (cycle.ts) e la
 * segreteria, subito dopo ogni azione che cambia chi entra (office.ts). Con `rewriteLinks` le impronte si scrivono
 * anche se per il motore sono uguali all'ultima volta: le ha scritte anche la porta (publishLinks), forse da un Foglio
 * letto prima dell'ultimo cambiamento, e il giro le rimette a posto (il perché e per quanto: DOOR_REWRITE_MS, in
 * mail-count.ts). Il giro dopo, senza l'opzione, torna a scrivere solo se cambia.
 */
export function publishEntrance(
  deps: PublishDeps & { today: CalendarDate },
  sheets: EntranceSheets,
  options?: { rewriteLinks?: boolean },
): EntrancePublication {
  const linksDeps: PublishDeps = options?.rewriteLinks ? { ...deps, state: forgetting(deps.state) } : deps
  return {
    entry: publishOne(deps, ENTRY_KEY, buildEntrySnapshot(sheets, deps.today), findEntryViolations),
    links: publishOne(linksDeps, LINKS_KEY, buildLinksSnapshot(sheets, deps.today), findLinksViolations),
  }
}

/**
 * Le sole impronte dei link, per la porta dei soci, subito dopo un link chiesto dal sito (door.ts). La porta è un
 * progetto a parte, con le sue proprietà: le passa uno stato che non ricorda niente, e scrive sempre. Non scrive mai
 * l'elenco degli ingressi: il motore scrive solo ciò che è cambiato dall'ultima volta che ha scritto lui, e se la porta
 * gli cambiasse `v1/ingressi.json` sotto i piedi potrebbe non accorgersi di doverlo riscrivere. Un link nuovo non
 * cambia chi entra, né la versione dei link: basta questa chiave. Per `v1/link.json` lo stesso rischio c'è: se il
 * motore pubblica un cambiamento (la segreteria manda un link) fra la lettura della porta e la sua scrittura, la porta
 * scrive sopra impronte vecchie, e quel link non aprirebbe. Per questo, nell'ora dopo una riga della porta in «Invii»,
 * il giro le riscrive comunque (`rewriteLinks`, qui sopra). Un link ritirato non riapre nemmeno con le impronte
 * vecchie: la versione dei link sta nell'elenco degli ingressi, e la vetrina vuole che coincidano (checkLink).
 */
export function publishLinks(deps: PublishDeps, sheets: LinksSheets, today: CalendarDate): EntranceOutcome {
  return publishOne(deps, LINKS_KEY, buildLinksSnapshot(sheets, today), findLinksViolations)
}
