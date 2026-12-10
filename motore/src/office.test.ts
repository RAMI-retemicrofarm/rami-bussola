import {
  ENTRY_KEY,
  LINKS_KEY,
  matchesFilter,
  MEMBER_STATUSES,
  MEMBERS_KEY,
  parseEntrySnapshot,
  parseLinksSnapshot,
  romeDate,
  type MemberFilter,
} from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { BOUNCE_STATE_KEY } from './bounces.ts'
import { CLEANUP_STATE_KEY } from './cleanup.ts'
import { readTable, SHEETS } from './content.ts'
import { DEMO_EMAILS, demoSheets } from './demo.ts'
import {
  DEMO_INSTRUCTIONS_URL,
  DEMO_OFFICE,
  DEMO_SHARED_ACCOUNT,
  DEMO_SOCI_COUNTS,
  DEMO_SOCI_NOW,
  DEMO_SOCI_TODAY,
  demoSociSheets,
} from './demo-soci.ts'
import { memberLink, whatsAppLinkText } from './link-messages.ts'
import { MAIL_COUNT_KEY, readMailCount } from './mail-count.ts'
import { RETIRED_MARK } from './member-links.ts'
import { OFFICE_SETTINGS, SOCI_SHEETS } from './members.ts'
import { MEMBERS_PUBLICATION_KEY } from './members-snapshot.ts'
import { memoryKv, memoryState, memoryWorkbook } from './memory.ts'
import {
  assignMember,
  cancelPayment,
  cashReceived,
  changePaymentYear,
  confirmPayment,
  deadlineDone,
  ignoreBankLine,
  importBank,
  LAST_RECORDING_DAYS,
  openOffice,
  previewPayment,
  recordPayment,
  resumeWriting,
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
} from './office.ts'
import type { OfficeView, PaymentInput, WritePreview, WriteSendInput } from './office-api.ts'
import { DRAFTS } from './outbox-texts.ts'
import { readJob, SEND_JOB_KEY } from './outbox.ts'
import type { Mail } from './receipt.ts'
import { REGISTER_STATE_KEY, type RegisterStore } from './register.ts'
import { SHARING_STATE_KEY } from './sharing.ts'

const formatInstant = (instant: Date) =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' }).format(instant)

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

type Setup = {
  email?: string
  sheets?: Record<string, unknown[][]>
  mailFails?: boolean
  /** Il Foglio contenuti; `null` per una segreteria senza. */
  content?: Record<string, unknown[][]> | null
  kvDown?: boolean
  driveFails?: boolean
  /** Le mail che Google lascia ancora mandare oggi. */
  quota?: number
  /** La pulizia accesa (T8): CLEANUP_ENABLED a «sì». */
  cleanup?: boolean
}

function office({
  email = DEMO_EMAILS.office,
  sheets = demoSociSheets(),
  mailFails = false,
  content = demoSheets(DEMO_SOCI_NOW),
  kvDown = false,
  driveFails = false,
  quota = 1500,
  cleanup,
}: Setup = {}) {
  const workbook = memoryWorkbook(sheets)
  const contentWorkbook = content ? memoryWorkbook(content) : null
  const kv = memoryKv()
  kv.down = kvDown
  const drive: { name: string; rows: unknown[][] }[] = []
  const registerStore: RegisterStore = {
    save(name, rows) {
      if (driveFails) throw new Error('Drive non risponde')
      drive.push({ name, rows })
      return `https://docs.google.com/spreadsheets/d/libro-${drive.length}/edit`
    },
  }
  // Ogni scrittura, per scheda: «Accessi» non la scrive nessuno.
  const writes: string[] = []
  const mails: Mail[] = []
  let locks = 0
  let draws = 0
  const state = memoryState()
  const deps: OfficeDeps = {
    workbook: {
      values: workbook.values,
      setCell: (sheet, row, column, value) => (writes.push(sheet), workbook.setCell(sheet, row, column, value)),
      appendRow: (sheet, values) => (writes.push(sheet), workbook.appendRow(sheet, values)),
    },
    content: contentWorkbook ? () => contentWorkbook : null,
    email,
    now: DEMO_SOCI_NOW,
    toCalendarDate: romeDate,
    formatInstant,
    withLock: (run) => {
      locks++
      return run()
    },
    sendMail: (mail) => {
      if (mailFails) throw new Error('Limite di invio raggiunto')
      mails.push(mail)
    },
    state,
    kv,
    scope: 'prova',
    sha256Hex,
    registerStore,
    // Le estrazioni delle chiavi dei link: 1, 2, 3… in 32 cifre, due per chiave.
    randomKey: () => (++draws).toString(16).padStart(32, '0'),
    remainingMailQuota: () => quota,
    ...(cleanup === undefined ? {} : { cleanupEnabled: cleanup }),
  }
  return { deps, sheets, content: contentWorkbook, writes, mails, state, kv, drive, locks: () => locks }
}

const viewOf = (result: { kind: string; view?: OfficeView }): OfficeView => {
  if (!result.view) throw new Error(`nessuna vista: ${JSON.stringify(result)}`)
  return result.view
}
const open = (setup: Setup = {}, person = '') => openOffice(office(setup).deps, person)
const statusOf = (view: OfficeView, number: string) => view.members.find((member) => member.number === number)?.status
const paymentRows = (sheets: Record<string, unknown[][]>) => (sheets[SOCI_SHEETS.payments.name] ?? []).slice(1)
const cell = (row: unknown[] | undefined, column: string) =>
  row?.[SOCI_SHEETS.payments.columns.indexOf(column as never)]

const input = (change: Partial<PaymentInput> = {}): PaymentInput => ({
  requestKey: 'schermo-1',
  person: '',
  memberNumber: '18',
  amount: '30',
  method: 'transfer',
  date: '2026-11-03',
  reference: '9001',
  collectedBy: '',
  note: '',
  notADuplicate: false,
  ...change,
})

describe('chi entra', () => {
  it('senza account, con un account fuori da «Accessi» o con «entra» no: nessun accesso, nessun dato', () => {
    // Solo la mail di chi guarda, perché la pagina gli dica con quale account è entrato.
    expect(open({ email: '' })).toEqual({ kind: 'noAccess', email: '' })
    expect(open({ email: ' Curioso@example.org' })).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
    expect(open({ email: 'dario.conti@example.org' })).toEqual({ kind: 'noAccess', email: 'dario.conti@example.org' })
  })

  it('con «entra» sì ma senza uno dei tre ruoli non si entra: si vedrebbe tutta l’anagrafica', () => {
    for (const role of ['', 'presidente']) {
      const sheets = demoSociSheets()
      sheets[SOCI_SHEETS.access.name]?.push(['Ospite', 'ospite@example.org', role, 'sì', 'sì', 'sì'])
      const none = { kind: 'noAccess', email: 'ospite@example.org' }
      expect(open({ sheets, email: 'ospite@example.org' }), role).toEqual(none)
      expect(recordPayment(office({ sheets, email: 'ospite@example.org' }).deps, input()), role).toEqual(none)
    }
  })

  it('un account con una persona sola entra come lei, senza maiuscole e spazi', () => {
    const view = viewOf(open({ email: ' Segreteria@Example.org' }))
    expect(view).toMatchObject({
      person: DEMO_OFFICE.secretary,
      names: [DEMO_OFFICE.secretary],
      isSecretary: true,
      canRecord: true,
    })
  })

  it('un account condiviso chiede «Chi sei?» coi nomi; con un nome dei suoi entra come lui', () => {
    expect(open({ email: DEMO_SHARED_ACCOUNT })).toEqual({
      kind: 'whoAreYou',
      names: [DEMO_OFFICE.partTime, DEMO_OFFICE.treasurer],
    })
    expect(open({ email: DEMO_SHARED_ACCOUNT }, DEMO_OFFICE.secretary)).toMatchObject({ kind: 'whoAreYou' })
    const view = viewOf(open({ email: DEMO_SHARED_ACCOUNT }, DEMO_OFFICE.partTime))
    expect(view).toMatchObject({ person: DEMO_OFFICE.partTime, isSecretary: false, canRecord: false })
    expect(view.names).toEqual([DEMO_OFFICE.partTime, DEMO_OFFICE.treasurer])
  })

  it('le altre chiamate rifanno il controllo: senza la persona giusta non registrano', () => {
    const { deps, sheets } = office({ email: DEMO_SHARED_ACCOUNT })
    const none = { kind: 'noAccess', email: DEMO_SHARED_ACCOUNT }
    expect(recordPayment(deps, input({ person: '' }))).toEqual(none)
    expect(recordPayment(deps, input({ person: DEMO_OFFICE.secretary }))).toEqual(none)
    expect(previewPayment(deps, input({ person: 'Chiunque' }))).toEqual(none)
    expect(cancelPayment(deps, { person: '', paymentId: 'P-2026-0001', reason: 'x' })).toEqual(none)
    expect(paymentRows(sheets)).toHaveLength(30)
  })

  it('chi non entra non vede nemmeno gli errori del Foglio, che possono citare dei dati', () => {
    const sheets = demoSociSheets()
    sheets[SOCI_SHEETS.members.name]?.push([1, 'Doppio', 'Numero', 'doppio@example.org'])
    const none = { kind: 'noAccess', email: 'curioso@example.org' }
    expect(open({ sheets, email: 'curioso@example.org' })).toEqual(none)
    const { deps } = office({ sheets, email: 'curioso@example.org' })
    expect(recordPayment(deps, input())).toEqual(none)
    expect(open({ sheets })).toMatchObject({ kind: 'error', message: expect.stringContaining('il numero 1 c’è già') })
  })

  it('un id di pagamento ripetuto ferma tutto, e lo dice solo a chi è in «Accessi»', () => {
    const sheets = demoSociSheets()
    const copied = sheets[SOCI_SHEETS.payments.name]?.[3]
    sheets[SOCI_SHEETS.payments.name]?.push([...(copied ?? [])])
    expect(open({ sheets, email: 'curioso@example.org' })).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
    expect(open({ sheets })).toEqual({
      kind: 'error',
      message: '«Pagamenti», riga 32: il numero P-2024-0003 c’è già alla riga 4.',
    })
  })

  it('un Foglio scritto male diventa un errore in italiano', () => {
    const sheets = demoSociSheets()
    sheets[SOCI_SHEETS.settings.name]?.push(['importo della quota', 'trenta'])
    sheets[SOCI_SHEETS.settings.name]?.splice(4, 1)
    const result = open({ sheets })
    expect(result).toMatchObject({ kind: 'error' })
    expect(result.kind === 'error' && result.message).toMatch(/«importo della quota» vale «trenta»/)
  })
})

describe('la vista', () => {
  const view = viewOf(open())

  it('i numeri tornano col conto fatto a mano, e la loro somma è il totale dei soci non receduti', () => {
    expect(view.counts).toEqual(DEMO_SOCI_COUNTS)
    const { inGoodStanding, paidAhead, dueForRenewal, notInGoodStanding, members } = view.counts
    expect(inGoodStanding + paidAhead + dueForRenewal + notInGoodStanding).toBe(members)
    expect(view.members).toHaveLength(20)
  })

  it('ogni socio ha uno stato solo, quello del conto a mano', () => {
    const expected: Record<string, string> = {
      '5': 'left',
      '7': 'paidAhead',
      '8': 'paidAhead',
      '2': 'dueForRenewal',
      '9': 'dueForRenewal',
      '10': 'dueForRenewal',
      '18': 'dueForRenewal',
      '4': 'notInGoodStanding',
      '17': 'notInGoodStanding',
    }
    for (const member of view.members) {
      expect(MEMBER_STATUSES).toContain(member.status)
      expect(member.status, member.number).toBe(expected[member.number] ?? 'inGoodStanding')
    }
  })

  it('i filtri Tutti, In regola e Da rinnovare tornano col conto fatto a mano', () => {
    const count = (filter: MemberFilter) => view.members.filter((member) => matchesFilter(member.status, filter)).length
    expect([count('all'), count('inGoodStanding'), count('dueForRenewal')]).toEqual([20, 11, 4])
  })

  it('i soci per cognome e nome; i pagamenti dal più recente, annullati compresi', () => {
    const names = view.members.map((member) => `${member.lastName} ${member.firstName}`)
    expect(names.slice(10, 14)).toEqual(['Marino Elena', 'Moretti Fabio', 'Neri Giulia', 'Neri Tommaso'])
    const pace = view.members.find((member) => member.number === '16')
    expect(pace?.payments.map((payment) => payment.id)).toEqual(['P-2026-0012', 'P-2026-0011'])
    const leone = view.members.find((member) => member.number === '9')
    expect(leone?.payments.map((payment) => [payment.id, payment.status])).toEqual([
      ['P-2026-0006', 'cancelled'],
      ['P-2025-0004', 'recorded'],
    ])
    expect(leone).toMatchObject({ email: 'chiara.leone@example.org', type: 'supporter', admittedOn: '2020-03-14' })
  })

  it('importo e link alle istruzioni dalle impostazioni', () => {
    expect(view).toMatchObject({ today: '2026-11-05', year: 2026, amount: 30, instructionsUrl: DEMO_INSTRUCTIONS_URL })
  })

  it('è JSON semplice: google.script.run la restituisce uguale', () => {
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
  })

  it('«Oggi» del segretario: i cambi di «Accessi» degli ultimi 30 giorni e l’ultimo controllo delle condivisioni', () => {
    expect(view.dashboard.access).toEqual({
      accessChanges: [
        {
          when: formatInstant(new Date('2026-10-26T15:40:00Z')),
          who: DEMO_EMAILS.office,
          cells: 'A4:F4',
          before: '',
          after: `Ugo Bassi · ${DEMO_SHARED_ACCOUNT}`,
        },
      ],
      sharingCheckedOn: '',
      sharing: [],
    })
    const { deps, state } = office()
    const finding = { where: 'il Foglio soci', account: 'curioso@example.org', access: 'lettura' }
    state.set(SHARING_STATE_KEY, JSON.stringify({ checkedOn: '2026-11-05', findings: [finding] }))
    expect(viewOf(openOffice(deps, '')).dashboard.access).toMatchObject({
      sharingCheckedOn: '2026-11-05',
      sharing: [finding],
    })
  })

  it('per chi non è il segretario «Oggi» non ha le voci di «Accessi», ma ha il resto', () => {
    const treasurer = viewOf(open({ email: DEMO_SHARED_ACCOUNT }, DEMO_OFFICE.treasurer))
    expect(treasurer.dashboard.access).toBeNull()
    expect(treasurer.dashboard.pendingTreasurer).toHaveLength(1)
    expect(treasurer).toMatchObject({ canConfirm: true, canRecord: true })
  })
})

describe('l’anteprima', () => {
  const preview = (change: Partial<PaymentInput>, setup: Setup = {}) =>
    previewPayment(office(setup).deps, input(change))

  it('per un socio receduto porta la data del recesso, perché la pagina lo dica prima di registrare', () => {
    expect(preview({ memberNumber: '5' })).toMatchObject({ kind: 'preview', leftOn: '2026-06-30' })
    expect(preview({ memberNumber: '18' })).toMatchObject({ kind: 'preview', leftOn: '' })
  })

  it('un socio con la quota 2025 che paga il 20/10/2026 è in regola per il 2026; un nuovo socio per il 2027', () => {
    expect(preview({ memberNumber: '18', date: '2026-10-20' })).toEqual({
      kind: 'preview',
      validYear: 2026,
      memberName: 'Elisa Santoro',
      hasEmail: true,
      pending: false,
      leftOn: '',
    })
    expect(preview({ memberNumber: '17', date: '2026-10-20' })).toMatchObject({ validYear: 2027 })
    expect(preview({ memberNumber: '', date: '2026-10-20' })).toMatchObject({ validYear: 2027, memberName: '' })
  })

  it('un socio ammesso anni fa, senza quote nel registro, che paga il 20/10/2026 rinnova per il 2026', () => {
    const sheets = demoSociSheets()
    const [header, ...members] = sheets[SOCI_SHEETS.members.name] ?? []
    const riva = members.find((row) => row[header?.indexOf('numero') ?? 0] === 17)
    if (riva) riva[header?.indexOf('ammesso il') ?? 0] = '2020-03-14'
    expect(preview({ memberNumber: '17', date: '2026-10-20' }, { sheets })).toMatchObject({ validYear: 2026 })
  })

  it('con «la regola di ottobre vale anche per chi rinnova in ritardo» a sì, il rinnovo tardivo vale per il 2027', () => {
    const sheets = demoSociSheets()
    const settings = sheets[SOCI_SHEETS.settings.name] ?? []
    const rule = settings.find((row) => String(row[0]).startsWith('la regola di ottobre'))
    if (rule) rule[1] = 'sì'
    expect(preview({ memberNumber: '18', date: '2026-10-20' }, { sheets })).toMatchObject({ validYear: 2027 })
  })

  it('un nuovo socio del 14/10 vale per l’anno in corso, del 15/10 per l’anno dopo; il giorno si cambia', () => {
    expect(preview({ memberNumber: '17', date: '2026-10-14' })).toMatchObject({ validYear: 2026 })
    expect(preview({ memberNumber: '17', date: '2026-10-15' })).toMatchObject({ validYear: 2027 })
    const sheets = demoSociSheets()
    const day = (sheets[SOCI_SHEETS.settings.name] ?? []).find((row) => row[0] === 'giorno di cambio anno')
    if (day) day[1] = '1 ottobre'
    expect(preview({ memberNumber: '17', date: '2026-10-05' }, { sheets })).toMatchObject({ validYear: 2027 })
  })

  it('dice se il socio non ha la mail e se il pagamento va in attesa del tesoriere; non scrive niente', () => {
    expect(preview({ memberNumber: '15' })).toMatchObject({ hasEmail: false, pending: false })
    const { deps, writes } = office({ email: DEMO_SHARED_ACCOUNT })
    expect(previewPayment(deps, input({ person: DEMO_OFFICE.partTime }))).toMatchObject({ pending: true })
    expect(writes).toEqual([])
  })

  it('non controlla il doppione, ma fa gli stessi controlli dei campi', () => {
    expect(preview({ memberNumber: '1', date: '2026-03-01' })).toMatchObject({ kind: 'preview', validYear: 2026 })
    expect(preview({ amount: '0' })).toMatchObject({ kind: 'invalid', field: 'amount' })
  })
})

