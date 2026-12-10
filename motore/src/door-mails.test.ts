import { describe, expect, it } from 'vitest'
import { applyMail, commitmentUrl, confirmMail, deliverMail, joinMail } from './door-mails.ts'
import { BUSSOLA_URL, PRIVACY_URL } from './form.ts'
import { OFFICE_ADDRESS } from './members.ts'

const LUCIA = { number: '1', firstName: 'Lucia', lastName: 'Abate', email: 'lucia.abate@example.org' }
const COMMITMENT = { id: 'IMP-0003', title: 'Curare la newsletter' }

describe('la mail di «Mi candido»', () => {
  const mail = applyMail({ commitment: COMMITMENT, member: LUCIA, on: '2026-11-05', proposerEmail: 'ugo@example.org' })

  it('va a chi ha proposto l’impegno, con la segreteria in copia, e le risposte alla segreteria', () => {
    expect(mail).toMatchObject({
      to: 'ugo@example.org',
      cc: OFFICE_ADDRESS,
      name: 'Segreteria RAMI',
      replyTo: OFFICE_ADDRESS,
      subject: 'Candidatura per l’impegno «Curare la newsletter» (IMP-0003)',
    })
    expect(mail.htmlBody).toBeUndefined()
  })

  it('dice chi si candida, a cosa, quando, cosa succede adesso e dove sta la scheda', () => {
    expect(mail.body).toBe(
      [
        'Ciao,',
        '',
        'Lucia Abate (numero socio 1) si candida per l’impegno «Curare la newsletter» (IMP-0003). L’ha chiesto ' +
          'dalla Bussola il 05/11/2026, dopo aver letto la scheda.',
        '',
        'La sua mail: lucia.abate@example.org',
        '',
        'Cosa succede adesso: chi prende l’impegno lo decide il Coordinamento. Poi la segreteria scrive l’incaricato ' +
          'nella scheda.',
        '',
        'La scheda dell’impegno, nella Riservata:',
        `${BUSSOLA_URL}/riservata/impegni/IMP-0003`,
        '',
        'Ti scriviamo perché hai proposto tu questo impegno. La segreteria è in copia.',
        '',
        'Grazie,',
        'la segreteria di RAMI',
        '',
        `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
      ].join('\n'),
    )
  })

  it('senza la mail del socio lo dice, e rimanda alla segreteria', () => {
    const without = applyMail({
      commitment: COMMITMENT,
      member: { ...LUCIA, email: '' },
      on: '2026-11-05',
      proposerEmail: 'ugo@example.org',
    })
    expect(without.body).toContain('Lucia Abate non ha una mail in «Soci»: la segreteria ha gli altri contatti.')
    expect(without.body).not.toContain('La sua mail:')
  })

  it('senza chi propone va alla sola segreteria, senza copia, e le dice perché', () => {
    const office = applyMail({ commitment: COMMITMENT, member: LUCIA, on: '2026-11-05', proposerEmail: null })
    expect(office.to).toBe(OFFICE_ADDRESS)
    expect(office.cc).toBeUndefined()
    expect(office.body).toContain(
      'Questa mail arriva solo alla segreteria: nella scheda manca chi ha proposto l’impegno, o non è fra le ' +
        'persone della Riservata. Passala tu a chi segue l’impegno.',
    )
    expect(office.body).not.toContain('Ti scriviamo perché hai proposto')
  })

  it('quando Google ha rifiutato la mail a chi propone, la seconda va alla sola segreteria e lo dice', () => {
    const office = applyMail({
      commitment: COMMITMENT,
      member: LUCIA,
      on: '2026-11-05',
      proposerEmail: null,
      proposerRejected: true,
    })
    expect(office.to).toBe(OFFICE_ADDRESS)
    expect(office.cc).toBeUndefined()
    expect(office.body).toContain(
      'Questa mail arriva solo alla segreteria: quella a chi ha proposto l’impegno non è partita, perché Google ' +
        'l’ha rifiutata. Guarda la sua mail nelle Persone della Riservata, e passala tu a chi segue l’impegno.',
    )
    expect(office.body).not.toContain('nella scheda manca chi ha proposto')
  })

  it('il link alla scheda in Riservata', () => {
    expect(commitmentUrl('IMP-0012')).toBe(`${BUSSOLA_URL}/riservata/impegni/IMP-0012`)
  })
})

describe('la mail di «Voglio partecipare»', () => {
  const mail = joinMail({
    groupName: 'Orti e Suoli',
    member: LUCIA,
    referentEmails: ['marta@example.org', 'ivo@example.org'],
  })

  it('va a tutti i referenti con la mail, in una mail sola, con le risposte alla segreteria', () => {
    expect(mail).toMatchObject({
      to: 'marta@example.org, ivo@example.org',
      name: 'Segreteria RAMI',
      replyTo: OFFICE_ADDRESS,
      subject: 'Una persona vuole partecipare a «Orti e Suoli»',
    })
    expect(mail.cc).toBeUndefined()
  })

  it('dice nome e mail del socio, il gruppo, cosa chiede e il consenso; niente numero socio', () => {
    expect(mail.body).toBe(
      [
        'Ciao,',
        '',
        'Lucia Abate vuole partecipare al GdL «Orti e Suoli»: l’ha chiesto dalla Bussola, e chiede che qualcuno del ' +
          'gruppo si faccia sentire.',
        '',
        'La sua mail: lucia.abate@example.org',
        'Ha dato il consenso a passare la sua mail ai referenti del gruppo, solo per questo.',
        '',
        'Scrivi tu a questa mail, per dire come si partecipa: per esempio il prossimo incontro, o la chat del gruppo. ' +
          'Non rispondere a questo messaggio: la risposta arriva alla segreteria.',
        '',
        'Ti scriviamo perché sei fra i referenti del GdL nella Bussola.',
        '',
        'Grazie,',
        'la segreteria di RAMI',
        '',
        `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
      ].join('\n'),
    )
    expect(mail.body).not.toContain('numero socio')
  })
})

