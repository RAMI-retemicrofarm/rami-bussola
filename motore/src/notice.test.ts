import { romeDate, romeDateTime } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { SHEETS } from './content.ts'
import { HEALTH } from './cycle.ts'
import { demoSheets } from './demo.ts'
import { BUSSOLA_URL, PRIVACY_URL } from './form.ts'
import { MAIL_COUNT_KEY } from './mail-count.ts'
import { OFFICE_ADDRESS } from './members.ts'
import { memoryState, memoryWorkbook } from './memory.ts'
import {
  addDays,
  DEFAULT_NOTICE_DAYS,
  NOTICE_DAY_KEY,
  NOTICE_HOUR,
  NOTICE_LATE_MS,
  NOTICE_SENT_KEY,
  noticeMail,
  runNotice,
  type NoticeDeps,
} from './notice.ts'
import type { Mail } from './receipt.ts'

/** Le 10 di mattina a Roma. */
const morning = new Date('2026-12-12T09:00:00Z')
const DAY = 86_400_000
const daysAgo = (days: number, from = morning) => new Date(from.getTime() - days * DAY)
/** «16/11/2026», come lo scrive la mail. */
const italian = (instant: Date) => romeDate(instant).split('-').reverse().join('/')

/** I cantieri della prova, con la loro età; il resto del Foglio è quello dei dati inventati. */
type Project = { id: string; group: string; title?: string; days: number | null; stage?: string }

/** Una riga di «Persone della Riservata». */
const person = (email: string, roles: string, group: string) =>
  SHEETS.people.columns.map((column) =>
    column === 'mail' ? email : column === 'ruoli' ? roles : column === 'GdL' ? group : '',
  )

/**
 * Se la prova non dice altro, ogni mail di «Referenti» è anche fra le Persone della Riservata, rappresentante del suo
 * gruppo: nel sito solo il rappresentante ha «Aggiorna il tuo gruppo». `reps` dà i rappresentanti che ci sono
 * davvero, mail e gruppo.
 * I dati inventati non si toccano: lì le mail di «Referenti» non sono fra le Persone.
 */
function bench(
  projects: readonly Project[],
  given: Partial<NoticeDeps> & {
    referents?: unknown[][]
    settings?: unknown[][]
    reps?: readonly (readonly [string, string])[]
  } = {},
) {
  const sheets = demoSheets(morning)
  const columns = SHEETS.projects.columns
  sheets[SHEETS.projects.name] = [
    [...columns],
    ...projects.map((project) =>
      columns.map((column) =>
        column === 'id'
          ? project.id
          : column === 'GdL'
            ? project.group
            : column === 'titolo'
              ? (project.title ?? `Cantiere ${project.id}`)
              : column === 'stato'
                ? (project.stage ?? 'in corso')
                : column === 'aggiornato il'
                  ? project.days === null
                    ? ''
                    : daysAgo(project.days)
                  : '',
      ),
    ),
  ]
  if (given.referents) sheets[SHEETS.referents.name] = [[...SHEETS.referents.columns], ...given.referents]
  if (given.settings) sheets[SHEETS.settings.name] = [[...SHEETS.settings.columns], ...given.settings]
  const referents = SHEETS.referents.columns
  const reps =
    given.reps ??
    (sheets[SHEETS.referents.name] ?? [])
      .slice(1)
      .map(
        (row) =>
          [String(row[referents.indexOf('mail per la Riservata')]), String(row[referents.indexOf('GdL')])] as const,
      )
  sheets[SHEETS.people.name] = [
    ...(sheets[SHEETS.people.name] ?? []),
    ...reps.map(([email, group]) => person(email, 'rappresentante', group)),
  ]
  const workbook = memoryWorkbook(sheets)
  const state = memoryState()
  const sent: Mail[] = []
  const deps = (now: Date, over: Partial<NoticeDeps>): NoticeDeps => ({
    workbook: () => workbook,
    state,
    now,
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    enabled: true,
    sendMail: (mail) => void sent.push(mail),
    remainingMailQuota: () => 1500,
    ...given,
    ...over,
  })
  return {
    workbook,
    state,
    sent,
    run: (now = morning, over: Partial<NoticeDeps> = {}) => runNotice(deps(now, over)),
  }
}

/** La nota della riga, o '' se il giro non l'ha scritta. */
const noteOf = (outcome: ReturnType<typeof runNotice>) => (outcome.kind === 'done' ? outcome.row.note : '')