describe('la registrazione', () => {
  it('un bonifico: id P-AAAA-NNNN, la riga nel registro, il socio in regola, la mail', () => {
    const { deps, sheets, mails } = office()
    const result = recordPayment(deps, input())
    expect(result).toMatchObject({
      kind: 'recorded',
      payment: {
        id: 'P-2026-0016',
        memberNumber: '18',
        validYear: 2026,
        amount: 30,
        date: '2026-11-03',
        method: 'transfer',
        reference: '9001',
        recordedBy: DEMO_OFFICE.secretary,
        recordedOn: '2026-11-05',
        status: 'recorded',
      },
      memberName: 'Elisa Santoro',
      pending: false,
      status: 'inGoodStanding',
      mail: 'sent',
    })
    expect(statusOf(viewOf(result), '18')).toBe('inGoodStanding')
    const row = paymentRows(sheets).at(-1)
    expect(row).toEqual([
      'P-2026-0016',
      18,
      2026,
      30,
      '2026-11-03',
      'bonifico',
      '9001',
      '',
      DEMO_OFFICE.secretary,
      DEMO_EMAILS.office,
      '2026-11-05',
      '',
      'registrato',
      '',
      'schermo-1',
    ])
    expect(mails).toEqual([
      {
        to: 'elisa.santoro@example.org',
        name: 'Segreteria RAMI',
        replyTo: 'segreteria@retemicrofarm.it',
        subject: 'Quota ricevuta, sei in regola',
        body: expect.stringContaining(
          'quota di 30 € per il 2026: bonifico del 03/11/2026, rif. 9001.\nNumero del pagamento: P-2026-0016.',
        ),
        // Da T9 la ricevuta porta il link personale, a chi dopo il pagamento può entrare.
        htmlBody: expect.stringContaining('Apri la Bussola</a>'),
      },
    ])
  })

  it('la conferma e la ricevuta dicono lo stato vero: una quota di un anno passato non mette in regola', () => {
    const { deps, mails } = office()
    const result = recordPayment(deps, input({ memberNumber: '4', date: '2025-12-01', reference: '7001' }))
    expect(result).toMatchObject({ kind: 'recorded', payment: { validYear: 2025 }, status: 'dueForRenewal' })
    expect(mails.map((mail) => mail.subject)).toEqual(['Quota ricevuta'])
  })

  it('un socio receduto: il pagamento si registra, la conferma lo dice, la ricevuta non dice «sei in regola»', () => {
    const { deps, mails } = office()
    const result = recordPayment(deps, input({ memberNumber: '5', reference: '7002' }))
    expect(result).toMatchObject({ kind: 'recorded', status: 'left', mail: 'sent' })
    expect(mails.map((mail) => mail.subject)).toEqual(['Quota ricevuta'])
  })

  it('l’importo si legge anche con la virgola o il punto', () => {
    for (const amount of ['30,50', '30.50', ' 30,5 €']) {
      const result = recordPayment(office().deps, input({ amount }))
      expect(result.kind === 'recorded' && result.payment.amount, amount).toBe(30.5)
    }
  })

  it('il doppio tocco: la stessa registrazione ripetuta vale una, una riga e una mail', () => {
    const { deps, sheets, mails, locks } = office()
    const first = recordPayment(deps, input())
    const second = recordPayment(deps, input())
    expect(second).toMatchObject({ kind: 'recorded', mail: 'none' })
    expect(second.kind === 'recorded' && second.payment).toEqual(first.kind === 'recorded' && first.payment)
    expect(paymentRows(sheets)).toHaveLength(31)
    expect(mails).toHaveLength(1)
    // Le due registrazioni, e il link della ricevuta della prima (T9).
    expect(locks()).toBe(3)
    const third = recordPayment(deps, input({ requestKey: 'schermo-2', memberNumber: '17' }))
    expect(third.kind === 'recorded' && third.payment.id).toBe('P-2026-0017')
  })

  it('la stessa chiave con altri dati non dice «registrato»: dice cosa è entrato e come rimediare', () => {
    const { deps, sheets, mails } = office()
    recordPayment(deps, input())
    const changes: Partial<PaymentInput>[] = [
      { amount: '60' },
      { memberNumber: '17' },
      { date: '2026-11-02' },
      { reference: '9002' },
      { method: 'cash', reference: '', collectedBy: 'Ugo Bassi' },
    ]
    for (const change of changes)
      expect(recordPayment(deps, input(change)), JSON.stringify(change)).toEqual({
        kind: 'error',
        message:
          'Questa registrazione è già entrata con altri dati: P-2026-0016, 30 € per Elisa Santoro. Se era sbagliata, annullala dalla scheda del socio, poi registra di nuovo.',
      })
    expect(paymentRows(sheets)).toHaveLength(31)
    expect(mails).toHaveLength(1)
    // Gli stessi dati scritti in un altro modo sono la stessa registrazione.
    expect(recordPayment(deps, input({ amount: '30,00 €', reference: ' 9001 ' }))).toMatchObject({ kind: 'recorded' })
  })

  it('un possibile doppione, stesso socio e stesso anno, si ferma subito e non scrive niente', () => {
    const { deps, sheets, writes } = office()
    expect(recordPayment(deps, input({ memberNumber: '1', date: '2026-03-01', reference: '7777' }))).toEqual({
      kind: 'duplicate',
      existing: expect.objectContaining({ id: 'P-2026-0001', validYear: 2026 }),
      memberName: 'Lucia Abate',
      recordedByText: 'dal segretario',
      yearIfAnother: 2027,
    })
    expect(paymentRows(sheets)).toHaveLength(30)
    expect(writes).toEqual([])
  })

  it('un possibile doppione per lo stesso riferimento, con un anno diverso', () => {
    const result = recordPayment(office().deps, input({ memberNumber: '7', date: '2026-03-01', reference: '60004' }))
    expect(result).toMatchObject({ kind: 'duplicate', existing: { id: 'P-2026-0004', validYear: 2027 } })
  })

  it('chi l’ha registrato: il tesoriere, il libro soci, oppure il nome', () => {
    const duplicateOf = (memberNumber: string, date: string, method: 'transfer' | 'cash' = 'transfer') => {
      const result = recordPayment(
        office().deps,
        input({ memberNumber, date, method, reference: method === 'cash' ? '' : '1', collectedBy: 'Ugo Bassi' }),
      )
      return result.kind === 'duplicate' ? result.recordedByText : result.kind
    }
    expect(duplicateOf('6', '2026-11-01', 'cash')).toBe('dal tesoriere')
    expect(duplicateOf('11', '2026-11-01')).toBe('dal libro soci')
    expect(duplicateOf('19', '2024-05-01')).toBe('da Franco Neri')
  })

  it('lo stesso riferimento per due soci diversi non è mai un doppione', () => {
    const result = recordPayment(office().deps, input({ memberNumber: '18', reference: '55001' }))
    expect(result).toMatchObject({ kind: 'recorded' })
  })

  it('«È un altro pagamento» vuole la nota, e registra per il primo anno libero con la nota', () => {
    const { deps, sheets } = office()
    const another = input({ memberNumber: '1', date: '2026-03-01', notADuplicate: true })
    expect(recordPayment(deps, another)).toEqual({
      kind: 'invalid',
      field: 'note',
      message: 'Scrivi una nota, per esempio «quota di due anni».',
    })
    const result = recordPayment(deps, { ...another, note: 'quota di due anni' })
    expect(result).toMatchObject({ kind: 'recorded', payment: { validYear: 2027, note: 'quota di due anni' } })
    expect(cell(paymentRows(sheets).at(-1), 'motivo o nota')).toBe('quota di due anni')
  })

  it('i campi sbagliati, coi messaggi del flusso D', () => {
    const { deps, sheets } = office()
    const cases: [Partial<PaymentInput>, string, string][] = [
      [
        { memberNumber: '99' },
        'member',
        'Nessun socio con il numero 99. Prova col numero socio o solo col cognome. Se non è un socio, registra senza socio.',
      ],
      [{ amount: 'trenta' }, 'amount', "Scrivi l'importo in euro, per esempio 30."],
      [{ amount: '0' }, 'amount', "Scrivi l'importo in euro, per esempio 30."],
      [{ amount: '-30' }, 'amount', "Scrivi l'importo in euro, per esempio 30."],
      [{ date: '2026-02-30' }, 'date', 'Scrivi la data della contabile.'],
      [{ date: '' }, 'date', 'Scrivi la data della contabile.'],
      [{ date: '2026-11-06' }, 'date', 'La data non può essere nel futuro.'],
      [{ reference: ' ' }, 'reference', 'Manca il riferimento del bonifico: lo trovi sulla contabile.'],
      [{ method: 'cash', reference: '', collectedBy: '' }, 'collectedBy', 'Scrivi chi ha incassato.'],
    ]
    for (const [change, field, message] of cases)
      expect(recordPayment(deps, input(change)), JSON.stringify(change)).toEqual({ kind: 'invalid', field, message })
    expect(paymentRows(sheets)).toHaveLength(30)
  })

  it('senza socio va in «Da abbinare», chiunque lo registri, e non manda mail', () => {
    const { deps, sheets, mails } = office()
    expect(recordPayment(deps, input({ memberNumber: '' }))).toMatchObject({
      kind: 'recorded',
      payment: { memberNumber: '', status: 'recorded' },
      memberName: '',
      mail: 'none',
    })
    expect(cell(paymentRows(sheets).at(-1), 'numero socio')).toBe('')
    const shared = office({ email: DEMO_SHARED_ACCOUNT })
    const result = recordPayment(shared.deps, input({ person: DEMO_OFFICE.partTime, memberNumber: '' }))
    expect(result).toMatchObject({ kind: 'recorded', payment: { memberNumber: '' }, mail: 'none' })
    expect(mails).toEqual([])
  })

  it('chi non ha «può registrare pagamenti»: in attesa del tesoriere, non conta, niente mail', () => {
    const { deps, sheets, mails } = office({ email: DEMO_SHARED_ACCOUNT })
    const result = recordPayment(deps, input({ person: DEMO_OFFICE.partTime }))
    expect(result).toMatchObject({
      kind: 'recorded',
      payment: { status: 'pendingTreasurer', recordedBy: DEMO_OFFICE.partTime },
      pending: true,
      mail: 'none',
    })
    expect(statusOf(viewOf(result), '18')).toBe('dueForRenewal')
    expect(cell(paymentRows(sheets).at(-1), 'stato')).toBe('in attesa del tesoriere')
    expect(cell(paymentRows(sheets).at(-1), 'account')).toBe(DEMO_SHARED_ACCOUNT)
    expect(mails).toEqual([])
  })

  it('i contanti: «chi incassa» è chi ha incassato davvero, «registrato da» chi registra', () => {
    const { deps, sheets, mails } = office({ email: DEMO_SHARED_ACCOUNT })
    const cash = input({ person: DEMO_OFFICE.treasurer, method: 'cash', reference: '9001', collectedBy: 'Luisa' })
    const result = recordPayment(deps, cash)
    expect(result).toMatchObject({
      kind: 'recorded',
      payment: { method: 'cash', reference: '', collectedBy: 'Luisa', recordedBy: DEMO_OFFICE.treasurer },
    })
    // Il tesoriere può confermare: i contanti che registra li ha in mano (la regola è di T4).
    expect(cell(paymentRows(sheets).at(-1), 'contanti ricevuti il')).toBe('2026-11-05')
    expect(mails[0]?.body).toContain(
      'contanti del 03/11/2026.\nNumero del pagamento: P-2026-0016.\nQuesta mail vale come ricevuta.',
    )
    const bySecretary = office()
    recordPayment(bySecretary.deps, { ...cash, person: '' })
    expect(cell(paymentRows(bySecretary.sheets).at(-1), 'contanti ricevuti il')).toBe('')
  })

  it('la mail: noEmail per chi non ce l’ha; failed se l’invio cade, e il pagamento resta registrato', () => {
    expect(recordPayment(office().deps, input({ memberNumber: '15', date: '2025-12-01' }))).toMatchObject({
      mail: 'noEmail',
    })
    const { deps, sheets } = office({ mailFails: true })
    const result = recordPayment(deps, input())
    expect(result).toMatchObject({ kind: 'recorded', mail: 'failed' })
    expect(paymentRows(sheets)).toHaveLength(31)
    expect(statusOf(viewOf(result), '18')).toBe('inGoodStanding')
  })

  it('dopo la registrazione i numeri dei soci vanno su KV, senza nomi; con KV irraggiungibile la registrazione resta e «Oggi» lo dice finché non riesce', () => {
    const { deps, kv, sheets } = office()
    const result = recordPayment(deps, input())
    expect(result).toMatchObject({ kind: 'recorded' })
    // Da T9 anche chi entra: l'elenco degli ingressi e le impronte dei link, che cambiano ancora col link della ricevuta.
    expect(kv.writes).toEqual([MEMBERS_KEY, ENTRY_KEY, LINKS_KEY, LINKS_KEY])
    const published = JSON.parse(kv.values.get(MEMBERS_KEY) ?? '{}')
    expect(published.counts).toEqual({ ...DEMO_SOCI_COUNTS, inGoodStanding: 12, dueForRenewal: 3 })
    expect(JSON.stringify(published)).not.toContain('Santoro')
    expect(viewOf(result).dashboard.publication).toEqual({ pendingSince: '', error: '' })

    const down = office({ kvDown: true })
    const again = recordPayment(down.deps, input({ memberNumber: '2', reference: '9002' }))
    expect(again).toMatchObject({ kind: 'recorded', mail: 'sent' })
    expect(paymentRows(down.sheets)).toHaveLength(31)
    expect(paymentRows(sheets)).toHaveLength(31)
    expect(viewOf(again).dashboard.publication).toEqual({
      pendingSince: '2026-11-05',
      error: 'KV ha risposto 503 scrivendo v1/soci.json: Service Unavailable',
    })
    expect(down.state.get(MEMBERS_PUBLICATION_KEY)).toContain('2026-11-05')
    // Quando KV torna, la prima pubblicazione cancella l'avviso.
    down.kv.down = false
    const later = cancelPayment(down.deps, { person: '', paymentId: 'P-2026-0016', reason: 'x' })
    expect(viewOf(later).dashboard.publication).toEqual({ pendingSince: '', error: '' })
    expect(down.kv.writes).toEqual([MEMBERS_KEY, ENTRY_KEY, LINKS_KEY])
  })

  it('senza KV configurato la segreteria registra lo stesso, e non pubblica', () => {
    const { deps, sheets } = office()
    const result = recordPayment({ ...deps, kv: null }, input())
    expect(result).toMatchObject({ kind: 'recorded', mail: 'sent' })
    expect(paymentRows(sheets)).toHaveLength(31)
  })

  it('un lucchetto occupato diventa un errore da riprovare', () => {
    const { deps, sheets } = office()
    const busy: OfficeDeps = {
      ...deps,
      withLock: () => {
        throw new (class extends Error {})('occupato')
      },
    }
    expect(() => recordPayment(busy, input())).toThrow('occupato')
    expect(paymentRows(sheets)).toHaveLength(30)
  })
})

