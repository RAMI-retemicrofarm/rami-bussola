// Il motore vero dietro la pagina della segreteria: le funzioni di office.ts su un Foglio soci inventato
// (demo-soci.ts), nuovo per ogni prova, con l'account scelto dalla prova e l'ora ferma al 5/11/2026 alle 10 di Roma.
// Le mail restano in un array; il Foglio si legge dopo, riga per riga. Nessun dato vero di soci.
import { romeDate } from '@bussola/condiviso'
import { createHash, randomUUID } from 'node:crypto'
import { BOUNCE_STATE_KEY, type BounceReport } from '../../motore/src/bounces.ts'
import { CLEANUP_STATE_KEY, type CleanupState } from '../../motore/src/cleanup.ts'
import { SHEETS } from '../../motore/src/content.ts'
import { DEMO_EMAILS, demoSheets } from '../../motore/src/demo.ts'
import { DEMO_SHARED_ACCOUNT, demoSociSheets } from '../../motore/src/demo-soci.ts'
import { ANSWER_BUTTONS, CHANNELS_START, SOCI_SHEETS } from '../../motore/src/members.ts'
import { MEMBERS_PUBLICATION_KEY, type MembersPublication } from '../../motore/src/members-snapshot.ts'
import { memoryKv, memoryState, memoryWorkbook } from '../../motore/src/memory.ts'
import {
  assignMember,
  cancelPayment,
  cashReceived,
  changePaymentYear,
  confirmPayment,
  deadlineDone,
  ignoreBankLine,
  importBank,
  openOffice,
  previewPayment,
  recordPayment,
  retireMemberLinks,
  saveRegister,
  sendLink,
  whatsAppLink,
  writeMarked,
  writePreview,
  writeSend,
  writeStop,
  writeWhatsApp,
  type OfficeDeps,
} from '../../motore/src/office.ts'
import type {
  AssignMemberInput,
  CancelInput,
  ChangeYearInput,
  DeadlineDoneInput,
  IgnoreBankLineInput,
  ImportBankInput,
  MemberLinkInput,
  OfficeCall,
  PaymentActionInput,
  PaymentInput,
  SaveRegisterInput,
  WriteDraft,
  WriteSendInput,
} from '../../motore/src/office-api.ts'
import type { Mail } from '../../motore/src/receipt.ts'
import { REGISTER_STATE_KEY, type RegisterState, type RegisterStore } from '../../motore/src/register.ts'
import { SHARING_STATE_KEY, type SharingReport } from '../../motore/src/sharing.ts'
import type { Rispondi } from './segreteria-finta.ts'

export const ADESSO = new Date('2026-11-05T10:00:00+01:00')

/** Le mail di oggi rimaste, se la prova non dice altro: molte più delle 20 sotto cui «Manda il link» si ferma. */
const MAIL_RIMASTE = 100

/** Gli account delle prove: in «Accessi» il segretario ha il suo, part-time e tesoriere ne condividono uno. */
export const ACCOUNT = {
  segretario: DEMO_EMAILS.office,
  condiviso: DEMO_SHARED_ACCOUNT,
  /** La riga di «Accessi» con «entra nell'area» no. */
  senzaEntrata: 'dario.conti@example.org',
  sconosciuto: 'curioso@example.org',
} as const