/** Dai dati inventati: Orti e Suoli ha due referenti con la mail, Semi uno, Formazione uno, Comunicazione nessuno. */
const ORTI = ['lia.prova@example.org', 'bruno.esempio@example.org']

const OFF =
  'Spento di proposito. Prima di accenderlo serve una riga nell’informativa, da far confermare al segretario; poi ' +
  'scrivi «sì» nella proprietà NOTICE_ENABLED.'
const ORPHANS_HINT =
  'Nella colonna «mail per la Riservata» di «Referenti» serve la mail del rappresentante del gruppo, la stessa che ha ' +
  'in «Persone della Riservata».'

describe('quando gira', () => {
  it('una volta al giorno, dalle 9 di Roma', () => {
    expect(NOTICE_HOUR).toBe(9)
    const { run } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    // Le 8:59 a Roma: niente.
    expect(run(new Date('2026-12-12T07:59:00Z'))).toEqual({ kind: 'notDue' })
    expect(run(new Date('2026-12-12T08:00:00Z')).kind).toBe('done')
    // Una volta sola, anche se alle 9 il cantiere è a 25 giorni e a mezzogiorno pure.
    expect(run(new Date('2026-12-12T11:00:00Z'))).toEqual({ kind: 'notDue' })
  })

  it('se il giro ha già usato due minuti aspetta il giro dopo, e non segna il giorno', () => {
    expect(NOTICE_LATE_MS).toBe(2 * 60_000)
    const late = bench([], { cycleStartedAt: new Date(morning.getTime() - NOTICE_LATE_MS - 1) })
    expect(late.run()).toEqual({ kind: 'late' })
    expect(late.state.get(NOTICE_DAY_KEY)).toBeNull()
  })

  it('il Foglio si apre solo quando tocca', () => {
    let opened = 0
    const { run } = bench([], {
      workbook: () => {
        opened++
        throw new Error('non dovrebbe aprirlo')
      },
    })
    expect(run(new Date('2026-12-12T07:00:00Z'))).toEqual({ kind: 'notDue' })
    expect(opened).toBe(0)
  })

  it('spento alle 9 e acceso alle 10 dello stesso giorno: le mail partono al giro dopo, non domani', () => {
    const { run, sent, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    expect(run(new Date('2026-12-12T08:00:00Z'), { enabled: false }).kind).toBe('done')
    expect(sent).toEqual([])
    expect(state.get(NOTICE_DAY_KEY)).toBe('2026-12-12:spento')
    const lit = run(new Date('2026-12-12T09:00:00Z'), { enabled: true })
    expect(noteOf(lit)).toBe('Oggi sono partite 2 mail, per 1 cantiere.')
    expect(sent.map((mail) => mail.to)).toEqual(ORTI)
    expect(state.get(NOTICE_DAY_KEY)).toBe('2026-12-12')
    // E poi non più, per quel giorno.
    expect(run(new Date('2026-12-12T09:10:00Z'), { enabled: true })).toEqual({ kind: 'notDue' })
  })

  it('spento e di nuovo spento lo stesso giorno: non riparte', () => {
    const { run, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], { enabled: false })
    expect(run(new Date('2026-12-12T08:00:00Z')).kind).toBe('done')
    expect(run(new Date('2026-12-12T08:10:00Z'))).toEqual({ kind: 'notDue' })
    expect(state.get(NOTICE_DAY_KEY)).toBe('2026-12-12:spento')
  })

  it('acceso e poi spento lo stesso giorno: non riparte niente', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run(new Date('2026-12-12T08:00:00Z'))
    expect(run(new Date('2026-12-12T08:10:00Z'), { enabled: false })).toEqual({ kind: 'notDue' })
    expect(sent).toHaveLength(2)
  })

  it('il giorno segnato senza «:spento» vale anche per un giro spento; uno spento di ieri no', () => {
    const today = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], { enabled: false })
    today.state.set(NOTICE_DAY_KEY, '2026-12-12')
    expect(today.run()).toEqual({ kind: 'notDue' })
    const yesterday = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    yesterday.state.set(NOTICE_DAY_KEY, '2026-12-11:spento')
    expect(yesterday.run().kind).toBe('done')
    expect(yesterday.sent).toHaveLength(2)
  })
})