describe('annullare e cambiare l’anno', () => {
  it('annullato col motivo: il socio torna allo stato di prima, e il pagamento resta nel registro', () => {
    const { deps, sheets } = office()
    recordPayment(deps, input())
    const result = cancelPayment(deps, { person: '', paymentId: 'P-2026-0016', reason: 'contabile di un altro socio' })
    expect(statusOf(viewOf(result), '18')).toBe('dueForRenewal')
    const row = paymentRows(sheets).at(-1)
    expect(cell(row, 'stato')).toBe('annullato')
    expect(cell(row, 'motivo o nota')).toBe('Annullato il 05/11/2026 da Carla Segre: contabile di un altro socio')
    const santoro = viewOf(result).members.find((member) => member.number === '18')
    expect(santoro?.payments[0]).toMatchObject({ id: 'P-2026-0016', status: 'cancelled' })
  })

  it('l’anno cambiato col motivo: lo stato segue l’anno nuovo, e il motivo si aggiunge alla nota', () => {
    const { deps, sheets } = office()
    recordPayment(deps, input({ note: 'dalla contabile' }))
    const result = changePaymentYear(deps, {
      person: '',
      paymentId: 'P-2026-0016',
      validYear: 2027,
      reason: 'la quota 2026 l’aveva già pagata in contanti',
    })
    expect(statusOf(viewOf(result), '18')).toBe('paidAhead')
    const row = paymentRows(sheets).at(-1)
    expect(cell(row, "vale per l'anno")).toBe(2027)
    expect(cell(row, 'motivo o nota')).toBe(
      'dalla contabile\nAnno cambiato da 2026 a 2027 il 05/11/2026 da Carla Segre: la quota 2026 l’aveva già pagata in contanti',
    )
  })

  it('solo chi ha «può registrare pagamenti», col motivo, su un pagamento che c’è e non è annullato', () => {
    const shared = office({ email: DEMO_SHARED_ACCOUNT })
    expect(cancelPayment(shared.deps, { person: DEMO_OFFICE.partTime, paymentId: 'P-2026-0001', reason: 'x' })).toEqual(
      {
        kind: 'error',
        message: 'Annullare un pagamento o cambiarne l’anno spetta a chi ha «può registrare pagamenti» in «Accessi».',
      },
    )
    const { deps, writes } = office()
    expect(cancelPayment(deps, { person: '', paymentId: 'P-2026-0001', reason: ' ' })).toEqual({
      kind: 'invalid',
      field: 'reason',
      message: 'Scrivi il motivo.',
    })
    expect(cancelPayment(deps, { person: '', paymentId: 'P-2026-9999', reason: 'x' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'Non trovo il pagamento P-2026-9999.',
    })
    expect(changePaymentYear(deps, { person: '', paymentId: 'P-2026-0006', validYear: 2027, reason: 'x' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'Il pagamento P-2026-0006 è annullato.',
    })
    expect(writes).toEqual([])
  })

  it('l’anno nuovo non può essere un anno che il socio ha già pagato, se quel pagamento non è annullato', () => {
    const { deps, writes } = office()
    const change = (paymentId: string, validYear: number) =>
      changePaymentYear(deps, { person: '', paymentId, validYear, reason: 'x' })
    expect(change('P-2026-0011', 2027)).toEqual({
      kind: 'invalid',
      field: 'validYear',
      message: 'Il socio ha già un pagamento per il 2027 (P-2026-0012): annullalo, o scegli un altro anno.',
    })
    expect(writes).toEqual([])
    cancelPayment(deps, { person: '', paymentId: 'P-2026-0012', reason: 'x' })
    expect(change('P-2026-0011', 2027)).toMatchObject({ kind: 'done' })
  })

  it('l’anno nuovo è un intero fra il 2000 e l’anno di oggi più 5', () => {
    const { deps } = office()
    const change = (validYear: number) =>
      changePaymentYear(deps, { person: '', paymentId: 'P-2026-0001', validYear, reason: 'x' })
    for (const year of [1999, 2032, 2026.5, Number.NaN])
      expect(change(year), String(year)).toEqual({
        kind: 'invalid',
        field: 'validYear',
        message: 'Scegli un anno fra 2000 e 2031.',
      })
    expect(change(2026)).toEqual({ kind: 'invalid', field: 'validYear', message: 'Il pagamento vale già per il 2026.' })
    expect(change(2031)).toMatchObject({ kind: 'done' })
  })
})

it('nessuna chiamata scrive in «Accessi»', () => {
  const { deps, writes } = office()
  openOffice(deps, '')
  previewPayment(deps, input())
  recordPayment(deps, input())
  recordPayment(deps, input({ memberNumber: '1', date: '2026-03-01' }))
  changePaymentYear(deps, { person: '', paymentId: 'P-2026-0016', validYear: 2027, reason: 'x' })
  cancelPayment(deps, { person: '', paymentId: 'P-2026-0016', reason: 'x' })
  expect(writes.length).toBeGreaterThan(0)
  expect(writes).not.toContain(SOCI_SHEETS.access.name)
})

describe('«Oggi»', () => {
  const dashboard = viewOf(open()).dashboard

  it('da abbinare, in attesa del tesoriere, contanti da consegnare col totale, l’ultima registrazione', () => {
    expect(
      dashboard.toMatch.map((item) => (item.kind === 'bankWithoutPayment' ? item.line.reason : item.payment.id)),
    ).toEqual(['quota Verdi', 'P-2026-0015'])
    expect(dashboard.matchedLines).toBe(3)
    expect(dashboard.bank).toEqual({ lines: 4, outflows: 0, lastDate: '2026-11-02', raduno: [], notDues: [] })
    expect(dashboard.pendingTreasurer.map((payment) => [payment.id, payment.memberName])).toEqual([
      ['P-2026-0007', 'Giorgio Mancini'],
    ])
    expect(dashboard.cashToDeliver.payments.map((payment) => [payment.id, payment.memberName])).toEqual([
      ['P-2026-0003', 'Luca Fabbri'],
      ['P-2026-0007', 'Giorgio Mancini'],
    ])
    expect(dashboard.cashToDeliver.total).toBe(60)
    expect(dashboard.lastRecording).toEqual({ id: 'P-2026-0007', on: '2026-10-30', daysAgo: 6 })
    expect(LAST_RECORDING_DAYS).toBe(7)
  })

  it('un’ultima registrazione di più di 7 giorni fa si vede dai giorni; le quote del libro soci non sono registrazioni', () => {
    const sheets = demoSociSheets()
    const rows = sheets[SOCI_SHEETS.payments.name] ?? []
    const recordedOn = SOCI_SHEETS.payments.columns.indexOf('registrato il')
    for (const row of rows.slice(1)) if (String(row[recordedOn]) > '2026-10-20') row[recordedOn] = '2026-10-20'
    const { lastRecording } = viewOf(open({ sheets })).dashboard
    expect(lastRecording).toMatchObject({ on: '2026-10-20', daysAgo: 16 })
    expect(lastRecording && lastRecording.daysAgo > LAST_RECORDING_DAYS).toBe(true)
  })

  it('le scadenze da guardare, con chi le segue e il ritardo: un adempimento passato da 3 giorni è in ritardo di 3', () => {
    const content = demoSheets(DEMO_SOCI_NOW)
    content[SHEETS.deadlines.name]?.push([
      'SCA-0020',
      'Bilancio al Direttivo',
      'adempimento',
      '2026-11-02',
      'il tesoriere',
      '',
      '',
      'no',
    ])
    const { deadlines } = viewOf(open({ content })).dashboard
    expect(deadlines.map((deadline) => [deadline.id, deadline.lateByDays])).toEqual([
      ['SCA-0001', 5],
      ['SCA-0020', 3],
      ['SCA-0008', null],
      ['SCA-0002', null],
      ['SCA-0003', null],
      ['SCA-0004', null],
    ])
    expect(deadlines[1]).toMatchObject({ what: 'Bilancio al Direttivo', ownerRole: 'il tesoriere', daysLeft: -3 })
  })

  const sharedAccountWarning =
    'L’account segreteria.condivisa@example.org ha due righe in «Accessi», e una può confermare: così si può confermare un proprio pagamento.'

  it('«Da controllare»: la scadenza senza nessuno, le righe della banca che non si leggono, uguali o con un altro importo', () => {
    expect(dashboard.toCheck).toEqual([
      'La scadenza «Nomina per la piattaforma della newsletter» non ha nessuno che la segua.',
      sharedAccountWarning,
    ])
    const sheets = demoSociSheets()
    sheets[SOCI_SHEETS.bank.name]?.push(
      ['ieri', 30, 'Quota', '', '', ''],
      ['2026-11-02', 30, 'quota Verdi', 'TRN 90210', '', ''],
      // Due bonifici uguali senza riferimento: possono essere due quote vere, nessuna si scarta.
      ['2026-11-03', 30, 'Quota RAMI 2026', '', '', ''],
      ['2026-11-03', 30, 'Quota RAMI 2026', '', '', ''],
      ['2026-11-04', -1.5, 'Commissione', '', '', ''],
      ['2026-11-04', -1.5, 'Commissione', '', '', ''],
      // Il riferimento di P-2026-0008 e P-2026-0009 (60 € in due quote), ma con un altro importo.
      ['2026-11-04', 30, 'quota Neri', 'TRN 55001', '', ''],
      // Il socio 16 ha registrato due quote da 30 € il 02/04: 300 € con «socio n. 16» non tornano.
      ['2026-04-05', 300, 'quota socio n. 16', '', '', ''],
    )
    const { toCheck, toMatch, bank } = viewOf(open({ sheets })).dashboard
    expect(toCheck).toEqual([
      '«Estratto conto», riga 6: la data non si legge.',
      'Due righe uguali il 02/11/2026 («Estratto conto», righe 5 e 7): controlla che non sia la stessa incollata due volte.',
      'Due righe uguali il 03/11/2026 («Estratto conto», righe 8 e 9): controlla che non sia la stessa incollata due volte.',
      'Riferimento uguale, importo diverso: «Estratto conto», riga 12 (30 €) e P-2026-0008, P-2026-0009 (60 €).',
      'Socio n. 16 nei 7 giorni, importo diverso: «Estratto conto», riga 13 (300 €) e P-2026-0011, P-2026-0012 (60 €). Se non è una quota (una donazione, le magliette), scrivi il motivo nella colonna «ignorato perché» della stessa riga.',
      'La scadenza «Nomina per la piattaforma della newsletter» non ha nessuno che la segua.',
      sharedAccountWarning,
    ])
    // Le uscite non sono quote di soci: si contano a parte, e non sono da controllare.
    expect(bank).toMatchObject({ lines: 12, outflows: 2 })
    // Le righe uguali entrano tutte in «Da abbinare»; quelle con l'importo diverso no.
    expect(toMatch.map((item) => (item.kind === 'bankWithoutPayment' ? item.line.index : item.kind))).toEqual([
      4,
      6,
      7,
      8,
      'paymentWithoutMember',
    ])
  })

  it('con le uscite, le righe uguali abbinate e l’account a posto, «Da controllare» torna vuota', () => {
    const sheets = demoSociSheets()
    // Il tesoriere sul suo account, e nessuna riga della banca senza pagamento.
    for (const row of sheets[SOCI_SHEETS.access.name] ?? [])
      if (row[0] === DEMO_OFFICE.treasurer) row[1] = 'tesoriere@example.org'
    sheets[SOCI_SHEETS.bank.name]?.splice(3, 2)
    sheets[SOCI_SHEETS.bank.name]?.push(
      ['2026-10-31', -1.5, 'Commissione', '', '', ''],
      ['2026-10-31', -1.5, 'Commissione', '', '', ''],
      ['2026-10-31', 0, 'Storno', '', '', ''],
      // La quota di due anni del socio 16: due righe uguali, abbinate tutte e due.
      ['2026-04-03', 30, 'quota socio n. 16', '', '', ''],
      ['2026-04-03', 30, 'quota socio n. 16', '', '', ''],
      // Due bonifici uguali senza riferimento né «socio n.» di più di 45 giorni fa: non si abbinano mai, restano in
      // «Da abbinare» ma non sono più da controllare (M14).
      ['2026-09-01', 30, 'Bonifico quota', '', '', ''],
      ['2026-09-01', 30, 'Bonifico quota', '', '', ''],
    )
    const content = demoSheets(DEMO_SOCI_NOW)
    const owner = SHEETS.deadlines.columns.indexOf('chi segue (ruolo)')
    for (const row of content[SHEETS.deadlines.name] ?? []) if (row[0] === 'SCA-0003') row[owner] = 'il segretario'
    const { toCheck, bank, toMatch } = viewOf(open({ sheets, content })).dashboard
    expect(toCheck).toEqual([])
    expect(bank).toMatchObject({ outflows: 3 })
    expect(
      toMatch.filter((item) => item.kind === 'bankWithoutPayment' && item.line.date === '2026-09-01'),
    ).toHaveLength(2)
  })

  it('l’avviso sull’account lo vede solo il segretario, e solo se chi non registra divide l’account con chi conferma', () => {
    // Il segretario, che cura «Accessi», lo vede; il tesoriere sull'account condiviso no.
    expect(viewOf(open()).dashboard.toCheck).toContain(sharedAccountWarning)
    const treasurer = viewOf(open({ email: DEMO_SHARED_ACCOUNT }, DEMO_OFFICE.treasurer))
    expect(treasurer.dashboard.toCheck).not.toContain(sharedAccountWarning)
    // Se anche la part-time registra, i suoi pagamenti non aspettano «Conferma»: niente da confermare per sé.
    const sheets = demoSociSheets()
    for (const row of sheets[SOCI_SHEETS.access.name] ?? []) if (row[0] === DEMO_OFFICE.partTime) row[4] = 'sì'
    expect(viewOf(open({ sheets })).dashboard.toCheck).not.toContain(sharedAccountWarning)
  })

  it('un account con due righe in «Accessi» di cui una può confermare sta in «Da controllare»; con account diversi no', () => {
    const sheets = demoSociSheets()
    const access = sheets[SOCI_SHEETS.access.name] ?? []
    // La riga del tesoriere, che può confermare, sul suo account.
    const treasurer = access.find((row) => row[0] === DEMO_OFFICE.treasurer)
    if (treasurer) treasurer[1] = 'tesoriere@example.org'
    expect(viewOf(open({ sheets })).dashboard.toCheck).not.toContain(sharedAccountWarning)
    // Due righe sullo stesso account, nessuna può confermare: niente da segnalare.
    const neither = demoSociSheets()
    for (const row of neither[SOCI_SHEETS.access.name] ?? []) if (row[0] === DEMO_OFFICE.treasurer) row[5] = 'no'
    expect(viewOf(open({ sheets: neither })).dashboard.toCheck).not.toContain(sharedAccountWarning)
  })

  it('«Salute» del Foglio contenuti, una riga per pezzo, con le date nel fuso di Roma', () => {
    const content = demoSheets(DEMO_SOCI_NOW)
    content[SHEETS.health.name]?.push(
      [
        'Istantanea riservata (v1/riservata.json)',
        'a posto',
        new Date('2026-11-05T08:50:00Z'),
        new Date('2026-11-04T17:00:00Z'),
        'Pubblicata: era cambiata.',
      ],
      [
        'Ultima registrazione di un pagamento',
        'a posto',
        new Date('2026-11-05T08:50:00Z'),
        '30/10/2026',
        'P-2026-0007.',
      ],
    )
    const { health } = viewOf(open({ content })).dashboard
    expect(health).toEqual([
      {
        piece: 'Istantanea riservata (v1/riservata.json)',
        status: 'a posto',
        checkedOn: formatInstant(new Date('2026-11-05T08:50:00Z')),
        updatedOn: formatInstant(new Date('2026-11-04T17:00:00Z')),
        note: 'Pubblicata: era cambiata.',
      },
      {
        piece: 'Ultima registrazione di un pagamento',
        status: 'a posto',
        checkedOn: formatInstant(new Date('2026-11-05T08:50:00Z')),
        updatedOn: '30/10/2026',
        note: 'P-2026-0007.',
      },
    ])
  })

  it('senza il Foglio contenuti, o se non si legge, lo dice e il resto c’è', () => {
    const none = viewOf(open({ content: null })).dashboard
    expect(none.contentProblem).toBe('Il Foglio contenuti non è collegato.')
    expect(none.deadlines).toEqual([])
    expect(none.pendingTreasurer).toHaveLength(1)
    const broken = viewOf(open({ content: {} })).dashboard
    expect(broken.contentProblem).toBe('')
    expect(broken.toCheck).toContain('Manca la scheda «Scadenze».')
  })

  it('dati 2 impegni «da scrivere», «Oggi» dice «Impegni da scrivere: 2»; senza la scheda niente', () => {
    expect(viewOf(open()).dashboard.commitmentsToWrite).toBe(2)
    const content = demoSheets(DEMO_SOCI_NOW)
    const rows = content[SHEETS.commitments.name] ?? []
    const status = SHEETS.commitments.columns.indexOf('stato')
    for (const row of rows.slice(1)) if (row[status] === 'da scrivere') row[status] = 'proposto'
    expect(viewOf(open({ content })).dashboard.commitmentsToWrite).toBe(0)
    delete content[SHEETS.commitments.name]
    expect(viewOf(open({ content })).dashboard.commitmentsToWrite).toBeNull()
    expect(viewOf(open({ content: null })).dashboard.commitmentsToWrite).toBeNull()
  })

  /** Cambia una cella della scheda «Impegni» del Foglio contenuti, sulla riga dell'impegno. */
  const setCommitment = (content: Record<string, unknown[][]>, id: string, column: string, value: unknown) => {
    const rows = content[SHEETS.commitments.name] ?? []
    const header = rows[0] as string[]
    const row = rows.find((candidate) => candidate[header.indexOf('id')] === id)
    if (!row) throw new Error(`nessun impegno ${id}`)
    row[header.indexOf(column)] = value
  }

  it('«Impegni presi» (T10): i ratificati presi, in corso o consegnati, coi numeri come stanno in «Soci»', () => {
    // Nel Foglio di prova i soci vanno da 1 a 20: il 34 e il 56 degli impegni non ci sono.
    expect(viewOf(open()).dashboard.commitmentsTaken).toEqual([
      {
        id: 'IMP-0007',
        title: 'Banco dei semi agli scambi',
        assignee: { number: '34', name: '', leftOn: '' },
        substitute: null,
      },
      {
        id: 'IMP-0008',
        title: 'Verbali del Coordinamento',
        assignee: { number: '56', name: '', leftOn: '' },
        substitute: null,
      },
    ])
  })

  it('«Impegni presi»: il nome da «Soci», il receduto con la data, la cella vuota e il nome al posto del numero', () => {
    const content = demoSheets(DEMO_SOCI_NOW)
    setCommitment(content, 'IMP-0007', 'incaricato (numero socio)', '3')
    setCommitment(content, 'IMP-0007', 'sostituto (numero socio)', '5')
    setCommitment(content, 'IMP-0008', 'incaricato (numero socio)', '')
    setCommitment(content, 'IMP-0006', 'stato', 'consegnato')
    setCommitment(content, 'IMP-0006', 'incaricato (numero socio)', 'Sara Carli')
    // Preso ma senza la ratifica: non è ancora un impegno di qualcuno, e resta fuori.
    setCommitment(content, 'IMP-0003', 'stato', 'preso')
    setCommitment(content, 'IMP-0003', 'incaricato (numero socio)', '4')
    const { deps, kv, state } = office({ content })
    const taken = viewOf(openOffice(deps, '')).dashboard.commitmentsTaken
    expect(taken.map((commitment) => commitment.id)).toEqual(['IMP-0006', 'IMP-0007', 'IMP-0008'])
    expect(taken[0]?.assignee).toEqual({ number: '', name: '', leftOn: '' })
    expect(taken[1]).toMatchObject({
      assignee: { number: '3', name: 'Sara Carli', leftOn: '' },
      substitute: { number: '5', name: 'Anna Esposito', leftOn: '2026-06-30' },
    })
    expect(taken[2]?.assignee).toBeNull()
    // I nomi restano nella pagina della segreteria: né in KV né nelle proprietà dello script.
    const stored = JSON.stringify([...kv.values.values(), ...state.values.values()])
    expect(stored).not.toContain('Carli')
    expect(stored).not.toContain('Esposito')
  })

  it('«Impegni presi» è vuoto senza impegni presi, senza la scheda o senza il Foglio contenuti', () => {
    const content = demoSheets(DEMO_SOCI_NOW)
    setCommitment(content, 'IMP-0007', 'stato', 'aperto')
    setCommitment(content, 'IMP-0008', 'stato', 'chiuso')
    expect(viewOf(open({ content })).dashboard.commitmentsTaken).toEqual([])
    delete content[SHEETS.commitments.name]
    expect(viewOf(open({ content })).dashboard.commitmentsTaken).toEqual([])
    expect(viewOf(open({ content: null })).dashboard.commitmentsTaken).toEqual([])
  })

  it('una scheda «Impegni» senza una colonna lo dice in «Da controllare», e le scadenze ci sono', () => {
    const content = demoSheets(DEMO_SOCI_NOW)
    content[SHEETS.commitments.name] = [
      ['id', 'titolo'],
      ['IMP-0001', 'La cura della Bussola'],
    ]
    const { commitmentsToWrite, toCheck, deadlines } = viewOf(open({ content })).dashboard
    expect(commitmentsToWrite).toBeNull()
    expect(toCheck).toContain('«Impegni»: manca la colonna «anno».')
    expect(deadlines.length).toBeGreaterThan(0)
  })

  it('senza la scheda «Estratto conto» lo dice in «Da controllare», e niente è da abbinare dalla banca', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.bank.name]
    const { toCheck, toMatch } = viewOf(open({ sheets })).dashboard
    expect(toCheck[0]).toBe('Manca la scheda «Estratto conto»: la crea setupSoci, dall’editor.')
    expect(toMatch.map((item) => item.kind)).toEqual(['paymentWithoutMember'])
  })

  it('da gennaio ad aprile la riga dei rinnovi, con le parole della Riservata', () => {
    expect(dashboard.renewals).toBeNull()
    expect(dashboard.renewalsLabel).toBe('')
    const { deps } = office()
    const february = viewOf(openOffice({ ...deps, now: new Date('2027-02-01T10:00:00Z') }, '')).dashboard
    expect(february.renewals).toEqual({ year: 2027, renewed: 1, base: 11, percent: 9, until: '03-31' })
    expect(february.renewalsLabel).toBe('Rinnovi 2027: 1 su 11 (9%) · bersaglio: oltre il 92% al 31/3')
  })

  it('il libro soci nel Drive: la data dell’ultimo, e se la copia di stanotte non è riuscita', () => {
    expect(dashboard.register).toEqual({ savedOn: '', url: '', failedOn: '', error: '' })
    const { deps, state } = office()
    state.set(
      REGISTER_STATE_KEY,
      JSON.stringify({
        savedOn: '2026-10-01',
        url: 'https://docs.google.com/spreadsheets/d/x/edit',
        failedOn: '2026-11-01',
        error: 'Drive non risponde',
      }),
    )
    expect(viewOf(openOffice(deps, '')).dashboard.register).toEqual({
      savedOn: '2026-10-01',
      url: 'https://docs.google.com/spreadsheets/d/x/edit',
      failedOn: '2026-11-01',
      error: 'Drive non risponde',
    })
  })
})

describe('«Oggi»: la pulizia dei dati scaduti (T8)', () => {
  const ran = {
    month: '2026-11',
    ranOn: '2026-11-01',
    applied: true,
    counts: [
      { name: '«Invii»', removed: 8, cleared: 0, responses: 0 },
      { name: '«Soci»', removed: 0, cleared: 2, responses: 0 },
    ],
    kept: ['«Invii», riga 7: la data in «mandato il» manca o non torna. La pulizia non la tocca.'],
    failed: ['Modulo «Aggiorna il cantiere»: non risponde'],
  }

  it('prima del primo giro dice che è spenta, e chi la accende', () => {
    expect(viewOf(openOffice(office().deps, '')).dashboard.cleanup).toEqual({
      text: 'È spenta: conta e non toglie niente. La accende chi cura la Bussola. Il primo giro è stanotte.',
      parts: [],
      problems: [],
    })
  })

  it('dopo il giro dice quante righe ha tolto e da dove, e ciò che non è riuscito', () => {
    const { deps, state } = office({ cleanup: true })
    state.set(CLEANUP_STATE_KEY, JSON.stringify(ran))
    expect(viewOf(openOffice(deps, '')).dashboard.cleanup).toEqual({
      text: 'Ultimo giro, 01/11/2026: nel mese ha tolto 8 righe e svuotato i contatti in 2 righe.',
      parts: ['«Invii»: 8 righe', '«Soci»: mail e telefono in 2 righe'],
      problems: ['Modulo «Aggiorna il cantiere»: non risponde'],
    })
  })

  it('con l’interruttore spento conta, e lo dice', () => {
    const { deps, state } = office({ cleanup: false })
    state.set(CLEANUP_STATE_KEY, JSON.stringify({ ...ran, applied: false }))
    expect(viewOf(openOffice(deps, '')).dashboard.cleanup.text).toBe(
      'È spenta: conta e non toglie niente. La accende chi cura la Bussola. Ultimo giro, 01/11/2026: toglierebbe 8 righe e svuoterebbe i contatti in 2 righe.',
    )
  })

  it('le righe in dubbio vanno in «Da controllare»', () => {
    const { deps, state } = office()
    const before = viewOf(openOffice(deps, '')).dashboard.toCheck
    state.set(CLEANUP_STATE_KEY, JSON.stringify(ran))
    const after = viewOf(openOffice(deps, '')).dashboard.toCheck
    expect(after.filter((phrase) => !before.includes(phrase))).toEqual(ran.kept)
    expect(after).toHaveLength(before.length + 1)
  })

  it('uno stato che non si legge vale come nessuno: «Oggi» si apre lo stesso', () => {
    const { deps, state } = office()
    state.set(CLEANUP_STATE_KEY, '{"month":')
    expect(viewOf(openOffice(deps, '')).dashboard.cleanup.text).toMatch(/Il primo giro è stanotte\.$/)
  })
})

describe('«Oggi»: le mail tornate indietro (T11a)', () => {
  const print = (email: string) => sha256Hex(email).slice(0, 16)
  /** Il riassunto del controllo di ogni ora, venti minuti prima di DEMO_SOCI_NOW. */
  const report = {
    checkedAt: '2026-11-05T09:40:00.000Z',
    triedAt: '2026-11-05T09:40:00.000Z',
    failed: false,
    capped: false,
    bounces: [
      { id: 'm1', day: '2026-11-05', status: '5.1.1', members: ['2'], print: print('marco.bellini@example.org') },
      { id: 'm2', day: '2026-11-05', status: '5.2.2', members: ['9'], print: print('chiara.leone@example.org') },
      { id: 'm3', day: '2026-11-04', status: '', members: [], print: '' },
    ],
  }

  it('dal riassunto del giro «Oggi» ha le tre mail tornate, col giorno, il codice e il numero socio', () => {
    const { deps, state } = office()
    state.set(BOUNCE_STATE_KEY, JSON.stringify(report))
    expect(viewOf(openOffice(deps, '')).dashboard.bounced).toEqual({
      checkedAt: formatInstant(new Date('2026-11-05T09:40:00Z')),
      failedAt: '',
      stale: false,
      capped: false,
      mails: [
        {
          day: '2026-11-05',
          status: '5.1.1',
          members: [{ number: '2', corrected: false, noEmail: false }],
          noAddress: false,
        },
        {
          day: '2026-11-05',
          status: '5.2.2',
          members: [{ number: '9', corrected: false, noEmail: false }],
          noAddress: false,
        },
        { day: '2026-11-04', status: '', members: [], noAddress: false },
      ],
    })
  })

  it('cambiata la mail del socio in «Soci», la sua mail tornata risulta corretta', () => {
    const sheets = demoSociSheets()
    const mail = SOCI_SHEETS.members.columns.indexOf('mail')
    const row = sheets[SOCI_SHEETS.members.name]?.find((cells) => cells[0] === 2)
    if (row) row[mail] = 'marco.bellini@example.net'
    const { deps, state } = office({ sheets })
    state.set(BOUNCE_STATE_KEY, JSON.stringify(report))
    expect(viewOf(openOffice(deps, '')).dashboard.bounced?.mails[0]?.members).toEqual([
      { number: '2', corrected: true, noEmail: false },
    ])
  })

  it('svuotata la mail del socio in «Soci», la sua mail tornata dice che il socio non ha più un indirizzo', () => {
    const sheets = demoSociSheets()
    const mail = SOCI_SHEETS.members.columns.indexOf('mail')
    const row = sheets[SOCI_SHEETS.members.name]?.find((cells) => cells[0] === 2)
    if (row) row[mail] = ''
    const { deps, state } = office({ sheets })
    state.set(BOUNCE_STATE_KEY, JSON.stringify(report))
    expect(viewOf(openOffice(deps, '')).dashboard.bounced?.mails[0]?.members).toEqual([
      { number: '2', corrected: true, noEmail: true },
    ])
  })

  it('prima del primo controllo «Oggi» non ha mail tornate da dire', () => {
    expect(viewOf(open()).dashboard.bounced).toBeNull()
  })

  it('un riassunto che non si legge non ferma «Oggi»', () => {
    const { deps, state } = office()
    state.set(BOUNCE_STATE_KEY, '{rotto')
    expect(viewOf(openOffice(deps, '')).dashboard.bounced).toBeNull()
  })

  it('un riassunto con voci rotte non ferma «Oggi»: le voci rotte si saltano', () => {
    const { deps, state } = office()
    state.set(BOUNCE_STATE_KEY, JSON.stringify({ ...report, bounces: [null, { day: '2026-11-05', members: 'x' }] }))
    expect(viewOf(openOffice(deps, '')).dashboard.bounced?.mails).toEqual([])
  })
})

