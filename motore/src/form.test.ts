import { isMeetUrl } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { DEMO_MEET, DEMO_MEETING_PREFILL_URL, DEMO_PREFILL_URL } from './demo.ts'
import {
  answerFrom,
  answerFromItems,
  BUSSOLA_URL,
  COMMITMENT_FORM,
  commitmentIdIn,
  commitmentLabel,
  FORM_PRIVACY_URL,
  isProjectId,
  MEET_LINK_MESSAGE,
  MEET_LINK_PATTERN,
  MEETING_FORM,
  missingQuestions,
  NO_CONTACTS,
  parsePrefilledUrl,
  prefilledUrl,
  PRIVACY_URL,
  projectIdIn,
  projectLabel,
  UPDATE_FORM,
} from './form.ts'

// TB: chi compila un Modulo è già dentro la Bussola, e il dominio dei soci non risponde ancora: fino alla consegna
// l'informativa dei Moduli è quella dell'anteprima. Le mail ai soci tengono l'indirizzo pubblico (receipt.ts).
describe('i tre Moduli, per la beta', () => {
  const forms = [UPDATE_FORM, MEETING_FORM, COMMITMENT_FORM]

  it('l’informativa dei Moduli è sull’anteprima; quella delle mail ai soci resta sul dominio dei soci', () => {
    expect(FORM_PRIVACY_URL).toBe('https://anteprima.rami-bussola.pages.dev/privacy')
    expect(PRIVACY_URL).toBe('https://bussola.retemicrofarm.it/privacy')
  })

  it.each(forms)('«$title» porta all’informativa sull’anteprima, non al dominio che non risponde', (form) => {
    expect(form.description).toContain(`Come usiamo i dati: ${FORM_PRIVACY_URL}`)
    expect(form.description).not.toContain('retemicrofarm.it')
  })

  it.each(forms)('«$title» dice «Non scrivere mail né numeri di telefono»', (form) => {
    expect(NO_CONTACTS).toBe('Non scrivere mail né numeri di telefono')
    expect(form.description).toContain(NO_CONTACTS)
  })

  it('«Proponi un impegno» chiede la mail di chi propone: la riga dice che quella va nella sua domanda', () => {
    const question = COMMITMENT_FORM.questions.find((candidate) => candidate.field === 'proposerEmail')
    expect(COMMITMENT_FORM.description).toContain(`nella domanda «${question?.title}»`)
  })
})

describe('il Modulo «Aggiorna il cantiere»', () => {
  it('raccoglie dati, quindi la descrizione ha il link all’informativa', () => {
    expect(UPDATE_FORM.description).toContain(FORM_PRIVACY_URL)
  })

  it('ha già scritti gruppo, cantiere e codice del gruppo, nel campo che dice di non cambiarlo', () => {
    expect(UPDATE_FORM.questions.slice(0, 3).map((question) => question.title)).toEqual([
      'Gruppo',
      'Cantiere',
      'Codice del gruppo: non cambiarlo',
    ])
  })

  it('poi chiede chi sei, a che punto è, cosa è successo, il prossimo passo, per quando e, in fondo, l’aiuto', () => {
    expect(UPDATE_FORM.questions.slice(3).map((question) => question.title)).toEqual([
      'Chi sei?',
      'A che punto è?',
      "Cosa è successo dall'ultima volta?",
      'Qual è il prossimo passo?',
      'Per quando?',
      'Ti serve aiuto da qualcuno?',
    ])
  })

  it('a che punto è: avvio, in corso, in revisione, in chiusura, chiuso', () => {
    const stage = UPDATE_FORM.questions.find((question) => question.field === 'stage')
    expect(stage?.choices).toEqual(['Avvio', 'In corso', 'In revisione', 'In chiusura', 'Chiuso'])
  })

  it('solo l’aiuto è facoltativo', () => {
    const optional = UPDATE_FORM.questions.filter((question) => !question.required).map((question) => question.field)
    expect(optional).toEqual(['help'])
  })

  it('il messaggio finale dice che si vedrà entro 10 minuti, e riporta alla Bussola', () => {
    expect(UPDATE_FORM.confirmation).toContain(
      'Grazie! Il tuo aggiornamento è arrivato. Sulla Bussola lo vedrai entro 10 minuti.',
    )
    expect(UPDATE_FORM.confirmation).toContain(`Torna alla Bussola: ${BUSSOLA_URL}/cantieri`)
  })

  // Il sito definitivo, rami-bussola.pages.dev, è vuoto fino alla consegna: chi tocca il link dopo il «Grazie!»
  // troverebbe una pagina di Cloudflare. Scelta del titolare del 16/11/2026: fino alla consegna si torna all'anteprima.
  it('«Torna alla Bussola» porta all’anteprima, nei tre Moduli, finché il sito definitivo è vuoto', () => {
    expect(BUSSOLA_URL).toBe('https://anteprima.rami-bussola.pages.dev')
    expect(MEETING_FORM.confirmation).toContain(`Torna alla Bussola: ${BUSSOLA_URL}`)
    expect(COMMITMENT_FORM.confirmation).toContain(`Torna alla Bussola: ${BUSSOLA_URL}/riservata`)
    for (const form of [UPDATE_FORM, MEETING_FORM, COMMITMENT_FORM])
      expect(form.confirmation).not.toContain('https://rami-bussola.pages.dev')
  })
})