describe('a chi e quando', () => {
  it('a 24 giorni no, a 25 sì: una mail a ogni referente del GdL con la mail', () => {
    expect(DEFAULT_NOTICE_DAYS).toBe(25)
    const at24 = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 24 }])
    at24.run()
    expect(at24.sent).toEqual([])
    const at25 = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    at25.run()
    expect(at25.sent.map((mail) => mail.to)).toEqual(ORTI)
  })

  it('fino al giorno prima di «fermo», per chi non l’ha ancora avuta; a 30 il cantiere è già fermo, e niente', () => {
    const late = bench([
      { id: 'CAN-0001', group: 'GDL-orti', days: 29 },
      { id: 'CAN-0002', group: 'GDL-semi', days: 30 },
    ])
    late.run()
    expect(late.sent.map((mail) => mail.to)).toEqual(ORTI)
  })

  it('un cantiere chiuso, o mai aggiornato, non ha l’avviso', () => {
    const { run, sent } = bench([
      { id: 'CAN-0001', group: 'GDL-orti', days: 25, stage: 'chiuso' },
      { id: 'CAN-0002', group: 'GDL-orti', days: null },
    ])
    run()
    expect(sent).toEqual([])
  })

  it('una volta per ogni periodo senza aggiornamenti: il giorno dopo no, dopo un aggiornamento di nuovo', () => {
    const { run, sent, workbook } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run()
    expect(sent).toHaveLength(2)
    run(new Date(morning.getTime() + DAY))
    expect(sent).toHaveLength(2)
    // Aggiornato il giorno dopo, e di nuovo fermo per 25 giorni: un avviso nuovo.
    const projects = workbook.sheets[SHEETS.projects.name] ?? []
    const updated = SHEETS.projects.columns.indexOf('aggiornato il')
    const later = new Date(morning.getTime() + DAY)
    if (projects[1]) projects[1][updated] = later
    run(new Date(later.getTime() + 25 * DAY))
    expect(sent).toHaveLength(4)
  })

  it('una mail sola per indirizzo, coi cantieri del gruppo che rappresenta; nell’altro gruppo è esclusa', () => {
    const { run, sent } = bench(
      [
        { id: 'CAN-0001', group: 'GDL-orti', title: 'Rete dei mercati', days: 25 },
        { id: 'CAN-0002', group: 'GDL-orti', title: 'Orto condiviso', days: 27 },
        { id: 'CAN-0003', group: 'GDL-semi', title: 'Scambio di semi', days: 26 },
      ],
      {
        referents: [
          ['GDL-orti', '', 'Lia', 'referente', '', 'lia@example.org'],
          ['GDL-semi', '', 'Lia', 'referente', '', 'Lia@Example.org'],
          ['GDL-semi', '', 'Teo', 'referente', '', 'teo@example.org'],
        ],
      },
    )
    const outcome = run()
    expect(sent.map((mail) => mail.to)).toEqual(['lia@example.org', 'teo@example.org'])
    const [lia, teo] = sent
    // Una persona rappresenta un gruppo solo, il primo scritto (content.ts, readPeople): per Lia vale Orti.
    for (const title of ['Rete dei mercati', 'Orto condiviso']) expect(lia?.body).toContain(title)
    expect(lia?.body).not.toContain('Scambio di semi')
    expect(teo?.body).toContain('Scambio di semi')
    expect(noteOf(outcome)).toContain('Esclusa 1 mail di «Referenti»')
    expect(teo?.body).not.toContain('Rete dei mercati')
    // Nessuno vede l'indirizzo di un altro.
    expect(lia?.body).not.toContain('teo@example.org')
    expect(teo?.body).not.toContain('lia@example.org')
  })

  it('una «mail per la Riservata» che non è una mail sola non riceve niente', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      referents: [
        ['GDL-orti', '', 'Lia', 'referente', '', 'Lia <lia@example.org>'],
        ['GDL-orti', '', 'Ivo', 'referente', '', 'ivo@example.org'],
      ],
    })
    run()
    expect(sent.map((mail) => mail.to)).toEqual(['ivo@example.org'])
  })
})

