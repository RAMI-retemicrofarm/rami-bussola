// I valori del KV coi dati inventati, come li scrive il motore su Cloudflare: la pagina «Ciao», l'istantanea riservata,
// quella del sito e i numeri dei soci, fatte dal giro vero del motore sui Fogli di src/demo.ts e src/demo-soci.ts; da
// T9 anche l'elenco degli ingressi e le impronte dei link, coi cinque link inventati di DEMO_LINKS, solo in locale. La
// stesura di prova della scheda «La cura della Bussola» passa dal Modulo «Proponi un impegno», come farà quella vera:
// nella Riservata è in «Da approvare». Per la prova in cinque sull'anteprima le persone inventate di «Persone della
// Riservata» lasciano il posto a quelle del file del titolare: delle mail, nel KV restano solo le impronte.
import {
  ENTRY_KEY,
  HELLO_KEY,
  LINKS_KEY,
  normalizeEmail,
  RESERVED_KEY,
  romeDate,
  romeDateTime,
  SITE_KEY,
  type CalendarDate,
} from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { readTable, SHEETS } from '../src/content.ts'
import { runCycle } from '../src/cycle.ts'
import {
  DEMO_CODES,
  DEMO_COMMITMENT_ANSWER,
  DEMO_COMMITMENT_FORM_URL,
  DEMO_MEETING_PREFILL_URL,
  DEMO_PREFILL_URL,
  demoSheets,
} from '../src/demo.ts'
import { DEMO_LINKS, DEMO_SOCI_NOW, demoSociSheets } from '../src/demo-soci.ts'
import { MEETING_FORM } from '../src/form.ts'
import { buildHello } from '../src/hello.ts'
import {
  buildLinksSnapshot,
  findEntryViolations,
  findLinksViolations,
  linkVersion,
  newLinkCells,
  readLinks,
  type EntryContent,
  type LinksContent,
} from '../src/member-links.ts'
import { SOCI_SHEETS } from '../src/members.ts'
import { buildMembersSnapshot, publishMembersSnapshot, readMembersSheets } from '../src/members-snapshot.ts'
import { memoryCommitmentForm, memoryForm, memoryKv, memoryState, memoryWorkbook } from '../src/memory.ts'
import { publish } from '../src/publish.ts'

/** Una riga di «Persone della Riservata», con le colonne del Foglio. */
export type SeedPerson = { mail: string; ruoli: string; GdL?: string; 'numero socio'?: string | number }

const FIELDS = ['mail', 'ruoli', 'GdL', 'numero socio']
const GROUPS = Object.keys(DEMO_CODES)

/**
 * Le persone dal file del titolare, una lista JSON come in cima a seed-local.ts. Si ferma al primo errore, e nei
 * messaggi dice il numero della persona, mai la mail: l'errore può finire in un terminale condiviso o in una chat.
 */
export function readSeedPeople(text: string): SeedPerson[] {
  let list: unknown
  try {
    list = JSON.parse(text)
  } catch {
    // Il messaggio di JSON.parse riporta un pezzo del file: niente.
    throw new Error('Il file delle persone non si legge come JSON: va scritto come in cima a seed-local.ts.')
  }
  if (!Array.isArray(list) || !list.length) throw new Error('Il file delle persone è una lista con almeno una persona.')
  const seen: string[] = []
  return list.map((item: unknown, index) => {
    const which = `La persona n. ${index + 1}`
    if (typeof item !== 'object' || item === null || Array.isArray(item))
      throw new Error(`${which} non ha la forma giusta: { "mail": …, "ruoli": … }.`)
    const fields = item as Record<string, unknown>
    for (const name of Object.keys(fields))
      if (!FIELDS.includes(name))
        throw new Error(`${which}: «${name}» non la conosco; vanno bene mail, ruoli, GdL e numero socio.`)
    const { mail, ruoli, GdL, 'numero socio': number } = fields
    if (typeof mail !== 'string' || !mail.trim()) throw new Error(`${which}: manca la mail.`)
    if (!mail.includes('@')) throw new Error(`${which}: la mail non ha la chiocciola.`)
    if (typeof ruoli !== 'string' || !ruoli.trim()) throw new Error(`${which}: mancano i ruoli.`)
    if (/rappresentante/i.test(ruoli) && (typeof GdL !== 'string' || !GROUPS.includes(GdL.trim())))
      throw new Error(`${which} è rappresentante: le serve uno dei GdL inventati, ${GROUPS.join(', ')}.`)
    if (GdL !== undefined && typeof GdL !== 'string') throw new Error(`${which}: il GdL va scritto fra virgolette.`)
    if (number !== undefined && typeof number !== 'string' && typeof number !== 'number')
      throw new Error(`${which}: il numero socio va scritto come numero.`)
    const email = normalizeEmail(mail)
    const twin = seen.indexOf(email)
    if (twin >= 0) throw new Error(`${which} ha la stessa mail della n. ${twin + 1}.`)
    seen.push(email)
    return {
      mail,
      ruoli,
      ...(GdL === undefined ? {} : { GdL }),
      ...(number === undefined ? {} : { 'numero socio': number }),
    }
  })
}