describe('la conferma del tesoriere e i contanti', () => {
  const treasurer = () => office({ email: DEMO_SHARED_ACCOUNT })
  const asTreasurer = { person: DEMO_OFFICE.treasurer }

  it('confermare un pagamento in attesa lo fa contare, il socio cambia stato e parte la ricevuta', () => {
    const { deps, sheets, mails } = treasurer()
    expect(statusOf(viewOf(openOffice(deps, DEMO_OFFICE.treasurer)), '10')).toBe('dueForRenewal')
    const result = confirmPayment(deps, { ...asTreasurer, paymentId: 'P-2026-0007' })
    expect(result).toMatchObject({ kind: 'done', mail: 'sent' })
    const view = viewOf(result)
    expect(statusOf(view, '10')).toBe('inGoodStanding')
    expect(view.dashboard.pendingTreasurer).toEqual([])
    const row = paymentRows(sheets).find((candidate) => cell(candidate, 'id') === 'P-2026-0007')
    expect(cell(row, 'stato')).toBe('registrato')
    expect(cell(row, 'motivo o nota')).toBe('Confermato il 05/11/2026 da Ugo Bassi')
    expect(mails.map((mail) => [mail.to, mail.subject])).toEqual([
      ['giorgio.mancini@example.org', 'Quota ricevuta, sei in regola'],
    ])
  })

  it('«Conferma» non vale su un pagamento registrato da sé, né su uno che non è in attesa', () => {
    const { deps, writes } = treasurer()
    const own = recordPayment(
      office({ email: DEMO_SHARED_ACCOUNT, sheets: deps.workbook.values('Soci') ? demoSociSheets() : {} }).deps,
      input({ person: DEMO_OFFICE.partTime }),
    )
    expect(own).toMatchObject({ kind: 'recorded', pending: true })
    const partTime = office({ email: DEMO_SHARED_ACCOUNT })
    const sheets = partTime.sheets
    sheets[SOCI_SHEETS.access.name]?.splice(2, 1, [
      DEMO_OFFICE.partTime,
      DEMO_SHARED_ACCOUNT,
      'segreteria part-time',
      'sì',
      'no',
      'sì',
    ])
    expect(confirmPayment(partTime.deps, { person: DEMO_OFFICE.partTime, paymentId: 'P-2026-0007' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'Un pagamento lo conferma una persona diversa da chi l’ha registrato.',
    })
    expect(confirmPayment(deps, { ...asTreasurer, paymentId: 'P-2026-0001' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'Il pagamento P-2026-0001 non è in attesa del tesoriere.',
    })
    expect(writes).toEqual([])
  })

  it('chi non ha «può confermare pagamenti» non conferma e non segna i ricevuti', () => {
    const { deps, writes } = office()
    const refused = {
      kind: 'error',
      message:
        'Confermare un pagamento e segnare i contanti ricevuti spetta a chi ha «può confermare pagamenti» in «Accessi».',
    }
    expect(confirmPayment(deps, { person: '', paymentId: 'P-2026-0007' })).toEqual(refused)
    expect(cashReceived(deps, { person: '', paymentId: 'P-2026-0003' })).toEqual(refused)
    expect(viewOf(openOffice(deps, ''))).toMatchObject({ canConfirm: false, canRecord: true })
    expect(writes).toEqual([])
  })

  it('«Ricevuti» toglie i contanti da «Contanti da consegnare» con la data, e il totale scende', () => {
    const { deps, sheets } = treasurer()
    const result = cashReceived(deps, { ...asTreasurer, paymentId: 'P-2026-0003' })
    expect(result).toMatchObject({ kind: 'done', mail: 'none' })
    const { cashToDeliver } = viewOf(result).dashboard
    expect(cashToDeliver.payments.map((payment) => payment.id)).toEqual(['P-2026-0007'])
    expect(cashToDeliver.total).toBe(30)
    const row = paymentRows(sheets).find((candidate) => cell(candidate, 'id') === 'P-2026-0003')
    expect(cell(row, 'contanti ricevuti il')).toBe('2026-11-05')
    const fabbri = viewOf(result).members.find((member) => member.number === '6')
    expect(fabbri?.payments.find((payment) => payment.id === 'P-2026-0003')?.cashReceivedOn).toBe('2026-11-05')
    expect(cashReceived(deps, { ...asTreasurer, paymentId: 'P-2026-0003' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'I contanti di P-2026-0003 sono già segnati ricevuti il 05/11/2026.',
    })
    expect(cashReceived(deps, { ...asTreasurer, paymentId: 'P-2026-0001' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'Il pagamento P-2026-0001 non è in contanti.',
    })
  })

  it('i contanti registrati da chi ha il permesso nascono «contanti ricevuti» e contano subito; gli altri no', () => {
    const { deps, sheets } = treasurer()
    const cash = input({
      person: DEMO_OFFICE.treasurer,
      memberNumber: '4',
      method: 'cash',
      reference: '',
      collectedBy: 'Ugo Bassi',
    })
    const result = recordPayment(deps, cash)
    expect(result).toMatchObject({
      kind: 'recorded',
      pending: false,
      payment: { cashReceivedOn: '2026-11-05', status: 'recorded' },
    })
    expect(cell(paymentRows(sheets).at(-1), 'contanti ricevuti il')).toBe('2026-11-05')
    expect(viewOf(result).dashboard.cashToDeliver.payments.map((payment) => payment.id)).toEqual([
      'P-2026-0003',
      'P-2026-0007',
    ])
    const secretary = office()
    const other = recordPayment(secretary.deps, { ...cash, person: '', collectedBy: 'Carla Segre' })
    expect(other).toMatchObject({ kind: 'recorded', payment: { cashReceivedOn: '', status: 'recorded' } })
    expect(viewOf(other).dashboard.cashToDeliver.payments.map((payment) => payment.id)).toEqual([
      'P-2026-0003',
      'P-2026-0007',
      'P-2026-0016',
    ])
    expect(viewOf(other).dashboard.cashToDeliver.total).toBe(90)
  })
})

describe('abbinare a un socio', () => {
  it('un pagamento senza socio, abbinato da chi può registrare a un pagamento registrato da chi può: conta subito', () => {
    const { deps, sheets, mails } = office()
    expect(statusOf(viewOf(openOffice(deps, '')), '4')).toBe('notInGoodStanding')
    const result = assignMember(deps, { person: '', paymentId: 'P-2026-0015', memberNumber: '4' })
    expect(result).toMatchObject({ kind: 'done', mail: 'sent' })
    const view = viewOf(result)
    // Donati è socio dal 2020: il bonifico del 25/10 vale per il 2026, non per il 2027.
    expect(statusOf(view, '4')).toBe('inGoodStanding')
    expect(view.dashboard.toMatch.map((item) => item.kind)).toEqual(['bankWithoutPayment'])
    const row = paymentRows(sheets).find((candidate) => cell(candidate, 'id') === 'P-2026-0015')
    expect(cell(row, 'numero socio')).toBe(4)
    expect(cell(row, "vale per l'anno")).toBe(2026)
    expect(cell(row, 'stato')).toBe('registrato')
    expect(cell(row, 'motivo o nota')).toBe(
      'causale «quota Rossi», nessun socio Rossi\nAbbinato al socio n. 4 il 05/11/2026 da Carla Segre',
    )
    expect(mails.map((mail) => mail.to)).toEqual(['paolo.donati@example.org'])
  })

  it('registrato da chi non ha «può registrare pagamenti», abbinato a un socio, va «In attesa del tesoriere»', () => {
    const sheets = demoSociSheets()
    const partTime = office({ email: DEMO_SHARED_ACCOUNT, sheets })
    const recorded = recordPayment(
      partTime.deps,
      input({ person: DEMO_OFFICE.partTime, memberNumber: '', reference: '7700' }),
    )
    expect(recorded).toMatchObject({ kind: 'recorded', pending: true, payment: { memberNumber: '' } })
    const secretary = office({ sheets })
    const result = assignMember(secretary.deps, { person: '', paymentId: 'P-2026-0016', memberNumber: '4' })
    expect(result).toMatchObject({ kind: 'done', mail: 'none' })
    expect(statusOf(viewOf(result), '4')).toBe('notInGoodStanding')
    expect(viewOf(result).dashboard.pendingTreasurer.map((payment) => payment.id)).toEqual([
      'P-2026-0007',
      'P-2026-0016',
    ])
    // E chi non può registrare, abbinando un pagamento registrato da chi può, lo manda in attesa lo stesso.
    const again = assignMember(partTime.deps, {
      person: DEMO_OFFICE.partTime,
      paymentId: 'P-2026-0015',
      memberNumber: '17',
    })
    expect(again).toMatchObject({ kind: 'done', mail: 'none' })
    expect(viewOf(again).dashboard.pendingTreasurer.map((payment) => payment.id)).toEqual([
      'P-2026-0015',
      'P-2026-0007',
      'P-2026-0016',
    ])
  })

  it('i controlli: il socio che non c’è, il pagamento che ha già un socio, il possibile doppione', () => {
    const { deps, writes } = office()
    expect(assignMember(deps, { person: '', paymentId: 'P-2026-0015', memberNumber: '99' })).toEqual({
      kind: 'invalid',
      field: 'member',
      message: 'Nessun socio con il numero 99.',
    })
    expect(assignMember(deps, { person: '', paymentId: 'P-2026-0001', memberNumber: '4' })).toEqual({
      kind: 'invalid',
      field: 'payment',
      message: 'Il pagamento P-2026-0001 ha già il socio n. 1.',
    })
    expect(assignMember(deps, { person: '', paymentId: 'P-2026-0015', memberNumber: '1' })).toEqual({
      kind: 'invalid',
      field: 'member',
      message: 'Lucia Abate ha già un pagamento per il 2026 (P-2026-0001): annullalo, oppure scegli un altro socio.',
    })
    expect(writes).toEqual([])
  })
})

describe('l’estratto conto', () => {
  const bankRows = (sheets: Record<string, unknown[][]>) => (sheets[SOCI_SHEETS.bank.name] ?? []).slice(1)
  const text = [
    'Data;Importo;Causale;Riferimento',
    '03/11/2026;30,00;Quota RAMI 2026 socio n. 18;TRN 5555',
    '02/11/2026;30,00;quota Verdi;TRN 90210',
    '04/11/2026;-12,00;Canone;TRN 1',
    '04/11/2026;30,00;Bonifico da BELLINI MARCO;90001',
  ].join('\n')

  it('importa le righe nuove, abbina quelle che tornano e scrive il perché su quelle ignorate', () => {
    const { deps, sheets } = office()
    recordPayment(deps, input({ memberNumber: '2', date: '2026-11-03', reference: '90001' }))
    recordPayment(deps, input({ memberNumber: '18', date: '2026-11-02', reference: '90002', requestKey: 'schermo-2' }))
    const result = importBank(deps, { person: '', text })
    expect(result).toMatchObject({ kind: 'imported', added: 3, alreadyPasted: 1, ignored: 1, matched: 2 })
    const rows = bankRows(sheets)
    expect(rows).toHaveLength(7)
    expect(rows.slice(4)).toEqual([
      ['2026-11-03', 30, 'Quota RAMI 2026 socio n. 18', 'TRN 5555', 'P-2026-0017', ''],
      ['2026-11-04', -12, 'Canone', 'TRN 1', '', 'è un’uscita'],
      ['2026-11-04', 30, 'Bonifico da BELLINI MARCO', '90001', 'P-2026-0016', ''],
    ])
    // Le righe di prima prendono «abbinato a» alla prima importazione.
    expect(rows.slice(0, 3).map((row) => row[4])).toEqual(['P-2026-0014', 'P-2026-0004', 'P-2026-0015'])
    const { toMatch, toCheck } = viewOf(result).dashboard
    expect(toMatch.map((item) => (item.kind === 'bankWithoutPayment' ? item.line.reason : item.payment.id))).toEqual([
      'quota Verdi',
      'P-2026-0015',
    ])
    // L'uscita resta scritta nella scheda, ma non è da controllare: si conta a parte.
    expect(toCheck.filter((item) => item.includes('«Estratto conto»'))).toEqual([])
    expect(viewOf(result).dashboard.bank).toMatchObject({ lines: 7, outflows: 1 })
  })

  it('incollando due volte le stesse righe, si scartano e non nasce nessun pagamento nuovo', () => {
    const { deps, sheets } = office()
    const first = importBank(deps, { person: '', text })
    expect(first).toMatchObject({ kind: 'imported', added: 3, alreadyPasted: 1 })
    const again = importBank(deps, { person: '', text })
    expect(again).toMatchObject({ kind: 'imported', added: 0, alreadyPasted: 4, ignored: 0, matched: 0 })
    expect(bankRows(sheets)).toHaveLength(7)
    expect(paymentRows(sheets)).toHaveLength(30)
  })

  it('lo stesso blocco col riferimento copiato due volte in un incolla: entra una volta sola', () => {
    const { deps, sheets } = office()
    const one = ['03/11/2026;30,00;Bonifico da ROSSI;REF77001', '04/11/2026;45,00;Bonifico da BIANCHI;REF77002']
    const result = importBank(deps, {
      person: '',
      text: ['Data;Importo;Causale;Riferimento', ...one, ...one].join('\n'),
    })
    expect(result).toMatchObject({ kind: 'imported', added: 2, alreadyPasted: 2 })
    expect(bankRows(sheets)).toHaveLength(6)
    const { toCheck, toMatch } = viewOf(result).dashboard
    expect(toCheck.filter((item) => item.startsWith('Due righe'))).toEqual([])
    expect(toMatch.flatMap((item) => (item.kind === 'bankWithoutPayment' ? [item.line.reference] : []))).toEqual(
      expect.arrayContaining(['REF77001', 'REF77002']),
    )
    expect(
      toMatch.filter((item) => item.kind === 'bankWithoutPayment' && item.line.reference.startsWith('REF')),
    ).toHaveLength(2)
  })

  it('lo stesso estratto senza riferimento incollato due volte: la seconda volta non entra niente', () => {
    const { deps, sheets } = office()
    const plain = [
      'Data;Importo;Causale',
      '03/11/2026;30,00;Quota RAMI 2026',
      '04/11/2026;30,00;Quota RAMI 2026',
      '05/11/2026;30,00;Quota RAMI 2026',
    ].join('\n')
    expect(importBank(deps, { person: '', text: plain })).toMatchObject({
      kind: 'imported',
      added: 3,
      alreadyPasted: 0,
    })
    const again = importBank(deps, { person: '', text: plain })
    expect(again).toMatchObject({ kind: 'imported', added: 0, alreadyPasted: 3 })
    expect(bankRows(sheets)).toHaveLength(7)
    expect(viewOf(again).dashboard.toCheck.filter((item) => item.startsWith('Due righe'))).toEqual([])
    expect(paymentRows(sheets)).toHaveLength(30)
  })

  it('un estratto che si sovrappone al vecchio aggiunge solo le righe in più, anche una uguale a una vecchia', () => {
    const { deps, sheets } = office()
    const old = ['Data;Importo;Causale', '03/11/2026;30,00;Quota RAMI 2026', '04/11/2026;30,00;Quota RAMI 2026']
    importBank(deps, { person: '', text: old.join('\n') })
    // Il nuovo estratto riprende il 04/11 e porta un secondo bonifico uguale quel giorno, più uno del 05/11.
    const overlapping = [
      'Data;Importo;Causale',
      '04/11/2026;30,00;Quota RAMI 2026',
      '04/11/2026;30,00;Quota RAMI 2026',
      '05/11/2026;30,00;Quota RAMI 2026',
    ]
    const result = importBank(deps, { person: '', text: overlapping.join('\n') })
    expect(result).toMatchObject({ kind: 'imported', added: 2, alreadyPasted: 1 })
    expect(
      bankRows(sheets)
        .slice(4)
        .map((row) => row[0]),
    ).toEqual(['2026-11-03', '2026-11-04', '2026-11-04', '2026-11-05'])
  })

  it('due righe uguali senza riferimento non sono una riga incollata due volte: entrano, e «Oggi» le segnala', () => {
    const { deps, sheets } = office()
    const twice = [
      'Data;Importo;Causale;Riferimento',
      '02/11/2026;30,00;Quota RAMI 2026;',
      '02/11/2026;30,00;Quota RAMI 2026;',
      '03/11/2026;-1,50;Commissione;',
      '03/11/2026;-1,50;Commissione;',
    ].join('\n')
    const result = importBank(deps, { person: '', text: twice })
    expect(result).toMatchObject({ kind: 'imported', added: 4, alreadyPasted: 0, ignored: 2, matched: 0 })
    expect(bankRows(sheets).slice(4)).toEqual([
      ['2026-11-02', 30, 'Quota RAMI 2026', '', '', ''],
      ['2026-11-02', 30, 'Quota RAMI 2026', '', '', ''],
      ['2026-11-03', -1.5, 'Commissione', '', '', 'è un’uscita'],
      ['2026-11-03', -1.5, 'Commissione', '', '', 'è un’uscita'],
    ])
    const { toCheck, toMatch } = viewOf(result).dashboard
    // Le due quote uguali sono da controllare finché non sono abbinate; due commissioni uguali sono normali.
    expect(toCheck.filter((item) => item.includes('«Estratto conto»'))).toEqual([
      'Due righe uguali il 02/11/2026 («Estratto conto», righe 6 e 7): controlla che non sia la stessa incollata due volte.',
    ])
    expect(toMatch.filter((item) => item.kind === 'bankWithoutPayment')).toHaveLength(3)
  })

  it('spetta a chi può registrare pagamenti, e vuole delle righe', () => {
    const partTime = office({ email: DEMO_SHARED_ACCOUNT })
    expect(importBank(partTime.deps, { person: DEMO_OFFICE.partTime, text })).toEqual({
      kind: 'error',
      message: 'Importare l’estratto conto spetta a chi ha «può registrare pagamenti» in «Accessi».',
    })
    const { deps, writes } = office()
    expect(importBank(deps, { person: '', text: ' \n ' })).toEqual({
      kind: 'invalid',
      field: 'bank',
      message: 'Incolla le righe della banca, o il suo CSV.',
    })
    expect(writes).toEqual([])
  })

  it('senza la scheda «Estratto conto» lo dice', () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.bank.name]
    expect(importBank(office({ sheets }).deps, { person: '', text })).toEqual({
      kind: 'error',
      message: 'Manca la scheda «Estratto conto»: la crea setupSoci, dall’editor.',
    })
  })
})

describe('le righe che non sono quote', () => {
  const bankRows = (sheets: Record<string, unknown[][]>) => (sheets[SOCI_SHEETS.bank.name] ?? []).slice(1)
  const extract = [
    'Data;Importo;Causale;Riferimento',
    '03/11/2026;-1,50;Commissione;',
    '03/11/2026;45,00;raduno rete microfarm 2027 (solo soci);CRO 701',
    '04/11/2026;45,00;RADUNO RETE MICROFARM 2027 BIANCHI;CRO 702',
    '04/11/2026;3850,00;erogazione liberale a sostegno attivita;CRO 703',
    '04/11/2026;15,00;magliette;',
  ].join('\n')
  /** La riga di «Da abbinare» con quella causale, come la manda la pagina. */
  const toMatchLine = (view: OfficeView, reason: string) => {
    const found = view.dashboard.toMatch.find(
      (item) => item.kind === 'bankWithoutPayment' && item.line.reason === reason,
    )
    if (found?.kind !== 'bankWithoutPayment') throw new Error(`nessuna riga «${reason}» da abbinare`)
    return found.line
  }

  it('una riga del Raduno col riferimento di un bonifico registrato si abbina, e non si conta fra le ignorate', () => {
    const { deps, sheets } = office()
    recordPayment(deps, input({ memberNumber: '2', date: '2026-11-03', reference: '70100' }))
    const result = importBank(deps, {
      person: '',
      text: ['Data;Importo;Causale;Riferimento', '03/11/2026;30,00;raduno;CRO 70100'].join('\n'),
    })
    expect(result).toMatchObject({ kind: 'imported', added: 1, ignored: 0, matched: 1 })
    expect(bankRows(sheets).at(-1)?.slice(4)).toEqual(['P-2026-0016', ''])
  })

  it('le iscrizioni al Raduno si contano a parte, col motivo, e non vanno fra le uscite né in «Da abbinare»', () => {
    const { deps, sheets } = office()
    const result = importBank(deps, { person: '', text: extract })
    expect(result).toMatchObject({ kind: 'imported', added: 5, ignored: 3 })
    expect(bankRows(sheets).map((row) => row[5])).toEqual([
      '',
      '',
      '',
      '',
      'è un’uscita',
      'Iscrizione al Raduno',
      'Iscrizione al Raduno',
      '',
      '',
    ])
    const { bank, toMatch, toCheck } = viewOf(result).dashboard
    expect(bank.outflows).toBe(1)
    expect(bank.raduno.map(({ line, why }) => [line.reference, why])).toEqual([
      ['CRO 701', 'Iscrizione al Raduno'],
      ['CRO 702', 'Iscrizione al Raduno'],
    ])
    expect(bank.notDues).toEqual([])
    expect(toMatch.flatMap((item) => (item.kind === 'bankWithoutPayment' ? [item.line.reason] : []))).toEqual([
      'quota Verdi',
      'erogazione liberale a sostegno attivita',
      'magliette',
    ])
    expect(toCheck.filter((item) => item.includes('«Estratto conto»'))).toEqual([])
  })

  it('«Non è una quota» mette la riga da parte col motivo: esce da «Da abbinare» e si conta a parte', () => {
    const { deps, sheets } = office()
    const view = viewOf(importBank(deps, { person: '', text: extract }))
    const line = toMatchLine(view, 'erogazione liberale a sostegno attivita')
    const result = ignoreBankLine(deps, { person: '', line, reason: '  donazione ' })
    expect(result).toMatchObject({ kind: 'done', mail: 'none' })
    expect(bankRows(sheets)[line.index - 1]?.[5]).toBe('donazione')
    const { bank, toMatch } = viewOf(result).dashboard
    expect(bank.notDues.map(({ line: aside, why }) => [aside.reference, why])).toEqual([['CRO 703', 'donazione']])
    expect(bank.outflows).toBe(1)
    expect(toMatch.some((item) => item.kind === 'bankWithoutPayment' && item.line.reference === 'CRO 703')).toBe(false)
    expect(paymentRows(sheets)).toHaveLength(30)
  })

  it('reincollare lo stesso estratto, o uno che lo contiene, non cancella il motivo scritto a mano', () => {
    const { deps, sheets } = office()
    const view = viewOf(importBank(deps, { person: '', text: extract }))
    ignoreBankLine(deps, { person: '', line: toMatchLine(view, 'magliette'), reason: 'magliette' })
    ignoreBankLine(deps, {
      person: '',
      line: toMatchLine(view, 'erogazione liberale a sostegno attivita'),
      reason: 'donazione',
    })
    const why = () => bankRows(sheets).map((row) => row[5])
    const before = why()
    expect(importBank(deps, { person: '', text: extract })).toMatchObject({ kind: 'imported', added: 0 })
    expect(why()).toEqual(before)
    const longer = `${extract}\n05/11/2026;30,00;tesseramento socio 2027 n. 9;CRO 704`
    const result = importBank(deps, { person: '', text: longer })
    expect(result).toMatchObject({ kind: 'imported', added: 1, alreadyPasted: 5 })
    expect(why().slice(0, -1)).toEqual(before)
    expect(viewOf(result).dashboard.bank.notDues.map(({ why: reason }) => reason)).toEqual(['donazione', 'magliette'])
  })

  it('il motivo a mano resta nella cella anche se la riga passa per un perché dell’abbinamento e poi si corregge', () => {
    const { deps, sheets } = office()
    const view = viewOf(importBank(deps, { person: '', text: extract }))
    const line = toMatchLine(view, 'magliette')
    ignoreBankLine(deps, { person: '', line, reason: 'magliette del banchetto' })
    const row = sheets[SOCI_SHEETS.bank.name]?.[line.index] ?? []
    const why = () => bankRows(sheets)[line.index - 1]?.[5]
    // L'importo si rompe a mano: l'abbinamento la mette fra quelle che non si leggono, ma la cella tiene il motivo.
    row[1] = '1S,00'
    const broken = importBank(deps, { person: '', text: `${extract}\n05/11/2026;30,00;quota Verdi;CRO 705` })
    expect(why()).toBe('magliette del banchetto')
    expect(viewOf(broken).dashboard.toCheck).toContain(
      `«Estratto conto», riga ${line.index + 1}: l’importo non si legge.`,
    )
    row[1] = 15
    const fixed = importBank(deps, { person: '', text: `${extract}\n06/11/2026;30,00;quota Neri;CRO 706` })
    expect(why()).toBe('magliette del banchetto')
    expect(viewOf(fixed).dashboard.bank.notDues.map(({ why: reason }) => reason)).toEqual(['magliette del banchetto'])
  })

  it('una riga già segnata da un altro non si risegna con un altro motivo: lo stesso motivo va bene', () => {
    const { deps, sheets } = office()
    const view = viewOf(importBank(deps, { person: '', text: extract }))
    const line = toMatchLine(view, 'magliette')
    expect(ignoreBankLine(deps, { person: '', line, reason: 'magliette' })).toMatchObject({ kind: 'done' })
    // La seconda persona ha ancora la pagina di prima, con la riga in «Da abbinare».
    expect(ignoreBankLine(deps, { person: '', line, reason: 'donazione' })).toEqual({
      kind: 'error',
      message: 'Questa riga è già segnata: «magliette». Torna a Pagamenti.',
    })
    expect(bankRows(sheets)[line.index - 1]?.[5]).toBe('magliette')
    expect(ignoreBankLine(deps, { person: '', line, reason: ' magliette ' })).toMatchObject({ kind: 'done' })
  })

  it('il motivo è obbligatorio e breve, spetta a chi registra, e la riga deve essere ancora quella', () => {
    const { deps, sheets, writes } = office()
    const view = viewOf(importBank(deps, { person: '', text: extract }))
    const line = toMatchLine(view, 'magliette')
    writes.length = 0
    expect(ignoreBankLine(deps, { person: '', line, reason: '  ' })).toEqual({
      kind: 'invalid',
      field: 'reason',
      message: 'Scrivi il motivo, per esempio «donazione» o «magliette».',
    })
    expect(ignoreBankLine(deps, { person: '', line, reason: 'x'.repeat(101) })).toEqual({
      kind: 'invalid',
      field: 'reason',
      message: 'Bastano poche parole: al massimo 100 segni.',
    })
    // Un perché dell'abbinamento si ricalcola a ogni importazione: come motivo a mano si perderebbe.
    for (const reason of [' iscrizione al Raduno ', 'è un’uscita'])
      expect(ignoreBankLine(deps, { person: '', line, reason })).toEqual({
        kind: 'invalid',
        field: 'reason',
        message:
          'Queste parole le scrive la Bussola da sola, e le ricalcola a ogni importazione: scrivi il motivo con parole tue, per esempio «Raduno».',
      })
    const partTime = office({ email: DEMO_SHARED_ACCOUNT, sheets })
    expect(ignoreBankLine(partTime.deps, { person: DEMO_OFFICE.partTime, line, reason: 'magliette' })).toEqual({
      kind: 'error',
      message: 'Segnare le righe dell’estratto conto spetta a chi ha «può registrare pagamenti» in «Accessi».',
    })
    expect(ignoreBankLine(deps, { person: '', line: { ...line, amount: 16 }, reason: 'magliette' })).toEqual({
      kind: 'error',
      message: 'Questa riga dell’estratto conto è cambiata nel Foglio: torna a Pagamenti e riprova.',
    })
    // Una riga abbinata, o già messa da parte dall'abbinamento, non è da abbinare.
    const matched = bankRows(sheets)[0] ?? []
    const first = {
      index: 1,
      date: String(matched[0]),
      amount: Number(matched[1]),
      reason: String(matched[2]),
      reference: String(matched[3]),
    }
    expect(ignoreBankLine(deps, { person: '', line: first, reason: 'magliette' })).toEqual({
      kind: 'error',
      message: 'Questa riga non è più da abbinare: torna a Pagamenti.',
    })
    expect(writes).toEqual([])
  })
})

describe('le scadenze dalla segreteria', () => {
  it('«Fatta» scrive la data nel Foglio contenuti, e la scadenza esce da «Oggi»', () => {
    const { deps, content } = office()
    const result = deadlineDone(deps, { person: '', deadlineId: 'SCA-0001' })
    expect(result).toMatchObject({ kind: 'done' })
    expect(viewOf(result).dashboard.deadlines.map((deadline) => deadline.id)).not.toContain('SCA-0001')
    const row =
      content && readTable(content, SHEETS.deadlines).rows.find((candidate) => candidate.get('id') === 'SCA-0001')
    expect(row?.get('fatta il')).toBe('2026-11-05')
  })

  it('la misura del mese chiede il numero e lo scrive in «Misure», riga O9', () => {
    const contentSheets = demoSheets(DEMO_SOCI_NOW)
    contentSheets[SHEETS.deadlines.name]?.push([
      'MIS-O9-2026-11',
      'Conta i messaggi senza risposta da più di 5 giorni (mail e Instagram)',
      'misura',
      '2026-11-30',
      'il segretario',
      '',
      '',
      'no',
    ])
    const { deps, content } = office({ content: contentSheets })
    expect(
      viewOf(openOffice(deps, '')).dashboard.deadlines.find((deadline) => deadline.id === 'MIS-O9-2026-11'),
    ).toMatchObject({
      kind: 'measure',
      measureObjective: 'O9',
    })
    expect(deadlineDone(deps, { person: '', deadlineId: 'MIS-O9-2026-11' })).toEqual({
      kind: 'invalid',
      field: 'measure',
      message: 'Scrivi quanti messaggi sono senza risposta da più di 5 giorni.',
    })
    expect(deadlineDone(deps, { person: '', deadlineId: 'MIS-O9-2026-11', measure: '2' })).toMatchObject({
      kind: 'done',
    })
    const o9 =
      content && readTable(content, SHEETS.measures).rows.find((row) => String(row.get('obiettivo')).startsWith('O9'))
    expect(o9?.get('prima')).toBe(2)
  })

  it('una scadenza che non c’è, o senza il Foglio contenuti, lo dice', () => {
    const { deps } = office()
    expect(deadlineDone(deps, { person: '', deadlineId: 'SCA-9999' })).toEqual({
      kind: 'invalid',
      field: 'deadline',
      message: 'Non trovo la scadenza SCA-9999.',
    })
    expect(deadlineDone(office({ content: null }).deps, { person: '', deadlineId: 'SCA-0001' })).toEqual({
      kind: 'error',
      message: 'Il Foglio contenuti non è collegato: le scadenze non si segnano da qui.',
    })
  })
})

describe('il libro soci dalla segreteria', () => {
  it('«Salva nel Drive» crea la copia di oggi e «Oggi» ne dice la data', () => {
    const { deps, drive } = office()
    const result = saveRegister(deps, { person: '' })
    expect(result).toMatchObject({ kind: 'done' })
    expect(drive.map((file) => file.name)).toEqual(['Libro soci al 2026-11-05'])
    expect(drive[0]?.rows[0]).not.toContain('mail')
    expect(viewOf(result).dashboard.register).toEqual({
      savedOn: '2026-11-05',
      url: 'https://docs.google.com/spreadsheets/d/libro-1/edit',
      failedOn: '',
      error: '',
    })
  })

  it('se il Drive non risponde lo dice, e «Oggi» lo ricorda', () => {
    const { deps } = office({ driveFails: true })
    expect(saveRegister(deps, { person: '' })).toEqual({
      kind: 'error',
      message: 'Il libro soci non è stato salvato: Drive non risponde',
    })
    expect(viewOf(openOffice(deps, '')).dashboard.register).toMatchObject({
      failedOn: '2026-11-05',
      error: 'Drive non risponde',
    })
    expect(saveRegister({ ...deps, registerStore: null }, { person: '' })).toEqual({
      kind: 'error',
      message: 'Il Drive non è collegato: il libro soci non si salva da qui.',
    })
  })
})

// T9: i link personali, dalla scheda del socio. Li può mandare chiunque entri nell'area della segreteria.
describe('i link personali dalla scheda del socio', () => {
  const draw = (n: number) => n.toString(16).padStart(32, '0')
  /** La chiave del link numero `n` della prova: lo SHA-256 delle sue due estrazioni, tagliato a 32 cifre. */
  const keyOf = (n: number) => sha256Hex(draw(2 * n - 1) + draw(2 * n)).slice(0, 32)
  const rowsOf = (sheets: Record<string, unknown[][]>, spec: { name: string }) => (sheets[spec.name] ?? []).slice(1)
  const linkRows = (sheets: Record<string, unknown[][]>) => rowsOf(sheets, SOCI_SHEETS.links)
  const dispatchRows = (sheets: Record<string, unknown[][]>) => rowsOf(sheets, SOCI_SHEETS.dispatch)
  const entry = (kv: ReturnType<typeof memoryKv>) => parseEntrySnapshot(JSON.parse(kv.values.get(ENTRY_KEY) ?? 'null'))
  const links = (kv: ReturnType<typeof memoryKv>) => parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))
  const lucia = { person: '', memberNumber: '1' }
  /** Tutto ciò che resta scritto da qualche parte: il Foglio, le proprietà dello script, KV. */
  const stored = (o: ReturnType<typeof office>) => JSON.stringify([o.sheets, [...o.state.values], [...o.kv.values]])

  describe('«Manda il link»', () => {
    it('crea un link nuovo, manda la mail col tasto, scrive la riga in «Invii» e pubblica le impronte', () => {
      const o = office()
      const result = sendLink(o.deps, lucia)
      expect(result).toMatchObject({ kind: 'done', mail: 'sent' })
      expect(o.locks()).toBe(1)
      const url = memberLink(keyOf(1))
      expect(o.mails).toEqual([
        expect.objectContaining({
          to: 'lucia.abate@example.org',
          replyTo: 'segreteria@retemicrofarm.it',
          subject: 'Il tuo link per la Bussola di RAMI',
        }),
      ])
      expect(o.mails[0]?.body).toContain(`Ciao Lucia,\n\necco il tuo link personale per la Bussola.`)
      expect(o.mails[0]?.body).toContain(`\n${url}\n`)
      expect(o.mails[0]?.htmlBody).toContain(`<a href="${url}"`)
      // Nel Foglio: l'impronta, il socio, quando è stato creato e quando scade, 24 mesi dopo.
      expect(linkRows(o.sheets)).toEqual([[sha256Hex(keyOf(1)), 1, DEMO_SOCI_NOW, '2028-11-05', '']])
      expect(dispatchRows(o.sheets)).toEqual([[1, 'link', '', 'mail', DEMO_SOCI_NOW, DEMO_OFFICE.secretary]])
      expect(links(o.kv)?.links).toEqual([
        { fingerprint: sha256Hex(keyOf(1)), memberNumber: '1', expiresOn: '2028-11-05', linkVersion: 0 },
      ])
    })

    it('la chiave in chiaro sta solo nella mail: non nel Foglio, non nelle proprietà, non in KV, non nella risposta alla pagina', () => {
      const o = office()
      const result = sendLink(o.deps, lucia)
      expect(o.mails[0]?.body).toContain(keyOf(1))
      expect(stored(o)).toContain(sha256Hex(keyOf(1)))
      expect(stored(o)).not.toContain(keyOf(1))
      expect(JSON.stringify(result)).not.toContain(keyOf(1))
    })

    it('ogni volta il link è nuovo; al quarto il più vecchio smette di valere, senza che niente sia ritirato', () => {
      const o = office()
      for (let n = 0; n < 4; n++) expect(sendLink(o.deps, lucia)).toMatchObject({ kind: 'done', mail: 'sent' })
      expect(linkRows(o.sheets).map((row) => row[0])).toEqual([1, 2, 3, 4].map((n) => sha256Hex(keyOf(n))))
      expect(linkRows(o.sheets).map((row) => row[4])).toEqual(['', '', '', ''])
      expect(
        links(o.kv)
          ?.links.map((link) => link.fingerprint)
          .sort(),
      ).toEqual([2, 3, 4].map((n) => sha256Hex(keyOf(n))).sort())
    })

    it('lo manda chiunque entri nell’area, anche chi non registra pagamenti; chi non entra no', () => {
      const partTime = office({ email: DEMO_SHARED_ACCOUNT })
      expect(sendLink(partTime.deps, { person: DEMO_OFFICE.partTime, memberNumber: '1' })).toMatchObject({
        kind: 'done',
        mail: 'sent',
      })
      expect(dispatchRows(partTime.sheets)[0]?.[5]).toBe(DEMO_OFFICE.partTime)
      const outsider = office({ email: 'curioso@example.org' })
      expect(sendLink(outsider.deps, lucia)).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
      expect(outsider.writes).toEqual([])
      expect(outsider.mails).toEqual([])
    })

    it('a un socio senza mail non crea nessun link, e dice di usare il messaggio per WhatsApp', () => {
      const o = office()
      expect(sendLink(o.deps, { person: '', memberNumber: '15' })).toEqual({
        kind: 'error',
        message: 'Ivo Orlando non ha una mail: usa «Copia il messaggio per WhatsApp».',
      })
      expect(o.writes).toEqual([])
      expect(o.mails).toEqual([])
      expect(o.kv.writes).toEqual([])
    })

    it('a un socio receduto no; a un numero che non c’è nemmeno', () => {
      const o = office()
      expect(sendLink(o.deps, { person: '', memberNumber: '5' })).toEqual({
        kind: 'error',
        message: 'Anna Esposito non è più fra i soci dal 30/06/2026: il link non si manda.',
      })
      expect(sendLink(o.deps, { person: '', memberNumber: '99' })).toEqual({
        kind: 'invalid',
        field: 'member',
        message: 'Nessun socio con il numero 99.',
      })
      expect(o.writes).toEqual([])
      expect(o.mails).toEqual([])
    })

    it('non parte se a Google restano meno di 20 mail per oggi, e lo dice; con 20 parte', () => {
      const few = office({ quota: 19 })
      expect(sendLink(few.deps, lucia)).toEqual({
        kind: 'error',
        message:
          'Per oggi le mail sono quasi finite: «Manda il link» riparte domani. Intanto usa «Copia il messaggio per WhatsApp».',
      })
      expect(few.writes).toEqual([])
      expect(few.mails).toEqual([])
      const enough = office({ quota: 20 })
      expect(sendLink(enough.deps, lucia)).toMatchObject({ kind: 'done', mail: 'sent' })
    })

    it('se la mail non parte non resta nessun link, e lo dice', () => {
      const o = office({ mailFails: true })
      expect(sendLink(o.deps, lucia)).toEqual({
        kind: 'error',
        message:
          'La mail non è partita, e il link non è stato creato. Riprova fra un momento, oppure usa «Copia il messaggio per WhatsApp».',
      })
      expect(o.writes).toEqual([])
      expect(o.kv.writes).toEqual([])
    })

    it('con KV irraggiungibile la mail parte lo stesso: le impronte le pubblica il giro dopo', () => {
      const o = office({ kvDown: true })
      expect(sendLink(o.deps, lucia)).toMatchObject({ kind: 'done', mail: 'sent' })
      expect(linkRows(o.sheets)).toHaveLength(1)
      expect(o.kv.values.has(LINKS_KEY)).toBe(false)
    })

    it('in un Foglio di prima di T9 dice di lanciare setupSoci, e non manda niente', () => {
      for (const missing of [SOCI_SHEETS.links, SOCI_SHEETS.dispatch]) {
        const sheets = demoSociSheets()
        delete sheets[missing.name]
        const o = office({ sheets })
        expect(sendLink(o.deps, lucia)).toEqual({
          kind: 'error',
          message: `Manca la scheda «${missing.name}»: la crea setupSoci, dall’editor.`,
        })
        expect(o.mails).toEqual([])
        expect(o.writes).toEqual([])
      }
    })
  })

  describe('«Copia il messaggio per WhatsApp»', () => {
    it('crea un link nuovo, scrive la riga in «Invii» col canale WhatsApp, pubblica e restituisce il testo', () => {
      const o = office()
      const result = whatsAppLink(o.deps, { person: '', memberNumber: '15' })
      expect(result).toMatchObject({
        kind: 'message',
        text: whatsAppLinkText({ firstName: 'Ivo', url: memberLink(keyOf(1)) }),
      })
      expect(viewOf(result).members).toHaveLength(20)
      expect(o.locks()).toBe(1)
      expect(o.mails).toEqual([])
      expect(linkRows(o.sheets)).toEqual([[sha256Hex(keyOf(1)), 15, DEMO_SOCI_NOW, '2028-11-05', '']])
      expect(dispatchRows(o.sheets)).toEqual([[15, 'link', '', 'WhatsApp', DEMO_SOCI_NOW, DEMO_OFFICE.secretary]])
      expect(links(o.kv)?.links.map((link) => link.memberNumber)).toEqual(['15'])
      expect(stored(o)).not.toContain(keyOf(1))
    })

    it('a un socio receduto no; chi non entra nell’area non lo ottiene', () => {
      const o = office()
      expect(whatsAppLink(o.deps, { person: '', memberNumber: '5' })).toMatchObject({ kind: 'error' })
      expect(whatsAppLink(o.deps, { person: '', memberNumber: '' })).toMatchObject({ kind: 'invalid', field: 'member' })
      expect(o.writes).toEqual([])
      const outsider = office({ email: 'curioso@example.org' })
      expect(whatsAppLink(outsider.deps, lucia)).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
    })
  })

  describe('«Ritira i link»', () => {
    it('scrive «ritirato il» su tutti i link del socio e pubblica: i link non valgono più, e la versione cambia', () => {
      const o = office()
      sendLink(o.deps, lucia)
      whatsAppLink(o.deps, lucia)
      sendLink(o.deps, { person: '', memberNumber: '3' })
      expect(entry(o.kv)?.members.find((member) => member.memberNumber === '1')?.linkVersion).toBe(0)

      const result = retireMemberLinks(o.deps, lucia)
      expect(result).toMatchObject({ kind: 'done', mail: 'none' })
      expect(o.locks()).toBe(4)
      const at = new Date(Math.floor(DEMO_SOCI_NOW.getTime() / 1000) * 1000)
      expect(linkRows(o.sheets).map((row) => [row[1], row[4]])).toEqual([
        [1, at],
        [1, at],
        [3, ''],
      ])
      // Dopo il ritiro l'istantanea pubblicata non fa più entrare il socio: né coi link, né col telefono che si ricordava.
      expect(links(o.kv)?.links.map((link) => link.memberNumber)).toEqual(['3'])
      expect(entry(o.kv)?.members.find((member) => member.memberNumber === '1')?.linkVersion).toBe(at.getTime() / 1000)
      expect(entry(o.kv)?.members.find((member) => member.memberNumber === '3')?.linkVersion).toBe(0)
    })

    it('senza link da ritirare aggiunge la riga segnaposto, così il telefono che si ricordava non entra più', () => {
      const o = office()
      expect(retireMemberLinks(o.deps, lucia)).toMatchObject({ kind: 'done' })
      const at = new Date(Math.floor(DEMO_SOCI_NOW.getTime() / 1000) * 1000)
      expect(linkRows(o.sheets)).toEqual([[RETIRED_MARK, 1, at, '', at]])
      expect(entry(o.kv)?.members.find((member) => member.memberNumber === '1')?.linkVersion).toBe(at.getTime() / 1000)
      expect(links(o.kv)?.links).toEqual([])
    })

    it('un link mandato dopo il ritiro vale', () => {
      const o = office()
      sendLink(o.deps, lucia)
      retireMemberLinks(o.deps, lucia)
      sendLink(o.deps, lucia)
      expect(links(o.kv)?.links.map((link) => link.fingerprint)).toEqual([sha256Hex(keyOf(2))])
    })

    it('un numero che non c’è, o chi non entra nell’area: niente', () => {
      const o = office()
      expect(retireMemberLinks(o.deps, { person: '', memberNumber: '99' })).toEqual({
        kind: 'invalid',
        field: 'member',
        message: 'Nessun socio con il numero 99.',
      })
      expect(o.writes).toEqual([])
      const outsider = office({ email: 'curioso@example.org' })
      expect(retireMemberLinks(outsider.deps, lucia)).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
    })
  })

  describe('chi entra, subito dopo un pagamento', () => {
    it('registrato il pagamento il socio è nell’elenco degli ingressi; annullato, non c’è più', () => {
      const o = office()
      // Elisa Santoro, 18: il 5/11 è da rinnovare, e la grazia è finita il 31/3.
      recordPayment(o.deps, input())
      expect(entry(o.kv)?.members.find((member) => member.memberNumber === '18')).toEqual({
        memberNumber: '18',
        until: '2027-03-31',
        linkVersion: 0,
      })
      cancelPayment(o.deps, { person: '', paymentId: 'P-2026-0016', reason: 'contabile di un altro socio' })
      expect(entry(o.kv)?.members.map((member) => member.memberNumber)).not.toContain('18')
    })

    it('cambiato l’anno, l’elenco segue', () => {
      const o = office()
      recordPayment(o.deps, input())
      changePaymentYear(o.deps, { person: '', paymentId: 'P-2026-0016', validYear: 2027, reason: 'era per il 2027' })
      expect(entry(o.kv)?.members.find((member) => member.memberNumber === '18')?.until).toBe('2028-03-31')
    })

    it('in un Foglio di prima di T9, senza «Link personali», il pagamento si registra lo stesso', () => {
      const sheets = demoSociSheets()
      delete sheets[SOCI_SHEETS.links.name]
      const o = office({ sheets })
      expect(recordPayment(o.deps, input())).toMatchObject({ kind: 'recorded' })
      expect(o.kv.writes).toEqual([MEMBERS_KEY])
    })
  })

  describe('la ricevuta col link personale', () => {
    it('al socio che dopo il pagamento può entrare: il link nella mail, la riga in «Link personali», niente in «Invii», le impronte subito', () => {
      const o = office()
      // Elisa Santoro, 18: col pagamento entra fino al 31/3/2027.
      expect(recordPayment(o.deps, input())).toMatchObject({ kind: 'recorded', mail: 'sent' })
      const url = memberLink(keyOf(1))
      expect(o.mails).toHaveLength(1)
      expect(o.mails[0]?.body).toContain(`Apri la Bussola:\n${url}\n`)
      expect(o.mails[0]?.htmlBody).toContain(`<a href="${url}"`)
      expect(linkRows(o.sheets)).toEqual([[sha256Hex(keyOf(1)), 18, DEMO_SOCI_NOW, '2028-11-05', '']])
      expect(dispatchRows(o.sheets)).toEqual([])
      expect(links(o.kv)?.links).toContainEqual({
        fingerprint: sha256Hex(keyOf(1)),
        memberNumber: '18',
        expiresOn: '2028-11-05',
        linkVersion: 0,
      })
      // La mail conta una volta sola.
      expect(readMailCount(o.state, '2026-11-05')).toBe(1)
    })

    it('anche dalla conferma del tesoriere, quando la ricevuta parte lì', () => {
      const o = office({ email: DEMO_SHARED_ACCOUNT })
      const confirmed = confirmPayment(o.deps, { person: DEMO_OFFICE.treasurer, paymentId: 'P-2026-0007' })
      expect(confirmed).toMatchObject({ kind: 'done', mail: 'sent' })
      expect(o.mails[0]?.htmlBody).toContain(`<a href="${memberLink(keyOf(1))}"`)
      expect(linkRows(o.sheets)).toEqual([[sha256Hex(keyOf(1)), 10, DEMO_SOCI_NOW, '2028-11-05', '']])
      expect(dispatchRows(o.sheets)).toEqual([])
    })

    it('senza «Link personali» la ricevuta parte lo stesso, senza link', () => {
      const sheets = demoSociSheets()
      delete sheets[SOCI_SHEETS.links.name]
      const o = office({ sheets })
      expect(recordPayment(o.deps, input())).toMatchObject({ kind: 'recorded', mail: 'sent' })
      expect(o.mails[0]?.htmlBody).toBeUndefined()
      expect(o.mails[0]?.subject).toBe('Quota ricevuta, sei in regola')
    })

    it('senza KV la ricevuta parte senza link: le impronte non arriverebbero alla vetrina', () => {
      const o = office()
      const deps = { ...o.deps, kv: null }
      expect(recordPayment(deps, input())).toMatchObject({ kind: 'recorded', mail: 'sent' })
      expect(o.mails[0]?.htmlBody).toBeUndefined()
      expect(linkRows(o.sheets)).toEqual([])
    })

    it('se il socio non può entrare nemmeno dopo, la ricevuta parte senza link', () => {
      for (const change of [
        // Una quota del 2025, a novembre 2026: la grazia è finita.
        { memberNumber: '4', date: '2025-12-01', reference: '7001' },
        // Un socio receduto.
        { memberNumber: '5', reference: '7002' },
      ]) {
        const o = office()
        expect(recordPayment(o.deps, input(change))).toMatchObject({ kind: 'recorded', mail: 'sent' })
        expect(o.mails[0]?.htmlBody).toBeUndefined()
        expect(linkRows(o.sheets)).toEqual([])
      }
    })

    it('se il link non si può creare la ricevuta parte lo stesso, senza link', () => {
      const o = office()
      let locks = 0
      // Il primo lucchetto è quello della registrazione; il secondo, quello del link, non si prende.
      const deps: OfficeDeps = {
        ...o.deps,
        withLock: (run) => {
          if (++locks > 1) throw new Error('lucchetto occupato')
          return run()
        },
      }
      expect(recordPayment(deps, input())).toMatchObject({ kind: 'recorded', mail: 'sent' })
      expect(o.mails[0]?.htmlBody).toBeUndefined()
      expect(linkRows(o.sheets)).toEqual([])
    })

    it('se la mail non parte, il link non si scrive', () => {
      const o = office({ mailFails: true })
      expect(recordPayment(o.deps, input())).toMatchObject({ kind: 'recorded', mail: 'failed' })
      expect(linkRows(o.sheets)).toEqual([])
    })
  })

  describe('il conto delle mail del giorno', () => {
    it('conta le ricevute e i link partiti, non le mail che non partono', () => {
      const o = office()
      recordPayment(o.deps, input())
      sendLink(o.deps, lucia)
      whatsAppLink(o.deps, lucia)
      expect(readMailCount(o.state, '2026-11-05')).toBe(2)
      expect(o.state.get(MAIL_COUNT_KEY)).not.toContain('@')
      const failing = office({ mailFails: true })
      recordPayment(failing.deps, input())
      sendLink(failing.deps, lucia)
      expect(readMailCount(failing.state, '2026-11-05')).toBe(0)
    })
  })
})