describe('solo al rappresentante del gruppo, che nel sito ha il tasto', () => {
  it('un co-referente con la mail ma senza il ruolo di rappresentante non riceve, e non fa giallo', () => {
    const { run, sent, workbook } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      reps: [['lia.prova@example.org', 'GDL-orti']],
    })
    // Bruno è fra le Persone, col Direttivo: un ruolo qualunque non basta.
    workbook.sheets[SHEETS.people.name]?.push(person('bruno.esempio@example.org', 'Direttivo', ''))
    const outcome = run()
    expect(sent.map((mail) => mail.to)).toEqual(['lia.prova@example.org'])
    expect(outcome).toMatchObject({ kind: 'done', row: { piece: HEALTH.notice, status: 'a posto' } })
    expect(noteOf(outcome)).toBe(
      'Oggi è partita 1 mail, per 1 cantiere. Esclusa 1 mail di «Referenti»: non è del rappresentante del gruppo fra ' +
        'le Persone della Riservata, e col link non vedrebbe «Aggiorna il tuo gruppo».',
    )
    expect(noteOf(outcome)).not.toContain('@')
    expect(outcome.kind === 'done' && outcome.line).not.toContain('@')
  })

  it('il rappresentante di un altro gruppo non riceve l’avviso di questo', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      reps: [
        ['lia.prova@example.org', 'GDL-orti'],
        ['bruno.esempio@example.org', 'GDL-semi'],
      ],
    })
    run()
    expect(sent.map((mail) => mail.to)).toEqual(['lia.prova@example.org'])
  })

  it('la mail si confronta normalizzata, e il gruppo vale scritto col nome', () => {
    const { run, sent } = bench(
      [
        { id: 'CAN-0001', group: 'GDL-orti', days: 25 },
        { id: 'CAN-0002', group: 'GDL-semi', days: 25 },
      ],
      {
        reps: [
          [' Lia.Prova@Example.org ', 'GDL-orti'],
          ['teo.finto@example.org', 'Semi e Biodiversità'],
        ],
      },
    )
    run()
    expect(sent.map((mail) => mail.to)).toEqual(['lia.prova@example.org', 'teo.finto@example.org'])
  })

  it('un gruppo con soli co-referenti sta fra i gruppi senza rappresentante: da guardare', () => {
    const { run, sent } = bench(
      [
        { id: 'CAN-0001', group: 'GDL-orti', days: 25 },
        { id: 'CAN-0002', group: 'GDL-semi', days: 25 },
      ],
      { reps: ORTI.map((email) => [email, 'GDL-orti'] as const) },
    )
    const outcome = run()
    expect(sent.map((mail) => mail.to)).toEqual(ORTI)
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da guardare' } })
    expect(noteOf(outcome)).toBe(
      `Oggi sono partite 2 mail, per 1 cantiere. Senza un rappresentante fra i referenti: Semi e Biodiversità (1 ` +
        `cantiere). ${ORPHANS_HINT} Esclusa 1 mail di «Referenti»: non è del rappresentante del gruppo fra le ` +
        'Persone della Riservata, e col link non vedrebbe «Aggiorna il tuo gruppo».',
    )
  })

  it('da spento, uguale, al plurale; la riga resta da collegare', () => {
    const { run } = bench(
      [
        { id: 'CAN-0001', group: 'GDL-orti', days: 25 },
        { id: 'CAN-0002', group: 'GDL-semi', days: 26 },
      ],
      { reps: [], enabled: false },
    )
    const outcome = run()
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da collegare' } })
    expect(noteOf(outcome)).toBe(
      `${OFF} Oggi non partirebbe nessuna mail. Senza un rappresentante fra i referenti: Orti e Suoli (1 cantiere), ` +
        `Semi e Biodiversità (1 cantiere). ${ORPHANS_HINT} Escluse 3 mail di «Referenti»: non sono del ` +
        'rappresentante del loro gruppo fra le Persone della Riservata, e col link non vedrebbero «Aggiorna il tuo ' +
        'gruppo».',
    )
    expect(noteOf(outcome)).not.toContain('@')
  })

  it('le mail escluse si dicono solo per i gruppi dei cantieri da avvisare', () => {
    // Bruno non è rappresentante, ma oggi Orti non ha cantieri da avvisare: niente da dire su questa mail.
    const { run } = bench([{ id: 'CAN-0002', group: 'GDL-semi', days: 25 }], {
      reps: [
        ['lia.prova@example.org', 'GDL-orti'],
        ['teo.finto@example.org', 'GDL-semi'],
      ],
    })
    expect(noteOf(run())).toBe('Oggi è partita 1 mail, per 1 cantiere.')
  })

  it('senza la scheda delle Persone non parte niente, e la riga lo dice', () => {
    const { run, sent, workbook, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    delete workbook.sheets[SHEETS.people.name]
    const outcome = run()
    expect(sent).toEqual([])
    expect(noteOf(outcome)).toBe('Non è partito: Manca la scheda «Persone della Riservata». Riprovo al giro dopo.')
    expect(state.get(NOTICE_DAY_KEY)).toBeNull()
  })
})