const DAY = 86_400_000
const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
/** Un giorno più `days` giorni: si conta sulle date, non sulle ore, così il cambio dell'ora non sposta niente. */
const plusDays = (date: CalendarDate, days: number): CalendarDate =>
  new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10)

/**
 * L'entrata dei soci delle prove nel browser (T9), coi link di DEMO_LINKS e le date contate da `now`: il socio e il
 * rappresentante entrano fino alla fine della grazia dell'anno dopo, chi rinnova ancora 30 giorni, chi è scaduto è
 * fuori dall'elenco ma il suo link c'è, e il link ritirato non è fra le impronte. I link passano dalla scheda «Link
 * personali», come nel motore: nel KV restano solo le impronte.
 */
export function demoEntrance(now: Date): { entry: EntryContent; links: LinksContent } {
  const today = romeDate(now)
  const { member, rep, renewing, lapsed, retired } = DEMO_LINKS
  const { links: spec } = SOCI_SHEETS
  const ago = (days: number) => new Date(Math.floor(now.getTime() / 1000) * 1000 - days * DAY)
  const row = (link: { key: string; memberNumber: string }, daysAgo: number, retiredAt: Date | '' = '') => {
    const created = ago(daysAgo)
    const cells = newLinkCells({ ...link, now: created, today: romeDate(created), sha256Hex })
    return spec.columns.map((column) => (column === 'ritirato il' ? retiredAt : cells[column]))
  }
  const rows = readLinks(
    readTable(
      memoryWorkbook({
        [spec.name]: [
          [...spec.columns],
          row(retired, 20, ago(1)),
          row(member, 10),
          row(rep, 9),
          row(renewing, 8),
          row(lapsed, 7),
        ],
      }),
      spec,
    ),
    romeDate,
  )
  const graceEnd = `${Number(today.slice(0, 4)) + 1}-03-31`
  const enters = (number: string, until: CalendarDate) => ({
    memberNumber: number,
    until,
    linkVersion: linkVersion(rows, number),
  })
  return {
    entry: {
      version: 1,
      members: [
        enters(rep.memberNumber, graceEnd),
        enters(member.memberNumber, graceEnd),
        enters(renewing.memberNumber, plusDays(today, 30)),
      ],
    },
    links: buildLinksSnapshot(
      {
        members: [member, rep, renewing, lapsed].map((link) => ({ number: link.memberNumber, leftOn: '' })),
        payments: [],
        graceUntil: '03-31',
        links: rows,
      },
      today,
    ),
  }
}

/**
 * La pagina della segreteria del seed: un indirizzo finto, perché nelle prove nel browser chi ha il ruolo trovi
 * «Segreteria» in Io. Non porta da nessuna parte, e nel KV vero non va (withoutDemoEntrance).
 */
export const DEMO_OFFICE_PAGE_URL = 'https://script.google.com/a/macros/example.org/s/demo-segreteria/exec'

/**
 * Per il KV vero (seed-local.ts con --remote): senza niente di ciò che da T9 arriva ai soci. Via l'elenco degli
 * ingressi e le impronte dei link: le chiavi di DEMO_LINKS stanno in un repo pubblico, e nel KV che leggono
 * l'anteprima e il sito aprirebbero la porta dei soci a chiunque. Via la pagina finta della segreteria. E
 * dall'istantanea del sito via l'IBAN d'esempio e i cantieri inventati: un socio vero leggerebbe un IBAN che non è
 * di RAMI in «La tua quota non risulta» e in Io, finché il motore non riscrive l'istantanea.
 */