// --- «Scrivi ai soci» (T5). Il 5/11/2026 i soci inventati sono: da rinnovare 2 Bellini, 9 Leone, 10 Mancini e
// 18 Santoro, tutti con la mail; in regola o già per il 2027 tredici, fra cui 15 Orlando senza mail. Nella Bussola
// entrano gli stessi tredici: i quattro da rinnovare hanno l'ultima quota del 2025, e la grazia è finita il 31/3/2026.

type WriteSetup = Setup & {
  now?: Date
  openingEnabled?: boolean
  /** Ogni lettura dell'orologio avanza di tanto: per fermare un lotto a metà. */
  clockStep?: number
  /** Le mail che non partono, per indirizzo. */
  failFor?: string[]
  /** Senza KV, come una segreteria senza Cloudflare. */
  noKv?: boolean
}

function writer(setup: WriteSetup = {}) {
  const made = office(setup)
  const now = setup.now ?? DEMO_SOCI_NOW
  let quota = setup.quota ?? 1500
  let ticks = 0
  /** In ordine: «kv» per ogni scrittura delle impronte dei link, «mail» per ogni mail partita. */
  const events: string[] = []
  /** Le righe di registro del lotto. */
  const logs: string[] = []
  const put = made.kv.put
  made.kv.put = (key, value, options) => {
    put(key, value, options)
    if (key === LINKS_KEY) events.push('kv')
  }
  const deps: OfficeDeps = {
    ...made.deps,
    now,
    kv: setup.noKv ? null : made.kv,
    openingEnabled: setup.openingEnabled ?? true,
    // Mezzo secondo dopo l'ora di «adesso»: le righe di «Invii» hanno i millisecondi, come in Apps Script.
    clock: () => new Date(now.getTime() + 500 + ticks++ * (setup.clockStep ?? 0)),
    remainingMailQuota: () => quota,
    log: (line) => void logs.push(line),
    sendMail: (mail) => {
      if (setup.failFor?.includes(mail.to)) throw new Error('Indirizzo rifiutato')
      made.deps.sendMail(mail)
      quota--
      events.push('mail')
    },
  }
  return { ...made, deps, events, logs, setQuota: (value: number) => (quota = value) }
}