describe('la mail', () => {
  it('con un cantiere: il nome nell’oggetto, da quando, il giorno in cui sarà fermo e come si aggiorna', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', title: 'Rete dei mercati contadini', days: 26 }])
    run()
    const [mail] = sent
    expect(mail).toMatchObject({
      to: 'lia.prova@example.org',
      name: 'Segreteria RAMI',
      replyTo: OFFICE_ADDRESS,
      subject: 'Bussola di RAMI: aggiorna «Rete dei mercati contadini»',
    })
    expect(mail?.htmlBody).toBeUndefined()
    // Aggiornato il 16/11/2026, a 26 giorni dal 12/12: fermo a 30, il 16/12/2026.
    expect(mail?.body).toBe(
      [
        'Ciao,',
        '',
        'nella Bussola di RAMI, dove i gruppi dicono a che punto sono i loro cantieri, un cantiere di cui sei ' +
          'referente non ha novità da 26 giorni:',
        '',
        '«Rete dei mercati contadini» · Orti e Suoli',
        'ultimo aggiornamento: 16/11/2026. Se non lo aggiorni, il 16/12/2026 la Bussola lo mostrerà come fermo.',
        '',
        'Basta un minuto, anche per una novità piccola. Se il cantiere è finito o in pausa, scrivi anche questo.',
        '1. Apri il link qui sotto. La prima volta ti chiede la mail: scrivi questa, a cui è arrivato il messaggio, ' +
          'e poi il codice che ti arriva per mail.',
        '2. Sul cantiere giusto tocca «Aggiorna il tuo gruppo» e compila il modulo.',
        '',
        'Apri la Bussola:',
        `${BUSSOLA_URL}/cantieri?filtro=mio`,
        '',
        'Ti scriviamo perché rappresenti questo gruppo nella Bussola. Se non è più così, o se il tasto non c’è, ' +
          'rispondi a questa mail: arriva alla segreteria, che ti toglie dall’elenco o ti aiuta.',
        '',
        'Grazie,',
        'la segreteria di RAMI',
        '',
        `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
      ].join('\n'),
    )
    expect(italian(daysAgo(26))).toBe('16/11/2026')
  })

  it('non porta il codice del gruppo né un link precompilato', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run()
    for (const mail of sent) {
      expect(mail.body).not.toMatch(/[0-9a-f]{32}/)
      expect(mail.body).not.toContain('docs.google.com')
    }
  })

  it('con più cantieri dello stesso gruppo: l’oggetto li conta, «almeno» il minimo dei giorni, ognuno la sua data', () => {
    const { run, sent } = bench([
      { id: 'CAN-0001', group: 'GDL-orti', title: 'Uno', days: 25 },
      { id: 'CAN-0002', group: 'GDL-orti', title: 'Due', days: 28 },
    ])
    run()
    const [mail] = sent
    expect(mail?.subject).toBe('Bussola di RAMI: aggiorna 2 cantieri')
    const body = mail?.body ?? ''
    expect(body).toContain(
      'nella Bussola di RAMI, dove i gruppi dicono a che punto sono i loro cantieri, 2 cantieri di cui sei referente ' +
        'non hanno novità da almeno 25 giorni:\n\n«Uno» · Orti e Suoli\n' +
        `ultimo aggiornamento: ${italian(daysAgo(25))}. Se non lo aggiorni, il ${italian(daysAgo(-5))} la Bussola lo ` +
        'mostrerà come fermo.\n\n«Due» · Orti e Suoli\n' +
        `ultimo aggiornamento: ${italian(daysAgo(28))}. Se non lo aggiorni, il ${italian(daysAgo(-2))} la Bussola lo ` +
        'mostrerà come fermo.\n\n',
    )
    expect(body).toContain('\n2. Su ognuno tocca «Aggiorna il tuo gruppo» e compila il modulo.\n')
    expect(body).toContain(`\nApri la Bussola:\n${BUSSOLA_URL}/cantieri?filtro=mio\n`)
    expect(body).toContain('Ti scriviamo perché rappresenti questo gruppo nella Bussola.')
  })

  it('con cantieri di più gruppi: «questi gruppi»', () => {
    // Dal giro non succede: una persona rappresenta un gruppo solo. La mail lo regge lo stesso.
    const mail = noticeMail(
      'lia@example.org',
      [
        {
          id: 'CAN-0001',
          title: 'Uno',
          groupId: 'GDL-orti',
          groupName: 'Orti e Suoli',
          updatedOn: '2026-11-17',
          days: 25,
        },
        { id: 'CAN-0003', title: 'Tre', groupId: 'GDL-semi', groupName: 'Semi', updatedOn: '2026-11-16', days: 26 },
      ],
      30,
    )
    expect(mail.body).toContain(
      'Ti scriviamo perché rappresenti questi gruppi nella Bussola. Se non è più così, o se il tasto non c’è, ' +
        'rispondi a questa mail: arriva alla segreteria, che ti toglie dall’elenco o ti aiuta.',
    )
    expect(mail.body).toContain('ultimo aggiornamento: 17/11/2026. Se non lo aggiorni, il 17/12/2026 la Bussola')
  })

  it('il giorno in cui sarà fermo segue «giorni per fermo» di «Impostazioni»', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      settings: [
        ['giorni per fermo', 40],
        ['giorni di preavviso', 25],
      ],
    })
    run()
    expect(sent[0]?.body).toContain(`il ${italian(daysAgo(-15))} la Bussola lo mostrerà come fermo.`)
  })
})

describe('addDays', () => {
  it('somma i giorni di calendario, anche a cavallo del cambio d’ora, del mese e dell’anno', () => {
    expect(addDays('2026-11-01', 30)).toBe('2026-12-01')
    expect(addDays('2026-10-20', 10)).toBe('2026-10-30')
    expect(addDays('2027-03-20', 10)).toBe('2027-03-30')
    expect(addDays('2026-12-20', 15)).toBe('2027-01-04')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2026-12-12', 0)).toBe('2026-12-12')
    expect(addDays('2026-12-12', -12)).toBe('2026-11-30')
  })
})

describe('la scorta delle mail e gli errori', () => {
  it('ogni mail partita conta nella scorta del giorno', () => {
    const { run, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run()
    expect(JSON.parse(state.get(MAIL_COUNT_KEY) ?? '{}')).toEqual({ day: '2026-12-12', sent: 2 })
  })

  it('con poche mail rimaste a Google non parte niente, e la riga lo dice', () => {
    const { run, sent, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      remainingMailQuota: () => 21,
    })
    const outcome = run()
    expect(sent).toEqual([])
    expect(outcome).toMatchObject({ kind: 'done', row: { piece: HEALTH.notice, status: 'da guardare' } })
    expect(noteOf(outcome)).toContain('restano poche mail')
    // Il giorno dopo ci riprova: il cantiere non è segnato.
    expect(state.get(NOTICE_SENT_KEY) ?? '{}').not.toContain('CAN-0001')
  })

  it('una mail che non parte non ferma le altre; il cantiere resta segnato se almeno una è partita', () => {
    const { run, sent, state } = bench(
      [
        { id: 'CAN-0001', group: 'GDL-orti', days: 25 },
        { id: 'CAN-0003', group: 'GDL-formazione', days: 25 },
      ],
      {
        sendMail: (mail) => {
          if (mail.to === 'bruno.esempio@example.org' || mail.to === 'nina.demo@example.org')
            throw new Error('Invalid email: indirizzo')
          sent.push(mail)
        },
      },
    )
    const outcome = run()
    expect(sent.map((mail) => mail.to)).toEqual(['lia.prova@example.org'])
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da guardare' } })
    expect(noteOf(outcome)).toContain('2 mail non sono partite')
    const marks = JSON.parse(state.get(NOTICE_SENT_KEY) ?? '{}') as Record<string, string>
    // Orti ha avuto la sua mail da Lia: segnato. Formazione nessuna: si riprova domani.
    expect(Object.keys(marks)).toEqual(['CAN-0001'])
  })

  it('se nessuna mail parte lo dice, senza contraddirsi', () => {
    const { run } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      sendMail: () => {
        throw new Error('Invalid email: indirizzo')
      },
    })
    expect(noteOf(run())).toBe('Oggi non è partita nessuna mail. 2 mail non sono partite: si riprova domani.')
  })

  it('nelle proprietà niente indirizzi: il giorno e, per cantiere, l’«aggiornato il» dell’avviso', () => {
    const { run, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run()
    expect(state.get(NOTICE_DAY_KEY)).toBe('2026-12-12')
    expect(JSON.parse(state.get(NOTICE_SENT_KEY) ?? '{}')).toEqual({ 'CAN-0001': romeDate(daysAgo(25)) })
    for (const value of state.values.values()) expect(value).not.toContain('@')
  })

  it('i segni dei cantieri che non sono più nella finestra si tolgono', () => {
    const { run, state } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run()
    run(new Date(morning.getTime() + 6 * DAY))
    expect(state.get(NOTICE_SENT_KEY)).toBe('{}')
  })

  it('un errore di Google nella lettura: da guardare, il giorno non si segna, e il giro dopo riprova', () => {
    const bench1 = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    let calls = 0
    const flaky: NoticeDeps['workbook'] = () => {
      if (++calls === 1) throw new Error('Service Spreadsheets timed out while accessing document with id foglio.')
      return bench1.workbook
    }
    const first = bench1.run(morning, { workbook: flaky })
    expect(first).toEqual({
      kind: 'done',
      row: {
        piece: HEALTH.notice,
        status: 'da guardare',
        note:
          'Non è partito: Service Spreadsheets timed out while accessing document with id foglio. Riprovo al giro ' +
          'dopo.',
      },
      line:
        'Avviso ai referenti: Non è partito: Service Spreadsheets timed out while accessing document with id foglio. ' +
        'Riprovo al giro dopo.',
    })
    expect(bench1.sent).toEqual([])
    expect(bench1.state.get(NOTICE_DAY_KEY)).toBeNull()
    // Dieci minuti dopo.
    const second = bench1.run(new Date(morning.getTime() + 10 * 60_000), { workbook: flaky })
    expect(noteOf(second)).toBe('Oggi sono partite 2 mail, per 1 cantiere.')
    expect(bench1.state.get(NOTICE_DAY_KEY)).toBe('2026-12-12')
  })

  it('l’errore si accorcia a 160 caratteri, e vale anche ciò che non è un Error', () => {
    const long = bench([], {
      workbook: () => {
        throw new Error('x'.repeat(400))
      },
    })
    expect(noteOf(long.run())).toBe(`Non è partito: ${'x'.repeat(160)}. Riprovo al giro dopo.`)
    // Da un altro mondo JavaScript, come nel motore unito: un errore che non passa `instanceof Error`.
    const foreign = bench([], {
      workbook: () => {
        throw { name: 'Error', message: 'Servizio non disponibile' }
      },
    })
    expect(noteOf(foreign.run())).toBe('Non è partito: Servizio non disponibile. Riprovo al giro dopo.')
    const thrownText = bench([], {
      workbook: () => {
        throw 'Address unavailable'
      },
    })
    expect(noteOf(thrownText.run())).toBe('Non è partito: Address unavailable. Riprovo al giro dopo.')
  })

  it('una scheda che non si legge: da guardare, col perché, e il giorno non si segna', () => {
    const sheets = demoSheets(morning)
    delete sheets[SHEETS.projects.name]
    const workbook = memoryWorkbook(sheets)
    const state = memoryState()
    const outcome = runNotice({
      workbook: () => workbook,
      state,
      now: morning,
      toCalendarDate: romeDate,
      toLocalTime: romeDateTime,
      enabled: true,
      sendMail: () => undefined,
      remainingMailQuota: () => 1500,
    })
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da guardare' } })
    expect(noteOf(outcome)).toBe('Non è partito: Manca la scheda «Cantieri». Riprovo al giro dopo.')
    expect(state.get(NOTICE_DAY_KEY)).toBeNull()
  })
})

describe('spento, e le note', () => {
  it('spento non manda niente, conta e lo dice in «Salute»', () => {
    const off = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], { enabled: false })
    const outcome = off.run()
    expect(off.sent).toEqual([])
    expect(outcome).toEqual({
      kind: 'done',
      row: { piece: HEALTH.notice, status: 'da collegare', note: `${OFF} Oggi partirebbero 2 mail, per 1 cantiere.` },
      line: 'Avviso ai referenti, spento: oggi partirebbero 2 mail, per 1 cantiere.',
    })
    expect(off.state.get(NOTICE_SENT_KEY)).toBeNull()
  })

  it('spento e niente nella finestra: lo dice coi giorni di preavviso', () => {
    const { run } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 3 }], { enabled: false })
    expect(noteOf(run())).toBe(`${OFF} Oggi nessun cantiere è arrivato a 25 giorni.`)
  })

  it('spento, con solo cantieri senza un rappresentante fra i referenti', () => {
    const { run } = bench([{ id: 'CAN-0004', group: 'GDL-comunicazione', days: 25 }], { enabled: false })
    const outcome = run()
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da collegare' } })
    expect(noteOf(outcome)).toBe(
      `${OFF} Oggi non partirebbe nessuna mail. Senza un rappresentante fra i referenti: Comunicazione (1 cantiere). ` +
        ORPHANS_HINT,
    )
  })

  it('spento il giorno dopo un invio: «Nessun avviso nuovo»', () => {
    const { run } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    run()
    expect(noteOf(run(new Date(morning.getTime() + DAY), { enabled: false }))).toBe(
      `${OFF} Nessun avviso nuovo: 1 cantiere già avvisato.`,
    )
  })

  it('acceso e senza niente da dire: a posto', () => {
    const { run } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 3 }])
    expect(run()).toMatchObject({
      kind: 'done',
      row: { piece: HEALTH.notice, status: 'a posto', note: 'Oggi nessun cantiere è arrivato a 25 giorni.' },
    })
  })

  it('partite: a posto, quante e per quanti cantieri, con la data del cambio', () => {
    const { run } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    expect(run()).toMatchObject({
      kind: 'done',
      row: { status: 'a posto', note: 'Oggi sono partite 2 mail, per 1 cantiere.', updated: true },
    })
  })

  it('il giorno dopo l’invio, coi cantieri ancora nella finestra: «Nessun avviso nuovo», a posto', () => {
    const one = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }])
    one.run()
    expect(one.run(new Date(morning.getTime() + DAY))).toMatchObject({
      kind: 'done',
      row: { status: 'a posto', note: 'Nessun avviso nuovo: 1 cantiere già avvisato.' },
    })
    const three = bench([
      { id: 'CAN-0001', group: 'GDL-orti', days: 25 },
      { id: 'CAN-0002', group: 'GDL-orti', days: 26 },
      { id: 'CAN-0003', group: 'GDL-semi', days: 27 },
    ])
    three.run()
    expect(noteOf(three.run(new Date(morning.getTime() + DAY)))).toBe('Nessun avviso nuovo: 3 cantieri già avvisati.')
  })

  it('un GdL senza rappresentante fra i referenti: da guardare, col nome del GdL e cosa fare', () => {
    const { run, sent } = bench([{ id: 'CAN-0004', group: 'GDL-comunicazione', days: 25 }])
    const outcome = run()
    expect(sent).toEqual([])
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da guardare' } })
    expect(noteOf(outcome)).toBe(
      'Oggi non è partita nessuna mail. Senza un rappresentante fra i referenti: Comunicazione (1 cantiere). Nella ' +
        'colonna «mail per la Riservata» di «Referenti» serve la mail del rappresentante del gruppo, la stessa che ha ' +
        'in «Persone della Riservata».',
    )
  })

  it('il preavviso si cambia in «Impostazioni»: con 20, a 20 giorni sì', () => {
    const settings = [
      ['giorni per fermo', 30],
      ['giorni di preavviso', 20],
    ]
    const at20 = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 20 }], { settings })
    at20.run()
    expect(at20.sent).toHaveLength(2)
  })

  it('un preavviso che non si legge vale 25, e la riga lo dice', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      settings: [['giorni di preavviso', 'boh']],
    })
    const outcome = run()
    expect(sent).toHaveLength(2)
    expect(outcome.kind === 'done' && outcome.row).toMatchObject({ status: 'da guardare' })
    expect(noteOf(outcome)).toContain('«giorni di preavviso» vale «boh»: uso 25.')
  })

  it('un preavviso che non viene prima di «fermo» non manda niente, e lo dice', () => {
    const { run, sent } = bench([{ id: 'CAN-0001', group: 'GDL-orti', days: 25 }], {
      settings: [
        ['giorni per fermo', 25],
        ['giorni di preavviso', 25],
      ],
    })
    const outcome = run()
    expect(sent).toEqual([])
    expect(outcome.kind === 'done' && outcome.row).toMatchObject({ status: 'da guardare' })
    expect(noteOf(outcome)).toContain('non viene prima')
  })
})