export function withoutDemoEntrance(values: ReadonlyMap<string, string>): Map<string, string> {
  const kept = new Map([...values].filter(([key]) => key !== ENTRY_KEY && key !== LINKS_KEY))
  // Nemmeno la pagina finta della segreteria: sull'anteprima «Segreteria» porterebbe a un indirizzo che non c'è.
  const reserved = kept.get(RESERVED_KEY)
  if (reserved) kept.set(RESERVED_KEY, JSON.stringify({ ...JSON.parse(reserved), officePageUrl: null }))
  const site = kept.get(SITE_KEY)
  // Da T10 gli impegni del sito hanno «Mi candido»: quelli inventati, nel KV vero, i soci li vedrebbero.
  if (site) kept.set(SITE_KEY, JSON.stringify({ ...JSON.parse(site), dues: null, projects: [], commitments: [] }))
  return kept
}

/**
 * La bacheca degli impegni nelle prove nel browser (T10). Oltre a quelli di demo.ts, che le prove del motore fissano
 * (aperto IMP-0006, preso IMP-0007, in corso IMP-0008), il seme aggiunge cinque righe: un aperto con chi propone (34)
 * e chi verifica (12) fra le Persone della Riservata e il compenso che non si vede, un aperto col compenso che si vede,
 * e un preso dal socio 101 di DEMO_LINKS.member, perché «Miei» non sia vuoto. Dalla seconda parte di T10 il preso del
 * 101 ha chi verifica (12) e una nota di «A che punto sono», e ce ne sono due del 102 di DEMO_LINKS.renewing, il socio
 * delle prove su Android: uno in corso e uno consegnato, che chi verifica (12, DEMO_EMAILS.board) conferma. Sono
 * dell'anno prossimo: «Impegni coperti» conta l'anno di oggi, e resta quello che fissano le prove della Riservata. La
 * porta finta (sito/e2e/porta-finta.ts) risponde con questi: rifiuta «Mi candido» su un impegno che non è aperto, e
 * «Voglio partecipare» per un GdL che non c'è; per il GdL senza referente con la mail dice che non ha a chi mandarla;
 * «A che punto sono» e «Ho consegnato» li accetta solo dall'incaricato di `assignees`, «Confermo la consegna» solo per
 * il consegnato e dalla mail di chi verifica.
 */
export const DEMO_BOARD = {
  open: ['IMP-0006', 'IMP-0011', 'IMP-0012'],
  hiddenFee: 'IMP-0011',
  visibleFee: 'IMP-0012',
  mine: 'IMP-0013',
  taken: 'IMP-0007',
  ongoing: 'IMP-0014',
  delivered: 'IMP-0015',
  /** I presi e in corso del seme con l'incaricato: «A che punto sono» e «Ho consegnato» valgono solo per lui. */
  assignees: { 'IMP-0013': '101', 'IMP-0014': '102' } as Readonly<Record<string, string>>,
  /** Il numero di chi verifica IMP-0013, IMP-0014 e IMP-0015: la persona di DEMO_EMAILS.board. */
  verifierNumber: '12',
  groups: ['GDL-orti', 'GDL-semi', 'GDL-formazione', 'GDL-comunicazione'],
  groupWithoutMail: 'GDL-comunicazione',
} as const

/** Le righe che la porta avrebbe scritto: le note di «A che punto sono» e la consegna di IMP-0015. */
function portRows(now: Date) {
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000)
  const inOrder = (columns: readonly string[], values: Record<string, unknown>) =>
    columns.map((name) => values[name] ?? '')
  const note = (impegno: string, socio: number, quando: Date, cosa: string) =>
    inOrder(SHEETS.progressNotes.columns, { impegno, 'numero socio': socio, quando, cosa })
  return {
    progressNotes: [
      note('IMP-0013', 101, day(-2), 'Seminati pomodori e basilico: le piantine sono in serra da lunedì.'),
      note('IMP-0015', 102, day(-8), 'Raccolte le date di semina da sei soci.'),
    ],
    deliveries: [inOrder(SHEETS.deliveries.columns, { impegno: 'IMP-0015', 'numero socio': 102, quando: now })],
  }
}

