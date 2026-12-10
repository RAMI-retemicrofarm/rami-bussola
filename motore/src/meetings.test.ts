import { describe, expect, it } from 'vitest'
import { DEMO_CODES } from './demo.ts'
import type { FormResponse, MeetingAnswer } from './form.ts'
import { applyMeetingResponses } from './meetings.ts'

const groups = [
  { id: 'GDL-orti', name: 'Orti e Suoli', formKey: DEMO_CODES['GDL-orti'] },
  { id: 'GDL-semi', name: 'Semi e Biodiversità', formKey: DEMO_CODES['GDL-semi'] },
]

const response = (fields: Partial<MeetingAnswer> = {}, id = 'm1'): FormResponse<MeetingAnswer> => ({
  id,
  submittedAt: new Date('2026-10-31T17:42:00Z'),
  answer: {
    group: 'Orti e Suoli',
    code: DEMO_CODES['GDL-orti'],
    day: '2026-11-05',
    time: '18:30',
    meet: 'https://meet.google.com/abc-defg-hij',
    visible: 'Sì',
    ...fields,
  },
})

describe('le risposte del Modulo «Prossimo incontro»', () => {
  it('una risposta valida diventa una riga di «Incontri», col GdL dal codice del gruppo', () => {
    expect(applyMeetingResponses([response()], groups)).toEqual([
      {
        response: response(),
        cells: {
          GdL: 'GDL-orti',
          'data e ora': '2026-11-05 18:30',
          'link Meet': 'https://meet.google.com/abc-defg-hij',
          'visibile ai soci': 'sì',
        },
        outcome: 'aggiunto',
      },
    ])
  })

  it('«No» vuol dire non visibile ai soci', () => {
    const [row] = applyMeetingResponses([response({ visible: 'No' })], groups)
    expect(row?.cells['visibile ai soci']).toBe('no')
  })

  it.each([
    ['il codice del gruppo è sbagliato', { code: 'sbagliato' }, 'codice del gruppo sbagliato'],
    ['il giorno non si legge', { day: '5 novembre' }, 'il giorno «5 novembre» non lo leggo'],
    ['l’ora non si legge', { time: 'sera' }, 'l’ora «sera» non la leggo'],
    ['il link non è di Meet', { meet: 'https://zoom.us/j/1' }, 'il link non è di Meet'],
  ])('se %s, la riga resta «da controllare» e non esce', (_, fields, reason) => {
    const [row] = applyMeetingResponses([response(fields)], groups)
    expect(row?.outcome).toBe(`da controllare: ${reason}`)
  })

  it('con un codice di due gruppi non sceglie', () => {
    const twins = [...groups, { id: 'GDL-copia', name: 'Copia', formKey: DEMO_CODES['GDL-orti'] }]
    expect(applyMeetingResponses([response()], twins)[0]?.outcome).toBe(
      'da controllare: il codice del gruppo è di più gruppi',
    )
  })
})

// Rammendo del 6/12/2026: il primo incontro vero è rimasto «da controllare», perché nel campo del link c'era tutto
// l'invito che Meet fa copiare. Qui un invito INVENTATO con lo stesso aspetto: il link, la riga del telefono col PIN e
// il secondo indirizzo per il telefono. Il campo di una riga del Modulo cambia gli a capo in spazi; un browser che li
// togliesse lascerebbe le righe attaccate.
const LINK = 'https://meet.google.com/abc-defg-hij'
const INVITE_LINES = [
  'Informazioni per partecipare a Google Meet',
  `Link alla videochiamata: ${LINK}`,
  'Oppure componi: (IT) +39 02 0000 0000 PIN: 000 000 000#',
  'Altri numeri di telefono: https://tel.meet/abc-defg-hij?pin=0000000000',
]
const INVITE = INVITE_LINES.join(' ')

describe('l’invito di Meet incollato intero (rammendo del 6/12/2026)', () => {
  it.each([
    ['a righe, come lo copia Meet', INVITE_LINES.join('\n')],
    ['su una riga, come lo lascia il campo del Modulo', INVITE],
    ['con le righe attaccate', INVITE_LINES.join('')],
  ])('l’invito %s diventa un incontro, e in «link Meet» resta il solo link', (_, meet) => {
    const [row] = applyMeetingResponses([response({ meet })], groups)
    expect(row?.outcome).toBe('aggiunto')
    expect(row?.cells['link Meet']).toBe(LINK)
  })

  it('il telefono e il PIN dell’invito non restano in nessuna cella', () => {
    const [row] = applyMeetingResponses([response({ meet: INVITE })], groups)
    expect(JSON.stringify(row?.cells)).not.toMatch(/PIN|0000|tel\.meet|Oppure/)
  })

  it('lo stesso link scritto due volte va bene', () => {
    const [row] = applyMeetingResponses([response({ meet: `${INVITE} ${LINK}` })], groups)
    expect(row?.outcome).toBe('aggiunto')
    expect(row?.cells['link Meet']).toBe(LINK)
  })

  it('con due link di Meet diversi non sceglie: la riga resta «da controllare», col motivo', () => {
    const [row] = applyMeetingResponses([response({ meet: `${INVITE} https://meet.google.com/xyz-wxyz-xyz` })], groups)
    expect(row?.outcome).toBe('da controllare: ci sono più link di Meet diversi')
    // Senza un link solo da tenere, resta ciò che è scritto, perché chi controlla capisca da dove viene.
    expect(row?.cells['link Meet']).toBe(`${INVITE} https://meet.google.com/xyz-wxyz-xyz`)
  })

  it.each([
    ['un testo senza link', 'ci vediamo in sede'],
    ['il link senza https://', 'meet.google.com/abc-defg-hij'],
    [
      'un link di Meet dentro un testo, con un codice diverso dal solito',
      'Link: https://meet.google.com/semi-dal-modulo',
    ],
    ['il codice attaccato a una parola in minuscolo', `Link alla videochiamata: ${LINK}oppure`],
  ])('con %s la riga resta «da controllare: il link non è di Meet»', (_, meet) => {
    const [row] = applyMeetingResponses([response({ meet })], groups)
    expect(row?.outcome).toBe('da controllare: il link non è di Meet')
    expect(row?.cells['link Meet']).toBe(meet)
  })

  it('il campo che è per intero un link di Meet resta com’è, anche con un codice diverso dal solito', () => {
    for (const meet of ['https://meet.google.com/semi-dal-modulo', `${LINK}?authuser=0`]) {
      const [row] = applyMeetingResponses([response({ meet })], groups)
      expect(row?.outcome).toBe('aggiunto')
      expect(row?.cells['link Meet']).toBe(meet)
    }
  })

  it('se un altro controllo ferma la risposta, in «link Meet» va lo stesso il solo link', () => {
    const [row] = applyMeetingResponses([response({ code: 'sbagliato', meet: INVITE })], groups)
    expect(row?.outcome).toBe('da controllare: codice del gruppo sbagliato')
    expect(row?.cells['link Meet']).toBe(LINK)
  })
})