const ROMA = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'Europe/Rome',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** «dd/MM/yyyy HH:mm» nel fuso di Roma, come `Utilities.formatDate` in google.ts. */
export function formatInstant(instant: Date): string {
  const parts = ROMA.formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`
}

type Scheda = { name: string; columns: readonly string[] }

export function motoreVero(
  opzioni: {
    email?: string
    sheets?: Record<string, unknown[][]>
    /** Il Foglio contenuti; di partenza quello inventato al 5/11/2026. */
    contenuti?: Record<string, unknown[][]>
    condivisioni?: SharingReport
    libro?: RegisterState
    /** Il riassunto delle mail tornate indietro (T11a), come lo salva il controllo di ogni ora. */
    rimbalzi?: BounceReport
    /** La pulizia dei dati scaduti (T8): l'ultimo giro, come lo salva il motore, e l'interruttore. */
    pulizia?: CleanupState
    /** I numeri dei soci che non arrivano alla Riservata: da quando, e perché (TSd, per «Salute»). */
    pubblicazione?: MembersPublication
    puliziaAccesa?: boolean
    kvGiu?: boolean
    driveGiu?: boolean
    /** Le mail che Google lascia ancora mandare oggi; di partenza abbastanza per «Manda il link». */
    mailRimaste?: number
    /** «Apertura della Bussola» in «Scrivi ai soci» (T5): spenta di partenza, come finché il titolare non l'accende. */
    apertura?: boolean
    /** Gli indirizzi a cui la mail non parte: Google rifiuta l'invio. */
    mailRotte?: string[]
  } = {},
) {
  const sheets = opzioni.sheets ?? demoSociSheets()
  // «Link personali» e «Invii» (T9) come le crea setupSoci: con la sola riga dei titoli, se il Foglio non le ha.
  for (const scheda of [SOCI_SHEETS.links, SOCI_SHEETS.dispatch]) sheets[scheda.name] ??= [[...scheda.columns]]
  // «Canali» e «Risposte pronte» (T5) con le righe di partenza di setupSoci; una prova che le vuole senza le cancella.
  sheets[SOCI_SHEETS.channels.name] ??= [
    [...SOCI_SHEETS.channels.columns],
    ...CHANNELS_START.map((c) => [c.canale, c.persona, c.sostituto]),
  ]
  sheets[SOCI_SHEETS.answers.name] ??= [
    [...SOCI_SHEETS.answers.columns],
    ...ANSWER_BUTTONS.map((a) => [a.tasto, a.testo, a['a chi passare'], a.come]),
  ]
  const contenuti = opzioni.contenuti ?? demoSheets(ADESSO)
  const mails: Mail[] = []
  const avvio = Date.now()
  let scarto = 0
  const state = memoryState()
  if (opzioni.condivisioni) state.set(SHARING_STATE_KEY, JSON.stringify(opzioni.condivisioni))
  if (opzioni.libro) state.set(REGISTER_STATE_KEY, JSON.stringify(opzioni.libro))
  if (opzioni.rimbalzi) state.set(BOUNCE_STATE_KEY, JSON.stringify(opzioni.rimbalzi))
  if (opzioni.pulizia) state.set(CLEANUP_STATE_KEY, JSON.stringify(opzioni.pulizia))
  if (opzioni.pubblicazione) state.set(MEMBERS_PUBLICATION_KEY, JSON.stringify(opzioni.pubblicazione))
  const kv = memoryKv()
  kv.down = opzioni.kvGiu ?? false
  const drive: { name: string; rows: unknown[][] }[] = []
  const registerStore: RegisterStore = {
    save(name, rows) {
      if (opzioni.driveGiu) throw new Error('Drive non risponde')
      drive.push({ name, rows })
      return `https://docs.google.com/spreadsheets/d/libro-${drive.length}/edit`
    },
  }
  const contentWorkbook = memoryWorkbook(contenuti)
  const deps: OfficeDeps = {
    workbook: memoryWorkbook(sheets),
    content: () => contentWorkbook,
    email: opzioni.email ?? ACCOUNT.segretario,
    now: ADESSO,
    toCalendarDate: romeDate,
    formatInstant,
    withLock: (run) => run(),
    sendMail: (mail) => {
      if (opzioni.mailRotte?.includes(mail.to)) throw new Error('Invalid email: ' + mail.to)
      mails.push(mail)
    },
    state,
    kv,
    scope: 'prova',
    sha256Hex: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
    registerStore,
    randomKey: () => randomUUID().replaceAll('-', ''),
    // Le mail che partono si tolgono dalla scorta, come in Google: «Oggi partono solo N mail» si prova così.
    remainingMailQuota: () => (opzioni.mailRimaste ?? MAIL_RIMASTE) - mails.length,
    openingEnabled: opzioni.apertura ?? false,
    cleanupEnabled: opzioni.puliziaAccesa ?? false,
    // L'orologio scorre dal 5/11 alle 10, e ogni chiamata della pagina arriva due minuti dopo la prima, come fra due
    // tocchi veri. Con l'ora ferma, o due invii a meno di un secondo, il secondo crederebbe già partite le mail del
    // primo: la ripresa conta le righe di «Invii» dal suo via, con un secondo di tolleranza (D7).
    clock: () => new Date(ADESSO.getTime() + scarto + (Date.now() - avvio)),
  }
  /** La prossima chiamata con quel nome lancia, prima o dopo che il motore ha lavorato (la risposta si perde). */
  const guasti = new Map<OfficeCall, 'prima' | 'dopo'>()
  /** La prossima chiamata con quel nome aspetta che la prova la lasci andare. */
  const fermi = new Map<OfficeCall, Promise<void>>()

  const chiama = (nome: OfficeCall, argomento: unknown) => {
    switch (nome) {
      case 'officeOpen':
        return openOffice(deps, argomento)
      case 'officePreview':
        return previewPayment(deps, argomento as PaymentInput)
      case 'officeRecordPayment':
        return recordPayment(deps, argomento as PaymentInput)
      case 'officeCancelPayment':
        return cancelPayment(deps, argomento as CancelInput)
      case 'officeChangeYear':
        return changePaymentYear(deps, argomento as ChangeYearInput)
      case 'officeConfirmPayment':
        return confirmPayment(deps, argomento as PaymentActionInput)
      case 'officeCashReceived':
        return cashReceived(deps, argomento as PaymentActionInput)
      case 'officeAssignMember':
        return assignMember(deps, argomento as AssignMemberInput)
      case 'officeImportBank':
        return importBank(deps, argomento as ImportBankInput)
      case 'officeIgnoreBankLine':
        return ignoreBankLine(deps, argomento as IgnoreBankLineInput)
      case 'officeDeadlineDone':
        return deadlineDone(deps, argomento as DeadlineDoneInput)
      case 'officeSaveRegister':
        return saveRegister(deps, argomento as SaveRegisterInput)
      case 'officeSendLink':
        return sendLink(deps, argomento as MemberLinkInput)
      case 'officeWhatsAppLink':
        return whatsAppLink(deps, argomento as MemberLinkInput)
      case 'officeRetireLinks':
        return retireMemberLinks(deps, argomento as MemberLinkInput)
      case 'officeWritePreview':
        return writePreview(deps, argomento as WriteDraft)
      case 'officeWriteSend':
        return writeSend(deps, argomento as WriteSendInput)
      case 'officeWriteWhatsApp':
        return writeWhatsApp(deps, argomento as MemberLinkInput)
      case 'officeWriteMarked':
        return writeMarked(deps, argomento as MemberLinkInput)
      case 'officeWriteStop':
        return writeStop(deps, argomento as { person: string })
    }
  }
  const rispondi: Rispondi = async (nome, argomento) => {
    const fermo = fermi.get(nome)
    if (fermo) {
      fermi.delete(nome)
      await fermo
    }
    scarto += 2 * 60_000
    const guasto = guasti.get(nome)
    guasti.delete(nome)
    if (guasto === 'prima') throw new Error('Service invoked too many times for one day')
    const risposta = chiama(nome, argomento)
    if (guasto === 'dopo') throw new Error('Exceeded maximum execution time')
    return risposta
  }

  /** Le righe di una scheda, come oggetti con i nomi delle colonne. */
  const righe = (scheda: Scheda) => {
    const [, ...rows] = sheets[scheda.name] ?? []
    return rows.map((row) => Object.fromEntries(scheda.columns.map((column, i) => [column, row[i] ?? ''])))
  }

  return {
    rispondi,
    sheets,
    contenuti,
    mails,
    kv,
    drive,
    guasta: (nome: OfficeCall, quando: 'prima' | 'dopo' = 'prima') => void guasti.set(nome, quando),
    ferma: (nome: OfficeCall) => {
      let lascia = () => {}
      fermi.set(nome, new Promise<void>((resolve) => (lascia = resolve)))
      return () => lascia()
    },
    pagamenti: () => righe(SOCI_SHEETS.payments),
    pagamento: (id: string) => righe(SOCI_SHEETS.payments).find((row) => row.id === id),
    banca: () => righe(SOCI_SHEETS.bank),
    /** Le righe di «Link personali»: impronte, mai chiavi. */
    link: () => righe(SOCI_SHEETS.links),
    invii: () => righe(SOCI_SHEETS.dispatch),
    scadenza: (id: string) => {
      const [, ...rows] = contenuti[SHEETS.deadlines.name] ?? []
      const row = rows.find((candidate) => candidate[0] === id)
      return row && Object.fromEntries(SHEETS.deadlines.columns.map((column, i) => [column, row[i] ?? '']))
    },
    misure: () => {
      const [, ...rows] = contenuti[SHEETS.measures.name] ?? []
      return rows.map((row) => Object.fromEntries(SHEETS.measures.columns.map((column, i) => [column, row[i] ?? ''])))
    },
  }
}

export type MotoreVero = ReturnType<typeof motoreVero>

/** Una data del Foglio come «AAAA-MM-GG», che il motore l'abbia scritta come Date o come testo. */
export const giorno = (value: unknown) => (value instanceof Date ? romeDate(value) : String(value))

/** Il Foglio inventato con altri soci in coda, senza pagamenti, fino a `quanti`. */
export function sociInventati(quanti: number) {
  const sheets = demoSociSheets()
  const soci = sheets[SOCI_SHEETS.members.name] ?? []
  const columns = SOCI_SHEETS.members.columns
  for (let numero = soci.length; numero <= quanti; numero++) {
    const values: Record<string, unknown> = {
      numero,
      cognome: `Cognome${numero}`,
      nome: 'Socio',
      mail: `socio${numero}@example.org`,
      tipo: 'sostenitore',
      'ammesso il': '2021-01-10',
    }
    soci.push(columns.map((column) => values[column] ?? ''))
  }
  return sheets
}