/** Le tre righe della bacheca, nella scheda «Impegni» del Foglio contenuti di prova. */
function boardRows(now: Date): unknown[][] {
  const columns = SHEETS.commitments.columns
  const year = Number(romeDate(now).slice(0, 4)) + 1
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000)
  const row = (values: Record<string, unknown>) =>
    columns.map((name) => ({ anno: year, 'ratifica del Direttivo il': day(-3), ...values })[name] ?? '')
  return [
    row({
      id: 'IMP-0011',
      titolo: 'Archivio delle sementi',
      'cosa si fa': 'Raccogliere in un foglio le sementi che i soci scambiano, con chi le custodisce.',
      'cantiere o GdL': 'Semi e Biodiversità',
      giornate: 6,
      'fino a quando': day(150),
      tipo: 'a progetto',
      consegne: "L'elenco delle sementi, con almeno trenta varietà.",
      'chi verifica (numero socio)': 12,
      retribuzione: 'compenso',
      compenso: 400,
      'compenso visibile ai soci': 'no',
      'proposto da (numero socio)': 34,
      'proposto il': day(-30),
      'delibera del Coordinamento il': day(-10),
      'come si lascia': 'Con un mese di preavviso al Coordinamento.',
      'come si revoca': 'Il Direttivo, sentito il Coordinamento, spiegando il perché.',
      stato: 'aperto',
    }),
    row({
      id: 'IMP-0012',
      titolo: 'Grafica del Raduno',
      'cosa si fa': 'Preparare la locandina e i cartelli del Raduno.',
      'cantiere o GdL': 'Comunicazione',
      giornate: 3,
      'fino a quando': day(45),
      tipo: 'a progetto',
      consegne: 'La locandina e quattro cartelli, pronti da stampare.',
      'chi verifica (numero socio)': 12,
      retribuzione: 'compenso',
      compenso: 250,
      'compenso visibile ai soci': 'sì',
      'proposto da (numero socio)': 34,
      'proposto il': day(-20),
      'come si lascia': 'Avvisando il Coordinamento.',
      'come si revoca': 'Il Direttivo.',
      stato: 'aperto',
    }),
    row({
      id: 'IMP-0013',
      titolo: 'Semenzaio di quartiere',
      'cosa si fa': 'Seguire il semenzaio condiviso per una stagione.',
      'cantiere o GdL': 'GDL-orti',
      giornate: 4,
      tipo: 'continuativo',
      consegne: 'Le piantine pronte per lo scambio di primavera.',
      'chi verifica (numero socio)': 12,
      retribuzione: 'volontario',
      stato: 'preso',
      'incaricato (numero socio)': 101,
      'ruolo di chi lo prende': 'una persona di Orti e Suoli',
    }),
    row({
      id: 'IMP-0014',
      titolo: 'Mappa dei corsi nelle regioni',
      'cosa si fa': 'Raccogliere i corsi dei soci e metterli su una mappa.',
      'cantiere o GdL': 'GDL-formazione',
      giornate: 5,
      tipo: 'a progetto',
      consegne: 'La mappa, con i corsi della primavera.',
      'chi verifica (numero socio)': 12,
      retribuzione: 'rimborso spese',
      stato: 'in corso',
      'incaricato (numero socio)': 102,
      'ruolo di chi lo prende': 'una persona di Formazione',
    }),
    row({
      id: 'IMP-0015',
      titolo: 'Calendario delle semine',
      'cosa si fa': 'Un calendario delle semine per la rete, mese per mese.',
      'cantiere o GdL': 'GDL-semi',
      giornate: 3,
      tipo: 'a progetto',
      consegne: 'Il calendario, pronto da stampare.',
      'chi verifica (numero socio)': 12,
      retribuzione: 'volontario',
      stato: 'consegnato',
      'incaricato (numero socio)': 102,
      'ruolo di chi lo prende': 'una persona di Semi e Biodiversità',
    }),
  ]
}