const send = (change: Partial<WriteSendInput> = {}): WriteSendInput => ({
  person: '',
  sendKind: 'reminder',
  subject: 'La quota da rinnovare',
  body: 'la tua quota per quest’anno non risulta ancora pagata.',
  assemblyDate: '',
  key: 'anteprima-1',
  again: false,
  check: '',
  ...change,
})

/** «Manda» come la pagina: prima l'anteprima, poi la conferma con la sua impronta. */
const confirm = (deps: OfficeDeps, input: WriteSendInput) => {
  const preview = writePreview(deps, input)
  return writeSend(deps, { ...input, check: preview.kind === 'preview' ? preview.check : '' })
}

const previewOf = (result: { kind: string }): WritePreview => {
  if (result.kind !== 'preview') throw new Error(`nessuna anteprima: ${JSON.stringify(result)}`)
  return result as WritePreview
}

const dispatchRows = (sheets: Record<string, unknown[][]>) =>
  (sheets[SOCI_SHEETS.dispatch.name] ?? [])
    .slice(1)
    .map((row) => Object.fromEntries(SOCI_SHEETS.dispatch.columns.map((column, i) => [column, row[i]])))

/** Un socio in più in «Soci», coi suoi pagamenti. */
function addMember(
  sheets: Record<string, unknown[][]>,
  values: { numero: number; cognome: string; nome: string; mail?: string },
  years: number[] = [],
) {
  const member: Record<string, unknown> = {
    mail: `${values.nome}.${values.cognome}@example.org`.toLowerCase(),
    tipo: 'sostenitore',
    'ammesso il': '2021-01-10',
    ...values,
  }
  sheets[SOCI_SHEETS.members.name]?.push(SOCI_SHEETS.members.columns.map((column) => member[column] ?? ''))
  for (const year of years) {
    const payment: Record<string, unknown> = {
      id: `P-${year}-${String(values.numero).padStart(4, '0')}`,
      'numero socio': values.numero,
      "vale per l'anno": year,
      importo: 30,
      data: `${year}-02-01`,
      modo: 'bonifico',
      riferimento: String(80000 + values.numero),
      'registrato da': DEMO_OFFICE.treasurer,
      account: DEMO_SHARED_ACCOUNT,
      'registrato il': `${year}-02-01`,
      stato: 'registrato',
    }
    sheets[SOCI_SHEETS.payments.name]?.push(SOCI_SHEETS.payments.columns.map((column) => payment[column] ?? ''))
  }
  return sheets
}

const setSetting = (sheets: Record<string, unknown[][]>, voce: string, value: unknown) => {
  const row = sheets[SOCI_SHEETS.settings.name]?.find((cells) => cells[0] === voce)
  if (row) row[1] = value
}