describe('answerFromItems', () => {
  it('riconosce le risposte dal titolo della domanda', () => {
    const answer = answerFromItems([
      { title: 'Gruppo', response: 'Orti e Suoli' },
      { title: 'Codice del gruppo: non cambiarlo', response: 'k1' },
      { title: 'A che punto è?', response: 'In corso' },
      { title: 'Per quando?', response: '2026-11-20' },
      { title: 'Una domanda aggiunta a mano', response: 'x' },
    ])
    expect(answer).toMatchObject({ group: 'Orti e Suoli', code: 'k1', stage: 'In corso', dueOn: '2026-11-20' })
    expect(answer.help).toBe('')
  })
})

describe('il link precompilato', () => {
  const links = parsePrefilledUrl(DEMO_PREFILL_URL)

  it('trova le domande precompilate nel link di prova che dà Google', () => {
    expect(links.entries).toEqual({ group: 'entry.1001', project: 'entry.1002', code: 'entry.1003' })
    expect(links.base).toBe('https://docs.google.com/forms/d/e/1FAIpQLSdemo/viewform?usp=pp_url')
  })

  it('se manca una domanda si ferma', () => {
    expect(() => parsePrefilledUrl('https://docs.google.com/forms/d/e/x/viewform?entry.1=BUSSOLAGRUPPO')).toThrow(
      'il link precompilato non ha la domanda «Cantiere»',
    )
  })

  it('scrive gruppo, cantiere e codice, codificati', () => {
    const url = prefilledUrl(links, { group: 'Semi e Biodiversità', project: 'Scambio (CAN-0002)', code: 'k1' })
    expect(url).toBe(
      'https://docs.google.com/forms/d/e/1FAIpQLSdemo/viewform?usp=pp_url' +
        '&entry.1001=Semi%20e%20Biodiversit%C3%A0&entry.1002=Scambio%20(CAN-0002)&entry.1003=k1',
    )
  })

  it('senza cantiere lascia vuota quella domanda', () => {
    expect(prefilledUrl(links, { group: 'Orti', code: 'k1' })).not.toContain('entry.1002')
  })
})

describe('il cantiere nella risposta', () => {
  it('si scrive col titolo e l’id, e l’id si ritrova', () => {
    const label = projectLabel({ id: 'CAN-0012', title: 'Rete dei mercati' })
    expect(label).toBe('Rete dei mercati (CAN-0012)')
    expect(projectIdIn(label)).toBe('CAN-0012')
  })

  it('un nome senza id vuol dire un cantiere nuovo', () => {
    expect(projectIdIn('Corso di potatura')).toBeNull()
  })

  // Per questo un cantiere con un id diverso non ha il tasto (snapshots.ts), e «Salute» lo segnala (content.ts).
  it('un id in un’altra forma il Modulo non lo ritrova: vale come un cantiere nuovo', () => {
    expect(projectIdIn(projectLabel({ id: 'prova-1', title: 'Orto di prova' }))).toBeNull()
    expect(isProjectId('CAN-0012')).toBe(true)
    for (const id of ['prova-1', 'can-0012', 'CAN-', 'CAN-12a', 'XCAN-0012', 'CAN-0012 bis'])
      expect(isProjectId(id), id).toBe(false)
  })
})