/** Le chiavi del KV coi loro valori; con `people`, al posto delle persone inventate ci sono quelle. */
export function seedValues(now: Date, people?: readonly SeedPerson[]): Map<string, string> {
  const sheets = demoSheets(now)
  sheets[SHEETS.commitments.name]?.push(...boardRows(now))
  const port = portRows(now)
  sheets[SHEETS.progressNotes.name]?.push(...port.progressNotes)
  sheets[SHEETS.deliveries.name]?.push(...port.deliveries)
  if (people) {
    const columns = SHEETS.people.columns
    // Gli impegni inventati citano per numero socio chi verifica e chi propone: quei numeri restano, su persone vere.
    const cell = (row: unknown[], name: string) => String(row[columns.indexOf(name)] ?? '').trim()
    const given = people.map((person) => String(person['numero socio'] ?? '').trim())
    for (const row of sheets[SHEETS.people.name]?.slice(1) ?? []) {
      const number = cell(row, 'numero socio')
      if (number && !given.includes(number))
        throw new Error(
          `Nel file manca il numero socio ${number} (${cell(row, 'ruoli')}), che gli impegni inventati citano: dallo a una delle persone.`,
        )
    }
    const rows = people.map((person, index) => {
      const values: Record<string, unknown> = { ...person, id: `PER-${String(index + 1).padStart(2, '0')}` }
      return columns.map((name) => values[name] ?? '')
    })
    sheets[SHEETS.people.name] = [[...columns], ...rows]
  }
  const kv = memoryKv()
  const state = memoryState()
  const report = runCycle({
    workbook: memoryWorkbook(sheets),
    soci: memoryWorkbook(demoSociSheets()),
    form: memoryForm([], DEMO_PREFILL_URL),
    meetingForm: memoryForm([], DEMO_MEETING_PREFILL_URL, MEETING_FORM),
    commitmentForm: memoryCommitmentForm(
      [{ id: 'proposta-di-prova', submittedAt: new Date(now.getTime() - 3_600_000), answer: DEMO_COMMITMENT_ANSWER }],
      DEMO_COMMITMENT_FORM_URL,
    ),
    kv,
    state,
    scope: 'locale',
    officePageUrl: DEMO_OFFICE_PAGE_URL,
    sha256Hex,
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    randomKey: () => crypto.randomUUID().replace(/-/g, ''),
    now,
  })
  if (report.violations.length) throw new Error(`L'istantanea di prova esce dalla lista ammessa: ${report.violations}`)
  if (report.warnings.length) throw new Error(`Il Foglio di prova ha degli avvisi: ${report.warnings}`)
  if (report.commitmentOutcomes.some((item) => !item.outcome.startsWith('applicata')))
    throw new Error(`La scheda di prova non è entrata: ${JSON.stringify(report.commitmentOutcomes)}`)
  if (report.published.some((item) => item.status === 'failed'))
    throw new Error(`Una pubblicazione di prova non è riuscita: ${JSON.stringify(report.published)}`)
  kv.values.set(HELLO_KEY, JSON.stringify(buildHello(now)))

  // I numeri dei soci al giorno del Foglio soci inventato, il 5/11/2026, come nelle prove della segreteria: così i
  // conteggi e la riga dei rinnovi (da gennaio ad aprile) non dipendono dal giorno in cui si prova.
  const soci = readMembersSheets(memoryWorkbook(demoSociSheets()), romeDate)
  const today = romeDate(DEMO_SOCI_NOW)
  const members = publishMembersSnapshot(
    { kv, state, sha256Hex, now, scope: 'locale', today },
    buildMembersSnapshot(soci.members, soci.payments, soci.settings.dues, today),
  )
  if (members.status === 'failed') throw new Error(`I numeri dei soci di prova non sono usciti: ${members.error}`)

  // L'entrata dei soci: al posto di ciò che il giro ha fatto dal Foglio soci inventato, i link di DEMO_LINKS, che le
  // prove nel browser aprono. Passano dalla stessa lista ammessa e dalla stessa pubblicazione.
  const entrance = demoEntrance(now)
  const publishedAt = now.toISOString()
  const violations = [
    ...findEntryViolations({ ...entrance.entry, publishedAt }),
    ...findLinksViolations({ ...entrance.links, publishedAt }),
  ]
  if (violations.length) throw new Error(`L'entrata dei soci di prova esce dalla lista ammessa: ${violations}`)
  const written = publish(
    [
      { key: ENTRY_KEY, content: entrance.entry },
      { key: LINKS_KEY, content: entrance.links },
    ],
    { kv, state, sha256Hex, now, scope: 'locale' },
  )
  if (written.some((item) => item.status === 'failed'))
    throw new Error(`L'entrata dei soci di prova non è uscita: ${JSON.stringify(written)}`)
  return kv.values
}