describe('Scrivi ai soci: il sollecito', () => {
  it('l’anteprima dice a quante persone, coi nomi in ordine di Soci e il testo come lo riceve il primo', () => {
    const { deps, writes, mails } = writer()
    const preview = previewOf(writePreview(deps, send()))
    expect(preview.count).toBe(4)
    expect(preview.recipients).toEqual([
      { number: '2', name: 'Marco Bellini' },
      { number: '9', name: 'Chiara Leone' },
      { number: '10', name: 'Giorgio Mancini' },
      { number: '18', name: 'Elisa Santoro' },
    ])
    expect(preview.sample).toMatch(/^Ciao Marco,\n\nla tua quota/)
    expect(preview.sample).toContain('Causale: tesseramento socio 2026 n. 2')
    expect(preview).toMatchObject({ whatsApp: [], assembly: null, deadline: null, recent: null, todayLimit: null })
    expect(preview.missingIban).toBe(false)
    // L'anteprima non scrive niente e non manda niente.
    expect(writes).toEqual([])
    expect(mails).toEqual([])
  })

  it('non scrive ai receduti né a chi è senza mail, che va in «Da sentire su WhatsApp»', () => {
    const sheets = addMember(demoSociSheets(), { numero: 21, cognome: 'Bruni', nome: 'Ada', mail: '' }, [2025])
    addMember(sheets, { numero: 22, cognome: 'Conte', nome: 'Elio' }, [2025])
    const left = sheets[SOCI_SHEETS.members.name]?.at(-1)
    if (left) left[SOCI_SHEETS.members.columns.indexOf('receduto il')] = '2026-09-30'
    const preview = previewOf(writePreview(writer({ sheets }).deps, send()))
    expect(preview.count).toBe(4)
    expect(preview.recipients.map(({ number }) => number)).not.toContain('22')
    expect(preview.whatsApp).toEqual([{ number: '21', name: 'Ada Bruni', phone: '' }])
  })

  it('il socio del 20/10 (quota 2025, paga il 20/10/2026) non riceve il sollecito, con la regola di ottobre e senza', () => {
    for (const lateToo of ['no', 'sì']) {
      const sheets = addMember(demoSociSheets(), { numero: 21, cognome: 'Bruni', nome: 'Ada' }, [2025])
      setSetting(sheets, OFFICE_SETTINGS.newMemberOnly.voce, lateToo)
      const { deps } = writer({ sheets })
      expect(
        previewOf(writePreview(deps, send())).recipients.map(({ number }) => number),
        lateToo,
      ).toContain('21')
      const recorded = recordPayment(deps, input({ memberNumber: '21', date: '2026-10-20', reference: '7720' }))
      expect(recorded, lateToo).toMatchObject({
        kind: 'recorded',
        status: lateToo === 'sì' ? 'paidAhead' : 'inGoodStanding',
      })
      expect(
        previewOf(writePreview(deps, send())).recipients.map(({ number }) => number),
        lateToo,
      ).not.toContain('21')
    }
  })

  it('a febbraio 2027 chi ha la quota 2026 e non la 2027 è da rinnovare, e il sollecito lo raggiunge', () => {
    const { deps } = writer({ now: new Date('2027-02-10T10:00:00Z') })
    const numbers = previewOf(writePreview(deps, send())).recipients.map(({ number }) => number)
    // 1 Abate ha il 2026; 16 Pace ha anche il 2027.
    expect(numbers).toContain('1')
    expect(numbers).not.toContain('16')
  })

  it('senza un IBAN valido l’anteprima lo dice, e la mail non dice come pagare', () => {
    const sheets = demoSociSheets()
    setSetting(sheets, OFFICE_SETTINGS.iban.voce, '')
    const preview = previewOf(writePreview(writer({ sheets }).deps, send()))
    expect(preview.missingIban).toBe(true)
    expect(preview.sample).not.toContain('Come pagare')
  })

  it('dopo la conferma ogni socio scritto ha la sua mail e una riga in «Invii»: sollecito, l’anno, mail, mandato il, da', () => {
    const { deps, sheets, mails } = writer()
    const result = confirm(deps, send())
    expect(result).toMatchObject({ kind: 'done', mail: 'none' })
    expect(mails.map(({ to }) => to)).toEqual([
      'marco.bellini@example.org',
      'chiara.leone@example.org',
      'giorgio.mancini@example.org',
      'elisa.santoro@example.org',
    ])
    expect(mails[1]?.body).toMatch(/^Ciao Chiara,/)
    expect(mails[1]?.body).toContain('Causale: tesseramento socio 2026 n. 9')
    const rows = dispatchRows(sheets)
    expect(rows.map((row) => [row['numero socio'], row.tipo, row['anno o assemblea'], row.canale, row.da])).toEqual(
      [2, 9, 10, 18].map((number) => [number, 'sollecito', '2026', 'mail', DEMO_OFFICE.secretary]),
    )
    for (const row of rows) expect(row['mandato il']).toBeInstanceOf(Date)
    expect(viewOf(result).sending).toMatchObject({
      sendKind: 'reminder',
      ref: '2026',
      subject: 'La quota da rinnovare',
      startedOn: '2026-11-05',
      sender: DEMO_OFFICE.secretary,
      total: 4,
      sent: 4,
      state: 'done',
      pausedBecause: '',
      failed: [],
      whatsApp: [],
    })
    // Le mail contano fra quelle del giorno, come le altre.
    expect(readMailCount(deps.state, DEMO_SOCI_TODAY)).toBe(4)
  })

  it('un secondo sollecito nella stessa settimana chiede la conferma in più', () => {
    const { deps, mails } = writer()
    confirm(deps, send())
    const at = (now: Date) => ({ ...deps, now, clock: () => now })
    const later = at(new Date('2026-11-09T10:00:00Z'))
    expect(previewOf(writePreview(later, send())).recent).toEqual({ date: '2026-11-05', count: 4 })
    expect(confirm(later, send({ key: 'anteprima-2' }))).toMatchObject({ kind: 'error' })
    expect(mails).toHaveLength(4)
    expect(confirm(later, send({ key: 'anteprima-2', again: true }))).toMatchObject({ kind: 'done' })
    expect(mails).toHaveLength(8)
    // Dopo una settimana non serve più.
    const nextWeek = at(new Date('2026-11-17T10:00:00Z'))
    expect(previewOf(writePreview(nextWeek, send())).recent).toBeNull()
  })

  it('la stessa conferma ripetuta vale una', () => {
    const { deps, mails, sheets } = writer()
    confirm(deps, send())
    expect(confirm(deps, send())).toMatchObject({ kind: 'done' })
    expect(mails).toHaveLength(4)
    expect(dispatchRows(sheets)).toHaveLength(4)
  })

  it('se a Google restano 100 mail o meno l’invio va in pausa, «Oggi» lo dice, e il giorno dopo il giro lo riprende', () => {
    const { deps, mails, sheets } = writer({ quota: 102 })
    const paused = viewOf(confirm(deps, send()))
    expect(mails).toHaveLength(2)
    expect(paused.sending).toMatchObject({ state: 'paused', pausedBecause: 'mailQuota', total: 4, sent: 2 })
    // Un altro invio intanto si rifiuta.
    expect(confirm(deps, send({ sendKind: 'message', key: 'anteprima-2' }))).toEqual({
      kind: 'error',
      message: expect.stringContaining('C’è già un invio in corso'),
    })
    // Lo stesso giorno il giro non manda niente.
    resumeWriting(deps)
    expect(mails).toHaveLength(2)
    const tomorrow = writer({ sheets, quota: 1500, now: new Date('2026-11-06T06:00:00Z') })
    tomorrow.deps.state = deps.state
    resumeWriting(tomorrow.deps)
    expect(tomorrow.mails.map(({ to }) => to)).toEqual(['giorgio.mancini@example.org', 'elisa.santoro@example.org'])
    expect(dispatchRows(sheets)).toHaveLength(4)
    expect(viewOf(openOffice(tomorrow.deps, '')).sending).toMatchObject({ state: 'done', sent: 4, pausedBecause: '' })
  })

  it('una mail che non parte con la scorta buona va fra i non partiti, col numero, e non si riprova', () => {
    const { deps, mails } = writer({ failFor: ['chiara.leone@example.org'] })
    const view = viewOf(confirm(deps, send()))
    expect(mails).toHaveLength(3)
    expect(view.sending).toMatchObject({ state: 'done', sent: 3, failed: [{ number: '9', name: 'Chiara Leone' }] })
    resumeWriting(deps)
    expect(mails).toHaveLength(3)
  })

  it('un lotto fermato a metà riprende senza rimandare a chi ha la riga, anche se il Foglio perde i millisecondi', () => {
    // Ogni lettura dell'orologio avanza di 40 secondi: il primo lotto, di 90, si ferma prima della fine.
    const { deps, sheets, mails } = writer({ clockStep: 40_000 })
    const first = viewOf(confirm(deps, send())).sending
    expect(first?.state).toBe('sending')
    expect(first?.sent).toBeGreaterThan(0)
    expect(first?.sent).toBeLessThan(4)
    for (const row of (sheets[SOCI_SHEETS.dispatch.name] ?? []).slice(1)) {
      const at = SOCI_SHEETS.dispatch.columns.indexOf('mandato il')
      row[at] = new Date(Math.floor((row[at] as Date).getTime() / 1000) * 1000)
    }
    resumeWriting(deps)
    expect(mails.map(({ to }) => to)).toEqual([
      'marco.bellini@example.org',
      'chiara.leone@example.org',
      'giorgio.mancini@example.org',
      'elisa.santoro@example.org',
    ])
  })

  it('«Ferma l’invio» chiude le mail che restano; il giro non le manda più', () => {
    const { deps, mails } = writer({ quota: 101 })
    confirm(deps, send())
    expect(mails).toHaveLength(1)
    expect(viewOf(writeStop(deps, { person: '' })).sending).toMatchObject({ state: 'stopped', sent: 1 })
    resumeWriting({ ...deps, remainingMailQuota: () => 1500 })
    expect(mails).toHaveLength(1)
    // Senza un invio in corso non c'è niente da fermare.
    expect(writeStop(deps, { person: '' })).toMatchObject({ kind: 'error' })
  })
})

describe('Scrivi ai soci: i controlli del modulo', () => {
  it('oggetto da 1 a 150 caratteri e testo da 1 a 4.000; il tipo dev’essere uno dei quattro', () => {
    const { deps } = writer()
    expect(writePreview(deps, send({ subject: ' ' }))).toMatchObject({ kind: 'invalid', field: 'subject' })
    expect(writePreview(deps, send({ subject: 'x'.repeat(151) }))).toMatchObject({ kind: 'invalid', field: 'subject' })
    expect(writePreview(deps, send({ subject: 'x'.repeat(150) }))).toMatchObject({ kind: 'preview' })
    expect(writePreview(deps, send({ body: '' }))).toMatchObject({ kind: 'invalid', field: 'body' })
    expect(writePreview(deps, send({ body: 'x'.repeat(4001) }))).toMatchObject({ kind: 'invalid', field: 'body' })
    expect(confirm(deps, send({ sendKind: 'altro' as never }))).toMatchObject({ kind: 'invalid', field: 'sendKind' })
  })

  it('gli a capo dell’oggetto diventano uno spazio, uguali all’anteprima e alla conferma', () => {
    const { deps, mails } = writer()
    const input = send({ subject: 'La quota\r\n da rinnovare\n' })
    expect(previewOf(writePreview(deps, input)).subject).toBe('La quota da rinnovare')
    expect(confirm(deps, input)).toMatchObject({ kind: 'done' })
    expect(mails[0]?.subject).toBe('La quota da rinnovare')
    // Il limite si conta dopo: 150 caratteri con un a capo in mezzo passano.
    expect(writePreview(deps, send({ subject: 'x'.repeat(75) + '\n' + 'x'.repeat(74) }))).toMatchObject({
      kind: 'preview',
    })
  })

  it('chi non è in «Accessi» non vede l’anteprima e non manda', () => {
    const { deps, mails } = writer({ email: 'curioso@example.org' })
    expect(writePreview(deps, send())).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
    expect(confirm(deps, send())).toEqual({ kind: 'noAccess', email: 'curioso@example.org' })
    expect(mails).toEqual([])
  })

  it('la vista dice per ogni tipo quante persone con la mail e senza, e i testi di partenza', () => {
    const view = viewOf(openOffice(writer().deps, ''))
    expect(view.write).toEqual({
      openingEnabled: true,
      recipients: {
        reminder: { mail: 4, whatsApp: 0 },
        notice: { mail: 12, whatsApp: 1 },
        message: { mail: 12, whatsApp: 1 },
        opening: { mail: 12, whatsApp: 1 },
      },
      drafts: DRAFTS,
    })
    expect(view.sending).toBeNull()
  })
})

describe('Scrivi ai soci: il segnaposto, nessuno a cui scrivere, i dati cambiati', () => {
  it('l’oggetto o il testo con [DA SCRIVERE] non passano, né all’anteprima né alla conferma', () => {
    const { deps, mails } = writer()
    expect(writePreview(deps, send({ sendKind: 'message', ...DRAFTS.message }))).toEqual({
      kind: 'invalid',
      field: 'subject',
      message: "Nell'oggetto c'è ancora [DA SCRIVERE]: scrivilo tu.",
    })
    const notice = send({ sendKind: 'notice', ...DRAFTS.notice, assemblyDate: '2027-01-17' })
    expect(writePreview(deps, notice)).toEqual({
      kind: 'invalid',
      field: 'body',
      message: 'Nel testo restano 4 parti [DA SCRIVERE]: sostituiscile, poi riprova.',
    })
    expect(writeSend(deps, { ...notice, check: 'qualsiasi' })).toMatchObject({ kind: 'invalid', field: 'body' })
    expect(mails).toEqual([])
  })

  /** Solo 15 Orlando, in regola e senza mail, e 5 Esposito, receduta. */
  const fewSheets = () => {
    const sheets = demoSociSheets()
    const members = sheets[SOCI_SHEETS.members.name] ?? []
    sheets[SOCI_SHEETS.members.name] = members.filter((row, i) => i === 0 || row[0] === 15 || row[0] === 5)
    return sheets
  }

  it('senza nessuno a cui scrivere l’anteprima lo dice e la conferma rifiuta', () => {
    const { deps, state } = writer({ sheets: fewSheets() })
    expect(previewOf(writePreview(deps, send()))).toMatchObject({ count: 0, recipients: [], whatsApp: [], sample: '' })
    expect(confirm(deps, send())).toMatchObject({ kind: 'invalid', field: 'sendKind' })
    expect(state.values.has(SEND_JOB_KEY)).toBe(false)
  })

  it('con solo persone senza mail l’invio si conferma: niente mail, l’elenco di WhatsApp, e la scadenza resta da fare', () => {
    const { deps, mails, content } = writer({ sheets: fewSheets() })
    const view = viewOf(
      confirm(
        deps,
        send({
          sendKind: 'notice',
          subject: 'Convocazione',
          body: 'l’Assemblea è convocata.',
          assemblyDate: '2027-01-17',
        }),
      ),
    )
    expect(mails).toEqual([])
    expect(view.sending).toMatchObject({ state: 'done', total: 0, sent: 0, whatsApp: [{ number: '15' }] })
    const deadlines = readTable(content ?? memoryWorkbook({}), SHEETS.deadlines)
    expect(deadlines.rows.find((row) => row.get('id') === 'SCA-0002')?.get('fatta il')).toBeFalsy()
  })

  it('se i dati cambiano dopo l’anteprima la conferma risponde «stale» e non scrive niente', () => {
    const { deps, sheets, mails, state } = writer()
    const preview = previewOf(writePreview(deps, send()))
    expect(preview.check).toMatch(/^[0-9a-f]{64}$/)
    // Un socio in più da rinnovare, arrivato fra l'anteprima e la conferma.
    addMember(sheets, { numero: 21, cognome: 'Bruni', nome: 'Ada' }, [2025])
    expect(writeSend(deps, { ...send(), check: preview.check })).toEqual({
      kind: 'stale',
      message: "I dati sono cambiati dall'anteprima. Rifai l'anteprima prima di mandare.",
    })
    // Anche un testo diverso da quello dell'anteprima.
    expect(writeSend(deps, { ...send({ body: 'un altro testo' }), check: preview.check })).toMatchObject({
      kind: 'stale',
    })
    expect(mails).toEqual([])
    expect(dispatchRows(sheets)).toEqual([])
    expect(state.values.has(SEND_JOB_KEY)).toBe(false)
  })
})

describe('Scrivi ai soci: la convocazione', () => {
  const notice = (assemblyDate: string, change: Partial<WriteSendInput> = {}) =>
    send({ sendKind: 'notice', subject: 'Convocazione', body: 'l’Assemblea è convocata.', assemblyDate, ...change })

  it('l’anteprima mostra il giorno dell’Assemblea e la scadenza che si segnerà fatta, a tutti i soci in regola', () => {
    const preview = previewOf(writePreview(writer().deps, notice('2027-01-17')))
    expect(preview.assembly).toEqual({ date: '2027-01-17', daysLeft: 73, tooSoon: false })
    expect(preview.deadline).toEqual({ id: 'SCA-0002', what: "Convocazione dell'Assemblea", date: '2026-11-17' })
    expect(preview.count).toBe(12)
    expect(preview.whatsApp).toEqual([{ number: '15', name: 'Ivo Orlando', phone: '' }])
  })

  it('avvisa se mancano meno di 15 giorni (statuto, art. 7)', () => {
    const { deps } = writer()
    expect(previewOf(writePreview(deps, notice('2026-11-19'))).assembly).toEqual({
      date: '2026-11-19',
      daysLeft: 14,
      tooSoon: true,
    })
    expect(previewOf(writePreview(deps, notice('2026-11-20'))).assembly?.tooSoon).toBe(false)
  })

  it('il giorno dell’Assemblea è obbligatorio e nel futuro', () => {
    const { deps } = writer()
    for (const date of ['', '2026-11-05', '2026-10-30', '17/1/2027'])
      expect(writePreview(deps, notice(date)), date).toMatchObject({ kind: 'invalid', field: 'assemblyDate' })
  })

  it('senza una scadenza «Convocazione dell’Assemblea» da fare l’anteprima lo dice con null', () => {
    const { deps } = writer({ content: null })
    expect(previewOf(writePreview(deps, notice('2027-01-17'))).deadline).toBeNull()
  })

  it('dopo l’invio ogni convocato ha la riga con l’assemblea, e la scadenza è fatta con la data di oggi', () => {
    const { deps, sheets, content, mails } = writer()
    confirm(deps, notice('2027-01-17'))
    expect(mails).toHaveLength(12)
    const rows = dispatchRows(sheets)
    expect(rows).toHaveLength(12)
    for (const row of rows)
      expect([row.tipo, row['anno o assemblea']]).toEqual(['convocazione', 'Assemblea del 17/1/2027'])
    const deadlines = readTable(content ?? memoryWorkbook({}), SHEETS.deadlines)
    const done = deadlines.rows.find((row) => row.get('id') === 'SCA-0002')
    expect(done?.get('fatta il')).toBe('2026-11-05')
  })

  it('con l’invio fermato a metà la scadenza resta da fare', () => {
    const { deps, content } = writer({ quota: 101 })
    confirm(deps, notice('2027-01-17'))
    writeStop(deps, { person: '' })
    const deadlines = readTable(content ?? memoryWorkbook({}), SHEETS.deadlines)
    expect(deadlines.rows.find((row) => row.get('id') === 'SCA-0002')?.get('fatta il')).toBeFalsy()
  })
})

describe('Scrivi ai soci: Da sentire su WhatsApp', () => {
  const message = (change: Partial<WriteSendInput> = {}) =>
    send({ sendKind: 'message', subject: 'Notizie', body: 'ci vediamo al Raduno.', ...change })

  it('compare dopo l’invio coi senza mail; «Copia il messaggio» dà il testo per quel socio', () => {
    const { deps } = writer()
    const view = viewOf(confirm(deps, message()))
    expect(view.sending?.whatsApp).toEqual([{ number: '15', name: 'Ivo Orlando', phone: '' }])
    const copied = writeWhatsApp(deps, { person: '', memberNumber: '15' })
    expect(copied).toMatchObject({ kind: 'message' })
    expect(copied.kind === 'message' && copied.text).toMatch(/^Ciao Ivo, sono della segreteria di RAMI\.\n\nci vediamo/)
  })

  it('«Segna come scritto» scrive la riga col canale WhatsApp, e il socio esce dall’elenco', () => {
    const { deps, sheets } = writer()
    confirm(deps, message())
    const marked = viewOf(writeMarked(deps, { person: '', memberNumber: '15' }))
    expect(marked.sending?.whatsApp).toEqual([])
    const row = dispatchRows(sheets).at(-1)
    expect(row).toMatchObject({
      'numero socio': 15,
      tipo: 'comunicazione',
      'anno o assemblea': '2026',
      canale: 'WhatsApp',
      da: DEMO_OFFICE.secretary,
    })
    expect(row?.['mandato il']).toBeInstanceOf(Date)
    // Il doppio tocco lascia una riga sola; un socio che non è nell'elenco non si segna.
    expect(writeMarked(deps, { person: '', memberNumber: '15' })).toMatchObject({ kind: 'done' })
    expect(dispatchRows(sheets).filter((cells) => cells.canale === 'WhatsApp')).toHaveLength(1)
    expect(writeMarked(deps, { person: '', memberNumber: '1' })).toMatchObject({ kind: 'invalid', field: 'member' })
    expect(writeWhatsApp(deps, { person: '', memberNumber: '1' })).toMatchObject({ kind: 'invalid', field: 'member' })
  })

  it('«Ferma l’invio» lascia l’elenco di WhatsApp', () => {
    const { deps } = writer({ quota: 101 })
    confirm(deps, message())
    expect(viewOf(writeStop(deps, { person: '' })).sending?.whatsApp).toHaveLength(1)
  })
})

