import { DEFAULT_DUES_SETTINGS, romeDate } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { PRIVACY_URL } from './form.ts'
import type { DispatchRow, MemberRow } from './members.ts'
import { memoryState } from './memory.ts'
import { DRAFTS, MAIL_TEXTS, WHATSAPP_TEXTS } from './outbox-texts.ts'
import {
  dispatchRef,
  mailFor,
  placeholderProblem,
  readJob,
  recentSends,
  remainingOf,
  saveJob,
  SEND_JOB_KEY,
  whatsAppText,
  type SendJob,
} from './outbox.ts'

const job = (change: Partial<SendJob> = {}): SendJob => ({
  key: 'anteprima-1',
  check: 'a'.repeat(64),
  sendKind: 'reminder',
  ref: '2026',
  subject: 'La quota',
  body: 'ti ricordiamo la quota.',
  startedAt: '2026-11-05T10:00:00.500Z',
  sender: 'Carla Segre',
  recipients: ['2', '9', '10'],
  failed: [],
  skipped: [],
  unrecorded: [],
  whatsApp: [],
  stopped: false,
  done: false,
  pausedBecause: '',
  deadlineId: '',
  deadlineDone: false,
  ...change,
})

const member = (change: Partial<MemberRow> = {}): MemberRow => ({
  index: 2,
  number: '2',
  lastName: 'Bellini',
  firstName: 'Marco',
  email: 'marco.bellini@example.org',
  phone: '',
  type: 'supporter',
  admittedOn: '2020-03-14',
  leftOn: '',
  resolution: '',
  ...change,
})

const row = (change: Partial<DispatchRow>): DispatchRow => ({
  memberNumber: '2',
  kind: 'sollecito',
  ref: '2026',
  channel: 'mail',
  sentAt: new Date('2026-11-05T10:00:01Z'),
  sender: 'Carla Segre',
  ...change,
})

describe('il lavoro nelle proprietà dello script', () => {
  it('si rilegge com’era', () => {
    const state = memoryState()
    saveJob(state, job())
    expect(readJob(state)).toEqual(job())
  })

  it('un testo di 4.000 caratteri da tre byte sta in pezzi sotto i 9 KB, e si rilegge intero', () => {
    const state = memoryState()
    const body = '€'.repeat(3999) + '\n'
    saveJob(state, job({ body }))
    for (const value of state.values.values()) expect(Buffer.byteLength(value, 'utf8')).toBeLessThanOrEqual(9 * 1024)
    expect(state.values.size).toBeGreaterThan(2)
    expect(readJob(state)?.body).toBe(body)
  })

  it('un lavoro più corto dopo uno lungo si rilegge senza i pezzi vecchi', () => {
    const state = memoryState()
    saveJob(state, job({ body: '€'.repeat(4000) }))
    saveJob(state, job())
    expect(readJob(state)).toEqual(job())
  })

  it('un lavoro salvato prima di «skipped» e «unrecorded» si rilegge con le due voci vuote', () => {
    const state = memoryState()
    const { skipped, unrecorded, ...old } = job()
    void skipped
    void unrecorded
    state.set(SEND_JOB_KEY, '1')
    state.set(`${SEND_JOB_KEY}:0`, JSON.stringify(old))
    expect(readJob(state)).toEqual(job())
  })

  it('senza lavoro, o con una proprietà rotta, non c’è lavoro', () => {
    const state = memoryState()
    expect(readJob(state)).toBeNull()
    state.set(SEND_JOB_KEY, '1')
    state.set(`${SEND_JOB_KEY}:0`, '{rotto')
    expect(readJob(state)).toBeNull()
  })
})

describe('dispatchRef', () => {
  it('l’anno del sollecito è quello della quota da pagare oggi; la convocazione dice il giorno corto', () => {
    expect(dispatchRef('reminder', '2026-11-05', '', DEFAULT_DUES_SETTINGS)).toBe('2026')
    // Il rinnovo non segue la regola di ottobre, se vale solo per i nuovi soci.
    expect(dispatchRef('reminder', '2027-02-10', '', DEFAULT_DUES_SETTINGS)).toBe('2027')
    expect(dispatchRef('reminder', '2026-11-05', '', { ...DEFAULT_DUES_SETTINGS, newMemberOnly: false })).toBe('2027')
    expect(dispatchRef('notice', '2026-11-05', '2027-01-07', DEFAULT_DUES_SETTINGS)).toBe('Assemblea del 7/1/2027')
    expect(dispatchRef('message', '2026-11-05', '', DEFAULT_DUES_SETTINGS)).toBe('2026')
    expect(dispatchRef('opening', '2026-11-05', '', DEFAULT_DUES_SETTINGS)).toBe('apertura')
  })
})