describe('il Modulo «Prossimo incontro»', () => {
  it('ha già scritti gruppo e codice del gruppo, poi chiede giorno, ora, link di Meet e se è visibile ai soci', () => {
    expect(MEETING_FORM.questions.map((question) => question.title)).toEqual([
      'Gruppo',
      'Codice del gruppo: non cambiarlo',
      'Che giorno?',
      'A che ora comincia?',
      'Il link di Meet',
      'È visibile ai soci?',
    ])
    expect(MEETING_FORM.questions.every((question) => question.required)).toBe(true)
    expect(MEETING_FORM.questions.find((question) => question.field === 'visible')?.choices).toEqual(['Sì', 'No'])
    expect(MEETING_FORM.description).toContain(FORM_PRIVACY_URL)
  })

  // Rammendo del 6/12/2026: il Modulo non sa se l'incontro uscirà (il motore lo controlla dopo), quindi non dice «è
  // arrivato» e dice cosa fare se non compare. Le parole le ha scelte il titolare il 6/12.
  it('il messaggio finale non promette: dice entro quando si vede l’incontro, e cosa fare se non c’è', () => {
    expect(MEETING_FORM.confirmation).toBe(
      'Grazie! Sulla Bussola l’incontro compare entro 10 minuti. Se dopo 10 minuti non lo vedi, scrivi a chi cura la ' +
        `Bussola.\n\nTorna alla Bussola: ${BUSSOLA_URL}`,
    )
    expect(MEETING_FORM.confirmation).not.toContain('arrivato')
  })

  // Rammendo del 6/12/2026: l'invito di Meet incollato intero va bene (il motore ne tiene il link); un testo senza un
  // link di Meet Google lo ferma prima dell'invio, col messaggio. Testi approvati dal titolare il 6/12.
  it('la domanda del link dice che va bene anche l’invito intero, e ha il controllo col suo messaggio', () => {
    expect(MEETING_FORM.questions.find((question) => question.field === 'meet')).toEqual({
      field: 'meet',
      title: 'Il link di Meet',
      help:
        'Incolla il link della videochiamata, che comincia con https://meet.google.com/. Va bene anche tutto ' +
        'l’invito che Meet fa copiare: la Bussola tiene solo il link.',
      kind: 'text',
      required: true,
      check: { contains: MEET_LINK_PATTERN, message: MEET_LINK_MESSAGE },
    })
    expect(MEET_LINK_PATTERN).toBe('https://meet\\.google\\.com/[A-Za-z0-9_-]+')
    expect(MEET_LINK_MESSAGE).toBe('Qui serve il link di Meet, che comincia con https://meet.google.com/')
  })

  it('gli altri due Moduli non hanno controlli di questo tipo', () => {
    for (const form of [UPDATE_FORM, COMMITMENT_FORM])
      expect(form.questions.filter((question) => 'check' in question)).toEqual([])
  })

  // Google legge il controllo con le sue regole; qui lo stesso testo come espressione di JavaScript, che per questi
  // pezzi (lettere, il punto con la barra davanti, gli insiemi fra quadre) si comporta allo stesso modo. Dalla
  // revisione del 6/12/2026 passano anche i link con un nome scelto e le maiuscole, che il motore accetta come prima.
  it.each([
    ['il solo link', 'https://meet.google.com/abc-defg-hij', true],
    ['l’invito su una riga', 'Link alla videochiamata: https://meet.google.com/abc-defg-hij Oppure componi: …', true],
    ['l’invito con le righe attaccate', 'videochiamata: https://meet.google.com/abc-defg-hijOppure componi: …', true],
    ['il link con un pezzo dopo', 'https://meet.google.com/abc-defg-hij?authuser=0', true],
    ['un link con un nome scelto', 'https://meet.google.com/orti-e-suoli', true],
    ['il codice in maiuscolo', 'https://meet.google.com/ABC-DEFG-HIJ', true],
    ['un link di Zoom', 'https://zoom.us/j/1', false],
    ['il link senza https://', 'meet.google.com/abc-defg-hij', false],
    ['il link con http://', 'http://meet.google.com/abc-defg-hij', false],
    ['l’indirizzo di Meet senza la riunione', 'https://meet.google.com/', false],
    ['un testo senza link', 'ci vediamo in sede', false],
  ])('il controllo, con %s («%s»), lascia inviare: %s', (_, text, passes) => {
    expect(new RegExp(MEET_LINK_PATTERN).test(text)).toBe(passes)
  })

  // Revisione del 6/12/2026: il controllo del Modulo non deve fermare un link che il sito pubblica. I link di prova
  // sono quelli col nome, come li accetta `isMeetUrl`.
  it('il controllo lascia inviare ogni link che il sito accetta', () => {
    const links = [...Object.values(DEMO_MEET), 'https://meet.google.com/abc-defg-hij?authuser=0']
    for (const link of links) {
      expect(isMeetUrl(link), link).toBe(true)
      expect(new RegExp(MEET_LINK_PATTERN).test(link), link).toBe(true)
    }
  })

  it('il link precompilato scrive gruppo e codice, senza cantiere', () => {
    const links = parsePrefilledUrl(DEMO_MEETING_PREFILL_URL, MEETING_FORM)
    expect(links.entries).toEqual({ group: 'entry.2001', code: 'entry.2002' })
    expect(prefilledUrl(links, { group: 'Orti e Suoli', code: 'k1' })).toBe(
      'https://docs.google.com/forms/d/e/1FAIpQLSincontro/viewform?usp=pp_url&entry.2001=Orti%20e%20Suoli&entry.2002=k1',
    )
  })

  it('se il Modulo è cambiato, il messaggio dice quale', () => {
    expect(() =>
      parsePrefilledUrl('https://docs.google.com/forms/d/e/x/viewform?entry.1=BUSSOLAGRUPPO', MEETING_FORM),
    ).toThrow(
      'Il Modulo «Prossimo incontro» è cambiato: il link precompilato non ha la domanda «Codice del gruppo: non cambiarlo».',
    )
  })

  it('riconosce le risposte dal titolo della domanda', () => {
    const answer = answerFrom(MEETING_FORM, [
      { title: 'Che giorno?', response: '2026-11-05' },
      { title: 'A che ora comincia?', response: '18:30' },
      { title: 'È visibile ai soci?', response: 'No' },
    ])
    expect(answer).toEqual({ group: '', code: '', day: '2026-11-05', time: '18:30', meet: '', visible: 'No' })
  })
})