describe('Scrivi ai soci: l’apertura', () => {
  const opening = (change: Partial<WriteSendInput> = {}) =>
    send({ sendKind: 'opening', subject: 'La Bussola è aperta', body: 'da oggi c’è la Bussola.', ...change })

  /** 250 soci: ai venti di sempre se ne aggiungono 230 in regola, con la mail. Entrano in 243, 242 con la mail. */
  function many() {
    const sheets = demoSociSheets()
    for (let numero = 21; numero <= 250; numero++)
      addMember(sheets, { numero, cognome: `Cognome${String(numero).padStart(3, '0')}`, nome: 'Socio' }, [2026])
    return sheets
  }

  it('si rifiuta se il titolare non l’ha accesa', () => {
    const { deps, mails } = writer({ openingEnabled: false })
    expect(writePreview(deps, opening())).toMatchObject({ kind: 'invalid', field: 'sendKind' })
    expect(confirm(deps, opening())).toMatchObject({ kind: 'invalid', field: 'sendKind' })
    expect(mails).toEqual([])
    expect(viewOf(openOffice(deps, '')).write.openingEnabled).toBe(false)
  })

  it('l’anteprima scrive a chi può entrare, col segnaposto al posto del link', () => {
    const preview = previewOf(writePreview(writer().deps, opening()))
    expect(preview.count).toBe(12)
    expect(preview.sample).toContain('[il tuo link personale]')
    expect(preview.whatsApp.map(({ number }) => number)).toEqual(['15'])
  })

  it('con 250 soci, tre lotti: ognuno scrive le impronte su KV una volta, prima delle sue mail, un link per socio', () => {
    const { deps, sheets, mails, events, kv } = writer({ sheets: many() })
    confirm(deps, opening())
    resumeWriting(deps)
    resumeWriting(deps)
    expect(mails).toHaveLength(242)
    const mailsOf = (count: number) => Array.from({ length: count }, () => 'mail')
    // Prima delle mail le impronte del lotto; dopo, riscritte, perché la porta può averle scritte nel mezzo.
    const lot = (count: number) => ['kv', ...mailsOf(count), 'kv']
    expect(events).toEqual([...lot(100), ...lot(100), ...lot(42)])
    const links = (sheets[SOCI_SHEETS.links.name] ?? []).slice(1)
    expect(links).toHaveLength(242)
    expect(new Set(links.map((row) => row[1])).size).toBe(242)
    // Ogni mail ha il suo link, e la sua impronta è su KV.
    const published = new Set(
      parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links.map((l) => l.fingerprint),
    )
    for (const mail of mails) {
      const key = /#t=([0-9a-f]{32})/.exec(mail.body)?.[1] ?? ''
      expect(published.has(sha256Hex(key)), mail.to).toBe(true)
      expect(mail.htmlBody).toContain(`#t=${key}`)
    }
    const rows = dispatchRows(sheets)
    expect(rows).toHaveLength(242)
    for (const row of rows)
      expect([row.tipo, row['anno o assemblea'], row.canale]).toEqual(['link', 'apertura', 'mail'])
    expect(viewOf(openOffice(deps, '')).sending).toMatchObject({ state: 'done', total: 242, sent: 242 })
  })

  it('senza KV, o con KV che non risponde, niente link e niente mail: in pausa per Cloudflare, e riprende', () => {
    for (const setup of [{ noKv: true }, { kvDown: true }]) {
      const { deps, sheets, mails, kv } = writer(setup)
      const view = viewOf(confirm(deps, opening()))
      expect(mails, JSON.stringify(setup)).toEqual([])
      expect((sheets[SOCI_SHEETS.links.name] ?? []).slice(1)).toEqual([])
      expect(view.sending).toMatchObject({ state: 'paused', pausedBecause: 'publication', sent: 0 })
      kv.down = false
      resumeWriting({ ...deps, kv })
      expect(mails).toHaveLength(12)
    }
  })

  it('se la porta riscrive le impronte durante il lotto, alla fine del lotto KV ha di nuovo tutti i link mandati', () => {
    const { deps, mails, kv } = writer()
    const original = deps.sendMail
    deps.sendMail = (mail) => {
      // La porta dei soci, con un Foglio letto prima: le sue impronte non hanno i link del lotto.
      if (!mails.length)
        kv.values.set(LINKS_KEY, JSON.stringify({ version: 1, publishedAt: DEMO_SOCI_NOW.toISOString(), links: [] }))
      original(mail)
    }
    confirm(deps, opening())
    expect(mails).toHaveLength(12)
    const published = new Set(
      parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links.map((link) => link.fingerprint),
    )
    for (const mail of mails)
      expect(published.has(sha256Hex(/#t=([0-9a-f]{32})/.exec(mail.body)?.[1] ?? ''))).toBe(true)
  })

  it('un lotto in cui nessuno ha più la mail non crea link: i soci vanno fra i non partiti e l’invio si chiude', () => {
    const { deps, sheets, mails } = writer({ quota: 101 })
    confirm(deps, opening())
    expect(mails).toHaveLength(1)
    // Dopo la conferma la segreteria toglie la mail a tutti quelli che restano.
    const mail = SOCI_SHEETS.members.columns.indexOf('mail')
    for (const row of (sheets[SOCI_SHEETS.members.name] ?? []).slice(1)) if (row[mail] !== mails[0]?.to) row[mail] = ''
    const links = (sheets[SOCI_SHEETS.links.name] ?? []).length
    resumeWriting({ ...deps, remainingMailQuota: () => 1500 })
    expect(mails).toHaveLength(1)
    expect(sheets[SOCI_SHEETS.links.name]).toHaveLength(links)
    const sending = viewOf(openOffice(deps, '')).sending
    expect(sending).toMatchObject({ state: 'done', pausedBecause: '', sent: 1 })
    expect(sending?.failed).toHaveLength(11)
  })

  it('«Copia il messaggio per WhatsApp» crea un link nuovo, lo pubblica, e non scrive in «Invii»', () => {
    const { deps, sheets, kv } = writer()
    confirm(deps, opening())
    const before = dispatchRows(sheets).length
    const copied = writeWhatsApp(deps, { person: '', memberNumber: '15' })
    const text = copied.kind === 'message' ? copied.text : ''
    const key = /#t=([0-9a-f]{32})/.exec(text)?.[1] ?? ''
    expect(text.split('\n')).toContain(memberLink(key))
    const published = parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links ?? []
    expect(published.find((link) => link.fingerprint === sha256Hex(key))?.memberNumber).toBe('15')
    expect(dispatchRows(sheets)).toHaveLength(before)
  })
})

describe('Scrivi ai soci: la chiave, il rifiuto, i limiti', () => {
  /** 250 soci: ai venti di sempre se ne aggiungono 230 in regola, con la mail. Entrano in 243, 242 con la mail. */
  function many() {
    const sheets = demoSociSheets()
    for (let numero = 21; numero <= 250; numero++)
      addMember(sheets, { numero, cognome: `Cognome${String(numero).padStart(3, '0')}`, nome: 'Socio' }, [2026])
    return sheets
  }
  const opening = (change: Partial<WriteSendInput> = {}) =>
    send({ sendKind: 'opening', subject: 'La Bussola è aperta', body: 'da oggi c’è la Bussola.', ...change })

  it('la stessa chiave con la stessa impronta vale una; con un’impronta diversa risponde «stale» e non manda', () => {
    const { deps, mails } = writer()
    const first = previewOf(writePreview(deps, send()))
    writeSend(deps, { ...send(), check: first.check })
    expect(writeSend(deps, { ...send(), check: first.check })).toMatchObject({ kind: 'done' })
    const other = send({ sendKind: 'message', subject: 'Notizie', body: 'ci vediamo al Raduno.' })
    const otherPreview = previewOf(writePreview(deps, other))
    expect(writeSend(deps, { ...other, check: otherPreview.check })).toEqual({
      kind: 'stale',
      message: "I dati sono cambiati dall'anteprima. Rifai l'anteprima prima di mandare.",
    })
    expect(mails).toHaveLength(4)
  })

  it('senza la conferma in più il rifiuto dice il giorno dell’invio di prima, e per l’apertura parla dei link', () => {
    const { deps } = writer()
    confirm(deps, send())
    const later = { ...deps, now: new Date('2026-11-09T10:00:00Z'), clock: () => new Date('2026-11-09T10:00:00Z') }
    expect(confirm(later, send({ key: 'anteprima-2' }))).toEqual({
      kind: 'error',
      message: 'Un invio come questo è già partito il 5/11: spunta la casella per mandarlo di nuovo.',
    })
    const links = writer()
    confirm(links.deps, opening())
    const after = {
      ...links.deps,
      now: new Date('2026-11-09T09:00:00Z'),
      clock: () => new Date('2026-11-09T09:00:00Z'),
    }
    expect(confirm(after, opening({ key: 'anteprima-2' }))).toEqual({
      kind: 'error',
      message: 'Un invio dei link è già partito il 5/11: spunta la casella per mandarlo di nuovo.',
    })
  })

  it('con 100 mail esatte rimaste non parte niente e l’invio è in pausa; con 101 ne parte una', () => {
    const hundred = writer({ quota: 100 })
    expect(viewOf(confirm(hundred.deps, send())).sending).toMatchObject({ state: 'paused', pausedBecause: 'mailQuota' })
    expect(hundred.mails).toEqual([])
    const more = writer({ quota: 101 })
    expect(viewOf(confirm(more.deps, send())).sending).toMatchObject({ state: 'paused', sent: 1 })
    expect(more.mails).toHaveLength(1)
  })

  it('l’apertura con 150 mail rimaste: 50 mail, 50 link e 50 impronte, poi in pausa; il giorno dopo a tutti, senza link in più', () => {
    const { deps, sheets, mails, kv, state } = writer({ sheets: many(), quota: 150 })
    expect(viewOf(confirm(deps, opening())).sending).toMatchObject({ state: 'paused', pausedBecause: 'mailQuota' })
    expect(mails).toHaveLength(50)
    expect((sheets[SOCI_SHEETS.links.name] ?? []).slice(1)).toHaveLength(50)
    expect(parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links).toHaveLength(50)
    const tomorrow = writer({ sheets, now: new Date('2026-11-06T06:00:00Z') })
    tomorrow.deps.state = state
    resumeWriting(tomorrow.deps)
    resumeWriting(tomorrow.deps)
    expect(mails.length + tomorrow.mails.length).toBe(242)
    expect((sheets[SOCI_SHEETS.links.name] ?? []).slice(1)).toHaveLength(242)
    expect(viewOf(openOffice(tomorrow.deps, '')).sending).toMatchObject({ state: 'done', sent: 242 })
  })

  it('alle 00:30 di Roma del 6/11 (23:30 UTC del 5/11) il giorno è il 6/11', () => {
    const { deps } = writer({ now: new Date('2026-11-05T23:30:00Z') })
    expect(viewOf(confirm(deps, send())).sending?.startedOn).toBe('2026-11-06')
    const notice = (assemblyDate: string) =>
      send({ sendKind: 'notice', subject: 'Convocazione', body: 'l’Assemblea è convocata.', assemblyDate })
    expect(writePreview(deps, notice('2026-11-06'))).toMatchObject({ kind: 'invalid', field: 'assemblyDate' })
    expect(previewOf(writePreview(deps, notice('2026-11-21'))).assembly).toEqual({
      date: '2026-11-21',
      daysLeft: 15,
      tooSoon: false,
    })
  })

  it('con un solo destinatario parte una mail, e l’invio è finito', () => {
    const sheets = demoSociSheets()
    sheets[SOCI_SHEETS.members.name] = (sheets[SOCI_SHEETS.members.name] ?? []).filter(
      (row, i) => i === 0 || row[0] === 2 || row[0] === 15,
    )
    const { deps, mails } = writer({ sheets })
    expect(viewOf(confirm(deps, send())).sending).toMatchObject({ state: 'done', total: 1, sent: 1 })
    expect(mails.map(({ to }) => to)).toEqual(['marco.bellini@example.org'])
  })

  it('a febbraio 2027 il sollecito va ai dieci con la 2026 e senza la 2027, e parte davvero, con l’anno 2027', () => {
    const now = new Date('2027-02-10T10:00:00Z')
    const { deps, mails, sheets } = writer({ now })
    const preview = previewOf(writePreview(deps, send()))
    // 1 Abate, 3 Carli, 6 Fabbri, 11 Marino, 12 Moretti, 13 e 14 Neri, 19 Testa, 20 Villa; 15 Orlando senza mail.
    expect(preview.recipients.map(({ number }) => number)).toEqual(['1', '3', '6', '11', '12', '13', '14', '19', '20'])
    expect(preview.whatsApp.map(({ number }) => number)).toEqual(['15'])
    confirm(deps, send())
    expect(mails[0]?.to).toBe('lucia.abate@example.org')
    expect(mails[0]?.body).toContain('Causale: tesseramento socio 2027 n. 1')
    expect(dispatchRows(sheets)[0]).toMatchObject({ 'numero socio': 1, tipo: 'sollecito', 'anno o assemblea': '2027' })
    expect(mails).toHaveLength(9)
  })
})

describe('Scrivi ai soci: chi esce dall’elenco, la riga che non si scrive, l’apertura spenta', () => {
  const opening = (change: Partial<WriteSendInput> = {}) =>
    send({ sendKind: 'opening', subject: 'La Bussola è aperta', body: 'da oggi c’è la Bussola.', ...change })
  const message = () => send({ sendKind: 'message', subject: 'Notizie', body: 'ci vediamo al Raduno.' })
  const tomorrowOf = (sheets: Record<string, unknown[][]>, state: OfficeDeps['state'], setup: WriteSetup = {}) => {
    const next = writer({ sheets, now: new Date('2026-11-06T09:00:00Z'), ...setup })
    next.deps.state = state
    return next
  }
  const leave = (sheets: Record<string, unknown[][]>, numero: number, on: string) => {
    const row = sheets[SOCI_SHEETS.members.name]?.find((cells) => cells[0] === numero)
    if (row) row[SOCI_SHEETS.members.columns.indexOf('receduto il')] = on
  }
  const pay = (sheets: Record<string, unknown[][]>, numero: number, year: number) => {
    const payment: Record<string, unknown> = {
      id: `P-${year}-9${numero}`,
      'numero socio': numero,
      "vale per l'anno": year,
      importo: 30,
      data: '2026-11-05',
      modo: 'bonifico',
      riferimento: `99${numero}`,
      'registrato da': DEMO_OFFICE.treasurer,
      account: DEMO_SHARED_ACCOUNT,
      'registrato il': '2026-11-05',
      stato: 'registrato',
    }
    sheets[SOCI_SHEETS.payments.name]?.push(SOCI_SHEETS.payments.columns.map((column) => payment[column] ?? ''))
  }
  /** Un'«Invii» che non risponde per `times` volte; -1 per sempre. */
  const failingDispatch = (deps: OfficeDeps, times: number) => {
    let left = times
    const append = deps.workbook.appendRow
    deps.workbook = {
      ...deps.workbook,
      appendRow: (sheet, values) => {
        if (sheet === SOCI_SHEETS.dispatch.name && left !== 0) {
          left--
          throw new Error('Service Spreadsheets failed while accessing document')
        }
        append(sheet, values)
      },
    }
  }

  it('chi recede fra un lotto e l’altro non riceve il sollecito, e la vista lo dice fra chi non lo riceve', () => {
    const { deps, sheets, mails, state } = writer({ quota: 102 })
    confirm(deps, send())
    expect(mails.map(({ to }) => to)).toEqual(['marco.bellini@example.org', 'chiara.leone@example.org'])
    leave(sheets, 18, '2026-11-06')
    const next = tomorrowOf(sheets, state)
    resumeWriting(next.deps)
    expect(next.mails.map(({ to }) => to)).toEqual(['giorgio.mancini@example.org'])
    expect(viewOf(openOffice(next.deps, '')).sending).toMatchObject({
      state: 'done',
      sent: 3,
      failed: [],
      skipped: [{ number: '18', name: 'Elisa Santoro' }],
    })
  })

  it('chi paga fra un lotto e l’altro del sollecito non lo riceve più', () => {
    const { deps, sheets, state } = writer({ quota: 102 })
    confirm(deps, send())
    pay(sheets, 10, 2026)
    const next = tomorrowOf(sheets, state)
    resumeWriting(next.deps)
    expect(next.mails.map(({ to }) => to)).toEqual(['elisa.santoro@example.org'])
    expect(viewOf(openOffice(next.deps, '')).sending?.skipped).toEqual([{ number: '10', name: 'Giorgio Mancini' }])
  })

  it('all’apertura, chi recede fra due lotti non ha né mail, né link, né impronta', () => {
    const { deps, sheets, mails, kv, state } = writer({ quota: 102 })
    confirm(deps, opening())
    expect(mails).toHaveLength(2)
    leave(sheets, 20, '2026-11-06')
    const next = tomorrowOf(sheets, state)
    next.deps.kv = kv
    resumeWriting(next.deps)
    expect(next.mails).toHaveLength(9)
    expect(next.mails.map(({ to }) => to)).not.toContain('irene.villa@example.org')
    expect((sheets[SOCI_SHEETS.links.name] ?? []).slice(1).filter((row) => row[1] === 20)).toEqual([])
    const published = parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links ?? []
    expect(published.filter((link) => link.memberNumber === '20')).toEqual([])
    expect(viewOf(openOffice(next.deps, '')).sending).toMatchObject({ state: 'done', skipped: [{ number: '20' }] })
  })

  it('il socio senza mail uscito dall’elenco sparisce da «Da sentire su WhatsApp», e il messaggio si rifiuta', () => {
    const { deps, sheets } = writer()
    confirm(deps, message())
    leave(sheets, 15, '2026-11-05')
    expect(viewOf(openOffice(deps, '')).sending?.whatsApp).toEqual([])
    expect(writeWhatsApp(deps, { person: '', memberNumber: '15' })).toEqual({
      kind: 'error',
      message: "Questa persona non è più fra quelle a cui scrivere: dopo la conferma è uscita dall'elenco.",
    })
  })

  it('se la riga in «Invii» non si scrive la prima volta, si riprova: una riga per mail, nessun doppio', () => {
    const { deps, sheets, mails } = writer()
    failingDispatch(deps, 1)
    expect(confirm(deps, send())).toMatchObject({ kind: 'done' })
    expect(mails).toHaveLength(4)
    expect(dispatchRows(sheets).map((row) => row['numero socio'])).toEqual([2, 9, 10, 18])
    resumeWriting(deps)
    expect(mails).toHaveLength(4)
  })

  it('se non si scrive nemmeno la seconda volta, il lotto si ferma; al giro dopo la riga ha l’ora vera e non c’è doppio', () => {
    const { deps, sheets, mails, logs, state } = writer({ clockStep: 1000 })
    failingDispatch(deps, 2)
    const result = confirm(deps, send())
    expect(result).toMatchObject({ kind: 'done' })
    expect(viewOf(result).sending).toMatchObject({ state: 'sending', sent: 1 })
    expect(mails).toHaveLength(1)
    expect(dispatchRows(sheets)).toEqual([])
    expect(logs.join('\n')).toContain('«Invii»')
    const sentAt = readJob(state)?.unrecorded[0]?.sentAt
    expect(sentAt).toBeTruthy()
    resumeWriting(deps)
    expect(mails.map(({ to }) => to)).toEqual([
      'marco.bellini@example.org',
      'chiara.leone@example.org',
      'giorgio.mancini@example.org',
      'elisa.santoro@example.org',
    ])
    const rows = dispatchRows(sheets)
    expect(rows.map((row) => row['numero socio'])).toEqual([2, 9, 10, 18])
    expect((rows[0]?.['mandato il'] as Date).toISOString()).toBe(sentAt)
    expect(viewOf(openOffice(deps, '')).sending).toMatchObject({ state: 'done', sent: 4 })
  })

  it('se il Foglio continua a non rispondere, alla ripresa non parte nessuna mail nuova', () => {
    const { deps, mails } = writer()
    failingDispatch(deps, -1)
    expect(confirm(deps, send())).toMatchObject({ kind: 'done' })
    expect(mails).toHaveLength(1)
    resumeWriting(deps)
    resumeWriting(deps)
    expect(mails).toHaveLength(1)
  })

  it('«Copia il messaggio» dell’apertura con Cloudflare giù: niente testo, niente link, e lo dice', () => {
    const { deps, sheets, kv } = writer()
    confirm(deps, opening())
    const links = (sheets[SOCI_SHEETS.links.name] ?? []).length
    kv.down = true
    expect(writeWhatsApp(deps, { person: '', memberNumber: '15' })).toEqual({
      kind: 'error',
      message: 'Il sito dei soci non risponde: il link non vale ancora. Riprova tra qualche minuto.',
    })
    expect(sheets[SOCI_SHEETS.links.name]).toHaveLength(links)
  })

  it('con l’apertura spenta a invio iniziato non parte niente, e l’invio è fermato', () => {
    const { deps, sheets, mails, state, logs } = writer({ quota: 102 })
    confirm(deps, opening())
    expect(mails).toHaveLength(2)
    const next = tomorrowOf(sheets, state, { openingEnabled: false })
    resumeWriting(next.deps)
    expect(next.mails).toEqual([])
    expect(viewOf(openOffice(next.deps, '')).sending?.state).toBe('stopped')
    expect([...logs, ...next.logs].join('\n')).toContain('OPENING_ENABLED')
  })

  it('con l’apertura spenta «Copia il messaggio» dell’apertura si rifiuta', () => {
    const { deps, sheets, state } = writer()
    confirm(deps, opening())
    const off = tomorrowOf(sheets, state, { openingEnabled: false })
    expect(writeWhatsApp(off.deps, { person: '', memberNumber: '15' })).toEqual({
      kind: 'error',
      message: 'L’apertura non è ancora accesa: la accende chi cura la Bussola.',
    })
  })
})

describe('Messaggi', () => {
  it('con le schede che mancano la pagina si apre e lo dice; i cinque tasti ci sono comunque', () => {
    const view = viewOf(openOffice(writer().deps, ''))
    expect(view.messages.missing).toEqual(['Canali', 'Risposte pronte'])
    expect(view.messages.channels).toEqual([])
    expect(view.messages.answers.map(({ button, found }) => [button, found])).toEqual([
      ['Iscrizione', false],
      ['Informazioni', false],
      ['Collaborazioni', false],
      ['Stampa', false],
      ['Coordinamento o GdL', false],
    ])
  })

  it('legge chi segue i canali e le risposte pronte dalle due schede', () => {
    const sheets = demoSociSheets()
    sheets[SOCI_SHEETS.channels.name] = [
      [...SOCI_SHEETS.channels.columns],
      ['Mail della segreteria', DEMO_OFFICE.secretary, DEMO_OFFICE.partTime],
      ['Instagram', '', ''],
    ]
    sheets[SOCI_SHEETS.answers.name] = [
      [...SOCI_SHEETS.answers.columns],
      ['Iscrizione', 'Per iscriverti compila il modulo.', '', ''],
    ]
    const { messages } = viewOf(openOffice(writer({ sheets }).deps, ''))
    expect(messages.missing).toEqual([])
    expect(messages.channels).toEqual([
      { channel: 'Mail della segreteria', person: DEMO_OFFICE.secretary, substitute: DEMO_OFFICE.partTime },
      { channel: 'Instagram', person: '', substitute: '' },
    ])
    expect(messages.answers[0]).toMatchObject({
      button: 'Iscrizione',
      found: true,
      text: 'Per iscriverti compila il modulo.',
    })
  })
})

describe('Scrivi ai soci: il lavoro nelle proprietà', () => {
  it('non contiene mail né nomi dei soci', () => {
    const { deps, state } = writer()
    confirm(deps, send())
    const saved = [...state.values].filter(([name]) => name.startsWith(SEND_JOB_KEY)).map(([, value]) => value)
    expect(saved.join('')).not.toMatch(/@|Bellini/)
  })
})