describe('mailFor', () => {
  const dues = { amount: 30, iban: 'IT60X0542811101000000123456' }

  it('il sollecito: il saluto, il testo, «Come pagare» con la causale del socio, la firma e l’informativa', () => {
    const mail = mailFor(job(), member(), { dues })
    expect(mail).toMatchObject({
      to: 'marco.bellini@example.org',
      subject: 'La quota',
      name: 'Segreteria RAMI',
      replyTo: 'segreteria@retemicrofarm.it',
    })
    expect(mail.body.split('\n')).toEqual([
      'Ciao Marco,',
      '',
      'ti ricordiamo la quota.',
      '',
      'Come pagare',
      'Importo: 30 € (quota 2026)',
      'IBAN: IT60 X054 2811 1010 0000 0123 456',
      'Causale: tesseramento socio 2026 n. 2',
      '',
      'Grazie,',
      'la segreteria di RAMI',
      '',
      `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
    ])
    expect(mail.htmlBody).toBeUndefined()
  })

  it('senza IBAN il sollecito non dice come pagare; la comunicazione non lo dice mai', () => {
    expect(mailFor(job(), member(), { dues: null }).body).not.toContain('Come pagare')
    expect(mailFor(job({ sendKind: 'message' }), member(), { dues }).body).not.toContain('Come pagare')
  })

  it('l’apertura ha il tasto col link del socio, e il testo scritto entra nell’HTML come testo', () => {
    const url = 'https://soci.example.org/entra#t=' + 'a'.repeat(32)
    const mail = mailFor(
      job({ sendKind: 'opening', ref: 'apertura', body: 'da oggi <b>c’è</b>\nla Bussola' }),
      member(),
      {
        dues,
        url,
      },
    )
    expect(mail.body).toContain(`${MAIL_TEXTS.linkButton}:\n${url}\n`)
    expect(mail.htmlBody).toContain(`href="${url}"`)
    expect(mail.htmlBody).toContain('da oggi &lt;b&gt;c’è&lt;/b&gt;<br>la Bussola')
    expect(mail.htmlBody).toContain(PRIVACY_URL)
  })
})

describe('whatsAppText', () => {
  const dues = { amount: 30, iban: 'IT60X0542811101000000123456' }

  it('la presentazione, il testo uguale, per il sollecito come pagare, e la firma; niente piè di pagina', () => {
    const reminder = whatsAppText(job(), member({ firstName: 'Ivo' }), { dues })
    expect(reminder.split('\n')).toEqual([
      'Ciao Ivo, sono della segreteria di RAMI.',
      '',
      'ti ricordiamo la quota.',
      '',
      'Come pagare',
      'Importo: 30 € (quota 2026)',
      'IBAN: IT60 X054 2811 1010 0000 0123 456',
      'Causale: tesseramento socio 2026 n. 2',
      '',
      'Grazie, la segreteria di RAMI',
    ])
    expect(whatsAppText(job({ sendKind: 'notice' }), member(), { dues })).not.toContain('Come pagare')
  })

  it('l’apertura ha il suo messaggio, col link su una riga sua, senza il testo del modulo', () => {
    const url = 'https://soci.example.org/entra#t=' + 'b'.repeat(32)
    const opening = whatsAppText(job({ sendKind: 'opening' }), member(), { dues, url })
    expect(opening).toBe(WHATSAPP_TEXTS.opening('Marco', url))
    expect(opening.split('\n')).toContain(url)
    expect(opening).not.toContain('ti ricordiamo')
  })
})

describe('placeholderProblem', () => {
  it('l’oggetto o il testo col segnaposto non passano, senza badare a maiuscole; il testo dice quante parti', () => {
    expect(placeholderProblem('Notizie', 'tutto scritto')).toBeNull()
    expect(placeholderProblem('[da scrivere]', 'tutto scritto')).toEqual({
      field: 'subject',
      message: "Nell'oggetto c'è ancora [DA SCRIVERE]: scrivilo tu.",
    })
    expect(placeholderProblem('Notizie', DRAFTS.notice.body)).toEqual({
      field: 'body',
      message: 'Nel testo restano 4 parti [DA SCRIVERE]: sostituiscile, poi riprova.',
    })
    expect(placeholderProblem('Notizie', 'il giorno [Da Scrivere: quando]')).toEqual({
      field: 'body',
      message: 'Nel testo resta una parte [DA SCRIVERE]: sostituiscila, poi riprova.',
    })
  })
})

describe('recentSends', () => {
  const now = new Date('2026-11-12T09:00:00Z')

  it('le righe dello stesso tipo negli ultimi 7 giorni: il giorno dell’ultima e quante', () => {
    const rows = [
      row({ sentAt: new Date('2026-11-05T10:00:00Z') }),
      row({ memberNumber: '9', sentAt: new Date('2026-11-06T10:00:00Z'), channel: 'whatsapp' }),
      row({ memberNumber: '10', sentAt: new Date('2026-11-01T10:00:00Z') }),
      row({ kind: 'convocazione', sentAt: new Date('2026-11-11T10:00:00Z') }),
    ]
    expect(recentSends(rows, 'reminder', now, romeDate)).toEqual({ date: '2026-11-06', count: 2 })
    expect(recentSends(rows, 'message', now, romeDate)).toBeNull()
  })

  it('per l’apertura contano solo le righe «link» con «apertura», non i link mandati uno per uno', () => {
    const rows = [
      row({ kind: 'link', ref: '', sentAt: new Date('2026-11-10T10:00:00Z') }),
      row({ kind: 'link', ref: 'apertura', sentAt: new Date('2026-11-09T10:00:00Z') }),
    ]
    expect(recentSends(rows, 'opening', now, romeDate)).toEqual({ date: '2026-11-09', count: 1 })
  })
})

describe('remainingOf', () => {
  it('i soci del lavoro meno chi ha la riga dello stesso tipo e anno per mail dal via, e meno i non partiti', () => {
    const rows = [
      // Il Foglio perde i millisecondi: 10:00:00.000 è dopo il via delle 10:00:00.500, entro il secondo.
      row({ memberNumber: '2', sentAt: new Date('2026-11-05T10:00:00Z') }),
      // Un sollecito dell'anno prima, uno per WhatsApp e uno di prima del via non contano.
      row({ memberNumber: '9', ref: '2025' }),
      row({ memberNumber: '9', channel: 'whatsapp' }),
      row({ memberNumber: '9', sentAt: new Date('2026-11-04T10:00:00Z') }),
    ]
    expect(remainingOf(job({ recipients: ['2', '9', '10', '18'], failed: ['18'] }), rows)).toEqual(['9', '10'])
  })
})