describe('la mail di «Ho consegnato»', () => {
  const DELIVERED = {
    id: 'IMP-0003',
    title: 'Curare la newsletter',
    deliverables: 'Quattro numeri della newsletter',
    assigneeRole: 'redazione',
  }
  const mail = deliverMail({ commitment: DELIVERED, on: '2026-11-05', verifierEmails: ['vera@example.org'] })

  it('va a chi verifica, con la segreteria in copia e le risposte alla segreteria', () => {
    expect(mail).toMatchObject({
      to: 'vera@example.org',
      cc: OFFICE_ADDRESS,
      name: 'Segreteria RAMI',
      replyTo: OFFICE_ADDRESS,
      subject: 'Consegna dell’impegno «Curare la newsletter» (IMP-0003)',
    })
  })

  it('dice che l’impegno è consegnato, le consegne previste, il link alla scheda e cosa toccare', () => {
    expect(mail.body).toBe(
      [
        'Ciao,',
        '',
        'L’impegno «Curare la newsletter» (IMP-0003) è segnato come consegnato: chi lo ha preso (redazione) l’ha ' +
          'detto dalla Bussola il 05/11/2026.',
        '',
        'Le consegne previste dalla scheda: Quattro numeri della newsletter',
        '',
        'La scheda dell’impegno, nella Riservata:',
        `${BUSSOLA_URL}/riservata/impegni/IMP-0003`,
        '',
        'Se va bene, apri la scheda e tocca «Confermo la consegna». Se manca qualcosa, rispondi a questa mail: ' +
          'arriva alla segreteria.',
        '',
        'Ti scriviamo perché nella scheda sei tu a verificare la consegna. La segreteria è in copia.',
        '',
        'Grazie,',
        'la segreteria di RAMI',
        '',
        `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
      ].join('\n'),
    )
  })

  it('senza ruolo né consegne scritte lo dice, senza inventare', () => {
    const bare = deliverMail({
      commitment: { ...DELIVERED, deliverables: '', assigneeRole: '' },
      on: '2026-11-05',
      verifierEmails: ['vera@example.org'],
    })
    expect(bare.body).toContain('è segnato come consegnato: chi lo ha preso l’ha detto dalla Bussola il 05/11/2026.')
    expect(bare.body).toContain('La scheda non dice quali consegne sono previste.')
  })

  it('senza chi verifica con una mail va alla sola segreteria, senza copia, e le dice perché', () => {
    const office = deliverMail({ commitment: DELIVERED, on: '2026-11-05', verifierEmails: [] })
    expect(office.to).toBe(OFFICE_ADDRESS)
    expect(office.cc).toBeUndefined()
    expect(office.body).toContain(
      'Questa mail arriva solo alla segreteria: nella scheda manca chi verifica, o non ha una mail nelle Persone ' +
        'della Riservata. Passala tu a chi verifica la consegna.',
    )
    expect(office.body).not.toContain('sei tu a verificare')
  })

  it('due mail di chi verifica: una mail sola a tutte e due', () => {
    const two = deliverMail({
      commitment: DELIVERED,
      on: '2026-11-05',
      verifierEmails: ['a@example.org', 'b@example.org'],
    })
    expect(two.to).toBe('a@example.org, b@example.org')
  })
})

describe('la mail di «Confermo la consegna»', () => {
  const mail = confirmMail({ commitment: COMMITMENT, on: '2026-11-06', assigneeEmail: 'lucia.abate@example.org' })

  it('va all’incaricato, con la segreteria in copia', () => {
    expect(mail).toMatchObject({
      to: 'lucia.abate@example.org',
      cc: OFFICE_ADDRESS,
      replyTo: OFFICE_ADDRESS,
      subject: 'Consegna confermata: «Curare la newsletter» (IMP-0003)',
    })
  })

  it('dice che chi verifica ha confermato e che l’impegno è chiuso, con l’esito', () => {
    expect(mail.body).toBe(
      [
        'Ciao,',
        '',
        'Chi verifica ha confermato la consegna dell’impegno «Curare la newsletter» (IMP-0003), il 06/11/2026. ' +
          'L’impegno è chiuso, con esito «completato».',
        '',
        'Ti scriviamo perché hai preso tu questo impegno. La segreteria è in copia.',
        '',
        'Grazie,',
        'la segreteria di RAMI',
        '',
        `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
      ].join('\n'),
    )
  })

  it('senza la mail dell’incaricato va alla sola segreteria, che lo fa sapere', () => {
    const office = confirmMail({ commitment: COMMITMENT, on: '2026-11-06', assigneeEmail: null })
    expect(office.to).toBe(OFFICE_ADDRESS)
    expect(office.cc).toBeUndefined()
    expect(office.body).toContain(
      'Questa mail arriva solo alla segreteria: chi ha preso l’impegno non ha una mail in «Soci». Faglielo sapere tu.',
    )
  })
})