describe('il Modulo «Proponi un impegno»', () => {
  const titles = (fields: string[]) =>
    COMMITMENT_FORM.questions.filter((question) => fields.includes(question.field)).map((question) => question.title)

  it('ha i campi dei sette blocchi, nell’ordine della scheda, dopo la scelta della riga', () => {
    expect(COMMITMENT_FORM.questions.map((question) => question.title)).toEqual([
      'Quale impegno scrivi?',
      // 1. cosa si fa
      'Cosa si fa?',
      // 2. per quale cantiere o GdL
      'Per quale cantiere o GdL?',
      // 3. quanto tempo, fino a quando, il tipo
      'Quante giornate?',
      'Fino a quando?',
      'Di che tipo è?',
      // 4. cosa consegni e chi verifica
      'Cosa consegni?',
      'Chi verifica? Il numero socio',
      // 5. come vieni pagato
      'Come vieni pagato o rimborsato?',
      'Quanto è il compenso, in euro?',
      'Il compenso si vede ai soci?',
      // 6. chi l'ha approvato: chi lo propone
      'Chi lo propone? Il tuo nome',
      'Il tuo cognome',
      'Il tuo numero socio',
      'La tua mail',
      // 7. se serve smettere
      'Se serve smettere: come si lascia?',
      'E come si revoca?',
    ])
  })

  it('ogni campo ha un aiuto sotto', () => {
    for (const question of COMMITMENT_FORM.questions) expect(question.help.length, question.title).toBeGreaterThan(20)
  })

  it('i testi liberi chiedono di non scrivere nomi, mail o telefoni; «Cosa si fa?» dice che va anche sul sito', () => {
    const PRIVACY =
      'Non scrivere nomi, mail o telefoni di soci: questa scheda la leggono il Direttivo e il Coordinamento'
    const help = (field: string) => COMMITMENT_FORM.questions.find((question) => question.field === field)?.help
    for (const field of ['deliverables', 'leave', 'revoke']) expect(help(field), field).toContain(`${PRIVACY}.`)
    expect(help('what')).toContain(`${PRIVACY}, e dopo la ratifica si vede anche sul sito dei soci.`)
  })

  it('obbligatori: la riga, cosa, cantiere, tipo, retribuzione, giornate, fino a quando, consegne, chi verifica, chi propone, come si smette', () => {
    const required = COMMITMENT_FORM.questions.filter((question) => question.required).map((question) => question.field)
    expect(required.sort()).toEqual(
      [
        'row',
        'what',
        'for',
        'term',
        'pay',
        'days',
        'until',
        'deliverables',
        'verifier',
        'proposerFirstName',
        'proposerLastName',
        'proposer',
        'proposerEmail',
        'leave',
        'revoke',
      ].sort(),
    )
    const optional = COMMITMENT_FORM.questions
      .filter((question) => !question.required)
      .map((question) => question.field)
    expect(titles(optional)).toEqual(['Quanto è il compenso, in euro?', 'Il compenso si vede ai soci?'])
  })

  it('chi propone scrive nome, cognome, numero socio e mail; la mail la controlla Google, e l’aiuto dice dove restano', () => {
    const field = (name: string) => COMMITMENT_FORM.questions.find((question) => question.field === name)
    expect(field('proposerEmail')?.kind).toBe('email')
    expect(field('proposerFirstName')?.help).toContain(
      'Nome, cognome e mail restano nel Foglio della Bussola, che leggono la segreteria e chi cura la Bussola',
    )
    expect(field('proposerFirstName')?.help).toContain('sul sito e nella Riservata non escono')
    expect(field('proposer')?.help).toContain('fra le Persone della Riservata')
  })

  it('la riga si sceglie da un elenco; tipo e retribuzione hanno le loro parole', () => {
    const field = (name: string) => COMMITMENT_FORM.questions.find((question) => question.field === name)
    expect(field('row')?.kind).toBe('list')
    expect(field('term')?.choices).toEqual(['Continuativo', 'A progetto'])
    expect(field('pay')?.choices).toEqual(['Volontario', 'Rimborso spese', 'Compenso'])
    expect(field('feeVisible')?.choices).toEqual(['Sì', 'No'])
  })

  it('raccoglie dati: c’è il link all’informativa; il messaggio finale dice «Da approvare» entro 10 minuti', () => {
    expect(COMMITMENT_FORM.description).toContain(FORM_PRIVACY_URL)
    expect(COMMITMENT_FORM.confirmation).toContain('in «Da approvare», la vedrai entro 10 minuti.')
  })

  it('la riga si scrive col titolo e l’id, e dall’id si ritrova', () => {
    const label = commitmentLabel({ id: 'IMP-0001', title: 'La cura della Bussola' })
    expect(label).toBe('La cura della Bussola (IMP-0001)')
    expect(commitmentIdIn(label)).toBe('IMP-0001')
    expect(commitmentIdIn('La cura della Bussola')).toBeNull()
  })

  it('un Modulo creato prima delle domande nuove: la preparazione dice quali mancano, coi titoli', () => {
    const before = COMMITMENT_FORM.questions
      .filter((question) => !['proposerFirstName', 'proposerLastName', 'proposerEmail'].includes(question.field))
      .map((question) => ` ${question.title.toUpperCase()}`)
    expect(missingQuestions(COMMITMENT_FORM, before).map((question) => question.title)).toEqual([
      'Chi lo propone? Il tuo nome',
      'Il tuo cognome',
      'La tua mail',
    ])
    const all = COMMITMENT_FORM.questions.map((question) => question.title)
    expect(missingQuestions(COMMITMENT_FORM, all)).toEqual([])
  })

  it('le risposte si leggono dai titoli', () => {
    const answer = answerFrom(COMMITMENT_FORM, [
      { title: 'Quale impegno scrivi?', response: 'La cura della Bussola (IMP-0001) ' },
      { title: 'Quante giornate?', response: '12' },
    ])
    expect(answer.row).toBe('La cura della Bussola (IMP-0001)')
    expect(answer.days).toBe('12')
    expect(answer.fee).toBe('')
  })
})
