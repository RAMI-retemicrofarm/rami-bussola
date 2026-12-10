// La bacheca degli impegni (T10): /impegni coi filtri, la scheda in sette blocchi, «Mi candido» con la rilettura e la
// spunta, e la risposta della porta a parole. Chi ha preso un impegno, chi verifica e chi propone si dicono col ruolo,
// mai col nome né col numero. La porta è un `fetch` finto.
import { parseApplyPayload, parseSignedRequest, type DoorAnswer, type SiteCommitment } from '@bussola/condiviso'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  daysAgo,
  DOOR_VARS,
  EMAILS,
  enterWith,
  requestMembersPage,
  requestPage,
  reservedWithOffice,
  siteCommitment,
  siteFixture,
  siteWithCommitments,
  visibleText,
  type PageData,
} from './testing.ts'
import { formatDay } from './ui.tsx'
import { takenText, timeText } from './bacheca.tsx'

const site = siteWithCommitments()
const today = new Date().toISOString().slice(0, 10)

/** La porta finta: ricorda i corpi delle richieste e risponde l'esito dato. */
function fakeDoor(answer: DoorAnswer | Response = { outcome: 'done' }) {
  const bodies: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body))
    if (answer instanceof Response) return answer
    return Response.json({ ok: answer.outcome === 'done' || answer.outcome === 'already', ...answer })
  })
  return bodies
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Una pagina dei soci, come il socio 101 entrato dal suo link. */
const asMember = async (path: string, data: PageData = {}) =>
  requestMembersPage(path, await enterWith(), { site, ...data })

/** Una pagina su pages.dev, come la persona con quella mail (il rappresentante ha il numero 34). */
const asPerson = (path: string, email: string = EMAILS.rep, data: PageData = {}) =>
  requestPage(path, email, { site, ...data })

/** I tasti della pagina, fuori dalla barra: ogni link o bottone `btn`, pieno o di carta. */
const buttons = (html: string) => {
  const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? ''
  return [...main.matchAll(/<(a|button)\b[^>]*\bclass="btn[^"]*"[^>]*>[\s\S]*?<\/\1>/g)].map(([tag]) => tag)
}

/** I titoli degli impegni nell'elenco, in ordine. */
const titles = (html: string) => [...html.matchAll(/<h2 class="scheda-titolo">([^<]+)<\/h2>/g)].map((m) => m[1])

describe('/impegni', () => {
  it('dice cosa è, e di partenza mostra gli aperti, col numero accanto a ogni filtro', async () => {
    const { res, html } = await asMember('/impegni')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const text = visibleText(html)
    expect(text).toContain('Lavori da prendere per l’associazione, ognuno con la sua scheda.')
    expect(titles(html)).toEqual(['Mappa dei semenzai', 'Grafica del Raduno'])
    expect(html).toContain('<a href="/impegni" aria-current="page">Aperti (2)</a>')
    expect(html).toContain('<a href="/impegni?filtro=presi">Presi (2)</a>')
    expect(html).toContain('<a href="/impegni?filtro=miei">Miei (1)</a>')
  })

  it('per ogni impegno: a cosa serve, per chi, il tempo e fino a quando, e la scheda', async () => {
    const { html } = await asMember('/impegni')
    const text = visibleText(html)
    expect(text).toContain('Segnare sulla mappa i semenzai dei soci.')
    expect(text).toContain('Per GdL Orti e Suoli')
    expect(text).toContain(`Tempo ${timeText(site.commitments[0]!, today)}`)
    expect(html).toContain('href="/impegni/IMP-0006"')
  })

  // L'impegno di prova finisce fra 60 giorni: se cade l'1, l'8 o l'11 la pagina scrive «fino all’». Le parole si provano
  // qui, su date ferme.
  it.each([
    ['2027-01-30', '5 giornate · fino al 30 gennaio 2027 · a progetto'],
    ['2027-02-08', '5 giornate · fino all’8 febbraio 2027 · a progetto'],
    ['2027-02-11', '5 giornate · fino all’11 febbraio 2027 · a progetto'],
    ['2027-03-01', '5 giornate · fino all’1 marzo 2027 · a progetto'],
  ])('il tempo di un impegno che finisce il %s: «%s»', (until, words) => {
    expect(timeText({ ...site.commitments[0]!, until }, '2026-12-10')).toBe(words)
  })

  it('«Apri la scheda» ha nel nome il titolo dell’impegno', async () => {
    const { html } = await asMember('/impegni')
    expect(html).toContain(
      '<a class="btn sec mini" href="/impegni/IMP-0006" aria-label="Apri la scheda: Mappa dei semenzai">Apri la scheda</a>',
    )
    expect(html).not.toContain('class="vh"')
  })

  it('ogni card dice come si è pagati: un impegno col compenso non sembra volontario, anche senza la cifra', async () => {
    const text = visibleText((await asMember('/impegni')).html)
    expect(text).toContain('Pagamento C’è un compenso: la cifra non è pubblicata sulla Bussola.')
    expect(text).toContain('Pagamento Compenso: 250 €')
    expect(text.match(/Pagamento/g)).toHaveLength(2)
    expect(visibleText((await asMember('/impegni?filtro=presi')).html)).toContain('Pagamento Rimborso spese')
  })

  it('i dati delle card restano in due colonne: «impilato» è solo della scheda e della rilettura', async () => {
    const { html } = await asMember('/impegni')
    expect(html).toContain('<dl class="dati fisso">')
    expect(html).not.toContain('impilato')
  })

  it('«Presi» mostra gli impegni presi e in corso con «Preso» e il ruolo (i consegnati con «Consegnato»), mai un nome né un numero', async () => {
    const { html } = await asMember('/impegni?filtro=presi')
    expect(titles(html)).toEqual(['Banco dei semi agli scambi', 'Verbali del Coordinamento'])
    const text = visibleText(html)
    expect(text).toContain('Preso · una persona di Semi e Biodiversità')
    expect(text).toContain('Preso · una persona della segreteria')
    expect(text).not.toMatch(/\b(101|56)\b/)
    expect(html).toContain('<a href="/impegni?filtro=presi" aria-current="page">Presi (2)</a>')
  })

  it('un preso senza ruolo si dice col GdL, o con ciò che è scritto', async () => {
    const commitments = [
      siteCommitment({ id: 'IMP-0020', title: 'Uno', status: 'taken', groupId: 'GDL-semi', assigneeNumber: '7' }),
      siteCommitment({ id: 'IMP-0021', title: 'Due', status: 'delivered', groupId: null, forLabel: 'Coordinamento' }),
    ]
    const { html } = await asMember('/impegni?filtro=presi', { site: { ...siteFixture(), commitments } })
    expect(visibleText(html)).toContain('Preso · GdL Semi e Biodiversità')
    // Da T10b un consegnato dice «Consegnato», col GdL o con ciò che è scritto allo stesso modo.
    expect(visibleText(html)).toContain('Consegnato · Coordinamento')
  })

  it('«Miei» sono quelli presi da chi guarda', async () => {
    const { html } = await asMember('/impegni?filtro=miei')
    expect(titles(html)).toEqual(['Banco dei semi agli scambi'])
    const rep = await asPerson('/impegni?filtro=miei')
    expect(titles(rep.html)).toEqual([])
    expect(visibleText(rep.html)).toContain('Non hai ancora preso nessun impegno.')
    expect(rep.html).toContain('href="/impegni">Guarda gli impegni aperti</a>')
    expect(rep.html).toContain('<a href="/impegni?filtro=miei" aria-current="page">Miei (0)</a>')
  })

  it('senza numero socio «Miei» non c’è, e il filtro vale «Aperti»', async () => {
    const { html } = await asPerson('/impegni?filtro=miei', EMAILS.office, { reserved: await reservedWithOffice() })
    expect(html).not.toContain('filtro=miei')
    expect(titles(html)).toEqual(['Mappa dei semenzai', 'Grafica del Raduno'])
  })

  it('un filtro sconosciuto vale «Aperti»', async () => {
    const { html } = await asMember('/impegni?filtro=tutti')
    expect(titles(html)).toEqual(['Mappa dei semenzai', 'Grafica del Raduno'])
  })

  it('senza impegni lo dice', async () => {
    const { html } = await asMember('/impegni', { site: siteFixture() })
    expect(visibleText(html)).toContain('Non ci sono impegni aperti, per ora.')
    expect(html).toContain('Aperti (0)')
    expect(visibleText((await asMember('/impegni?filtro=presi', { site: siteFixture() })).html)).toContain(
      'Nessun impegno è ancora stato preso.',
    )
  })

  it('senza l’istantanea del sito lo dice a parole', async () => {
    const { res, html } = await asPerson('/impegni', EMAILS.rep, { site: null })
    expect(res.status).toBe(200)
    expect(visibleText(html)).toContain(
      'Gli impegni non si vedono per ora. Riprova fra qualche minuto; se non va, scrivi alla segreteria.',
    )
    expect(visibleText(html)).not.toContain('Foglio')
    expect(html).toContain('href="mailto:segreteria@retemicrofarm.it">Scrivi alla segreteria</a>')
    // TSb: «Scrivi alla segreteria» è l'unica azione della pagina, ed è pieno.
    expect(buttons(html)).toEqual([
      '<a class="btn" href="mailto:segreteria@retemicrofarm.it">Scrivi alla segreteria</a>',
    ])
  })

  it('in fondo «Hai un’idea?», col canale concreto e il Primo giorno', async () => {
    const { html } = await asMember('/impegni', { site: siteFixture() })
    const text = visibleText(html)
    expect(text).toContain(
      'Hai un’idea? Parlane col rappresentante del tuo GdL. Se non sei in un GdL, scrivi alla segreteria: segreteria@retemicrofarm.it',
    )
    expect(html).toContain('<a class="voce" href="mailto:segreteria@retemicrofarm.it">segreteria@retemicrofarm.it</a>')
    expect(text).toContain('Non sei ancora in un GdL? Il primo giorno ti spiega come entrare.')
    expect(html).toContain('href="/primo-giorno"')
  })

  it('nella barra la voce «Impegni» è segnata', async () => {
    const { html } = await asMember('/impegni')
    expect(html).toMatch(/<a href="\/impegni" class="on" aria-current="page">/)
  })
})

describe('/impegni/<id>', () => {
  it('la scheda in sette blocchi, coi titoli del disegno', async () => {
    const { res, html } = await asMember('/impegni/IMP-0006')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toContain('<h1>Mappa dei semenzai</h1>')
    expect([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1])).toEqual([
      'Cosa si fa',
      'Per quale cantiere o GdL',
      'Quanto tempo e fino a quando',
      'Cosa consegni e chi controlla',
      'Come vieni pagato o rimborsato',
      'Chi l’ha approvato',
      'Se serve smettere',
    ])
    const text = visibleText(html)
    expect(text).toContain('Aperto')
    expect(text).toContain('Consegni La mappa, con almeno venti semenzai.')
    expect(text).toContain('Chi controlla Direttivo')
    expect(text).toContain(`Proposto da Rappresentante, il ${formatDay(site.commitments[0]!.proposedOn!, today)}`)
    expect(text).toContain('Se vuoi smettere Con due settimane di preavviso.')
    expect(text).toContain('Se l’associazione lo chiude Il Direttivo, sentito il Coordinamento.')
  })

  it('i quattro elenchi della scheda hanno le etichette sopra («impilato»)', async () => {
    const { html } = await asMember('/impegni/IMP-0006')
    expect(html.match(/<dl class="dati impilato">/g)).toHaveLength(4)
    expect(html).not.toContain('<dl class="dati">')
  })

  it('il compenso nascosto non dà la cifra, e dice che c’è; quello visibile la dà', async () => {
    const hidden = visibleText((await asMember('/impegni/IMP-0006')).html)
    expect(hidden).toContain('Come C’è un compenso: la cifra non è pubblicata sulla Bussola.')
    expect(hidden).not.toContain('€')
    const shown = visibleText((await asMember('/impegni/IMP-0011')).html)
    expect(shown).toContain('Come Compenso Compenso 250 €')
  })

  // TSb (30/11): «Non ancora scritto» ha l'iniziale maiuscola come gli altri valori della scheda (scelta del titolare,
  // dal designer); qui sta sempre da solo, in un `dd` o in una riga, mai dentro una frase.
  it('chi verifica e chi propone senza ruolo si dicono «Non ancora scritto», mai con un numero', async () => {
    const text = visibleText((await asMember('/impegni/IMP-0011')).html)
    expect(text).toContain('Chi controlla Non ancora scritto')
    expect(text).toContain('Proposto da Non ancora scritto')
    expect(text).not.toContain('non ancora scritto')
  })

  // TSb, 30/11, dalla revisione dei ritocchi: attaccata a «Non ancora scritto», la data si leggeva «scritto il …».
  it('una proposta senza chi propone dice la data a parte, e la delibera che manca «Non scritta»', async () => {
    const commitments = [siteCommitment({ id: 'IMP-0099', title: 'T', proposedOn: daysAgo(3) })]
    const { html } = await asMember('/impegni/IMP-0099', { site: { ...siteFixture(), commitments } })
    const text = visibleText(html)
    expect(text).toContain(`Proposto da Non ancora scritto; proposto il ${formatDay(daysAgo(3), today)}`)
    expect(text).not.toContain('Non ancora scritto, il')
    // Come nella Riservata, nessun valore da solo in un `dd` comincia minuscolo: c'era ancora «non scritta».
    expect(text).toContain('Delibera del Coordinamento Non scritta')
    expect(html).not.toMatch(/<dd[^>]*>\s*[a-zàèéìòù]/)
  })

  it('un aperto, a chi ha un numero socio, ha «Mi candido» col link all’informativa accanto', async () => {
    for (const { html } of [await asMember('/impegni/IMP-0006'), await asPerson('/impegni/IMP-0006')]) {
      expect(html).toContain(
        '<div class="tasto-e-link"><a class="btn" href="/impegni/IMP-0006/candidati">Mi candido</a><a href="/privacy">Come usiamo i tuoi dati</a></div>',
      )
    }
  })

  it('senza numero socio niente tasto: una riga dice come ci si candida', async () => {
    const { html } = await asPerson('/impegni/IMP-0006', EMAILS.office, { reserved: await reservedWithOffice() })
    expect(html).not.toContain('/candidati')
    expect(visibleText(html)).toContain('Ci si candida dal proprio link personale di socio')
  })

  it('un impegno preso dice «Preso» col ruolo, senza tasto, senza nome né numero', async () => {
    const { html } = await asMember('/impegni/IMP-0007')
    expect(visibleText(html)).toContain('Preso · una persona di Semi e Biodiversità')
    expect(html).not.toContain('/candidati')
    expect(visibleText(html)).not.toMatch(/\b101\b/)
  })

  it('un impegno consegnato dice «Consegnato» col ruolo; preso e in corso restano «Preso» (collaudo di T10b)', () => {
    const group = () => undefined
    const of = (status: SiteCommitment['status']) =>
      takenText(siteCommitment({ id: 'IMP-0099', title: 'T', status, assigneeRole: 'una persona di Orti' }), group)
    expect(of('delivered')).toBe('Consegnato · una persona di Orti')
    expect(of('taken')).toBe('Preso · una persona di Orti')
    expect(of('ongoing')).toBe('Preso · una persona di Orti')
    const bare = siteCommitment({ id: 'IMP-0099', title: 'T', status: 'delivered', groupId: null, forLabel: '' })
    expect(takenText(bare, group)).toBe('Consegnato')
  })

  it.each(['/impegni/IMP-0099', '/impegni/nonimpegno', '/impegni/IMP-1%20', '/impegni/IMP-0099/candidati'])(
    '%s dà 404',
    async (path) => {
      const { res, html } = await asMember(path)
      expect(res.status).toBe(404)
      expect(html).toContain('<h1>Impegno non trovato</h1>')
      expect(html).toContain('href="/impegni"')
      // TSb: un'azione sola, e il tasto è pieno.
      expect(buttons(html)).toEqual(['<a class="btn" href="/impegni">Guarda gli impegni</a>'])
    },
  )

  it('senza l’istantanea l’impegno che non c’è ha due strade, tutte e due di carta', async () => {
    const { res, html } = await asMember('/impegni/IMP-0006', { site: null })
    expect(res.status).toBe(404)
    expect(buttons(html)).toEqual([
      '<a class="btn sec" href="mailto:segreteria@retemicrofarm.it">Scrivi alla segreteria</a>',
      '<a class="btn sec" href="/impegni">Guarda gli impegni</a>',
    ])
  })
})

describe('GET /impegni/<id>/candidati', () => {
  it('rilegge in cinque righe cosa accetti, con la spunta obbligatoria e il link all’informativa', async () => {
    const { res, html } = await asMember('/impegni/IMP-0006/candidati')
    expect(res.status).toBe(200)
    const text = visibleText(html)
    expect(text).toContain('Cosa si fa Segnare sulla mappa i semenzai dei soci.')
    expect(text).toContain('Per quale cantiere o GdL GdL Orti e Suoli')
    expect(text).toContain('Quanto tempo e fino a quando 5 giornate')
    expect(text).toContain('Cosa consegni e chi controlla La mappa, con almeno venti semenzai. Controlla: Direttivo.')
    // TSb, 30/11, dalla revisione dei ritocchi: dentro la frase il valore che manca resta minuscolo.
    expect(visibleText((await asMember('/impegni/IMP-0011/candidati')).html)).toContain(
      'Cosa consegni e chi controlla Consegne non ancora scritte. Controlla: non ancora scritto.',
    )
    expect(text).toContain(
      'Come vieni pagato o rimborsato C’è un compenso: la cifra non è pubblicata sulla Bussola. Ho letto',
    )
    expect(html.match(/<dt>/g)).toHaveLength(5)
    expect(html).toContain('<dl class="dati impilato">')
    // La spunta prende il fuoco solo quando la pagina torna con l'errore.
    expect(html).not.toContain('autofocus')
    expect(html).toContain('<form method="post" action="/impegni/IMP-0006/candidati"')
    expect(html).toMatch(/<input [^>]*type="checkbox" name="letto" value="si" required=""/)
    expect(text).toContain('Ho letto la scheda')
    expect(html).toMatch(
      /<div class="tasto-e-link"><button type="submit" class="btn">Conferma la candidatura<\/button><a href="\/privacy">Come usiamo i tuoi dati<\/a><\/div>/,
    )
  })

  it('su un impegno preso non c’è il modulo', async () => {
    const { html } = await asMember('/impegni/IMP-0007/candidati')
    expect(html).not.toContain('<form method="post"')
    expect(visibleText(html)).toContain('Questo impegno è già preso.')
    // TSb: la pagina ha un'azione sola, tornare alla scheda, e il tasto è pieno.
    expect(buttons(html)).toEqual(['<a class="btn mini" href="/impegni/IMP-0007">Torna alla scheda</a>'])
  })

  it('senza numero socio non c’è il modulo', async () => {
    const { res, html } = await asPerson('/impegni/IMP-0006/candidati', EMAILS.office, {
      reserved: await reservedWithOffice(),
    })
    expect(res.status).toBe(403)
    expect(html).not.toContain('<form method="post"')
  })
})

describe('POST /impegni/<id>/candidati', () => {
  const apply = (path = '/impegni/IMP-0006/candidati', form: Record<string, string> = { letto: 'si' }, data = {}) =>
    asMember(path, { form, vars: DOOR_VARS, ...data })

  it('senza la spunta la pagina lo dice, e la porta non si chiama', async () => {
    const bodies = fakeDoor()
    const { res, html } = await apply(undefined, {})
    expect(res.status).toBe(400)
    expect(visibleText(html)).toContain('Spunta «Ho letto la scheda» per candidarti.')
    expect(html).toMatch(/aria-invalid="true"/)
    expect(html).toMatch(/<input id="candidatura-letto" [^>]*autofocus=""/)
    expect(bodies).toEqual([])
  })

  it('con la spunta manda alla porta il numero di chi è entrato e l’impegno, e dice «Candidatura mandata.»', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    // Un numero socio nel modulo non conta: vale quello della sessione.
    const { res, html } = await apply(undefined, { letto: 'si', memberNumber: '999' })
    expect(res.status).toBe(200)
    expect(bodies).toHaveLength(1)
    const request = parseSignedRequest(bodies[0]!)
    expect(request?.action).toBe('apply')
    expect(parseApplyPayload(request?.payload ?? '')).toEqual({ memberNumber: '101', commitmentId: 'IMP-0006' })
    expect(visibleText(html)).toContain(
      'Candidatura mandata. La riceve la segreteria e, se è indicato, chi ha proposto l’impegno. Chi lo prende lo decide il Coordinamento.',
    )
    // TSb: dopo l'azione, «Torna agli impegni» è l'unico tasto, ed è pieno.
    expect(buttons(html)).toEqual(['<a class="btn" href="/impegni">Torna agli impegni</a>'])
  })

  it('su pages.dev il numero è quello della persona della Riservata', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    await asPerson('/impegni/IMP-0006/candidati', EMAILS.rep, { form: { letto: 'si' }, vars: DOOR_VARS })
    expect(parseApplyPayload(parseSignedRequest(bodies[0]!)?.payload ?? '')?.memberNumber).toBe('34')
  })

  it('la seconda volta dice il giorno della prima, con parole uguali per tutti', async () => {
    fakeDoor({ outcome: 'already', on: today })
    const { html } = await apply()
    expect(html).toContain('<h1>Candidatura già mandata</h1>')
    expect(visibleText(html)).toContain(
      `Hai già mandato la candidatura il ${formatDay(today, today)}. Non serve rifarla: chi prende l’impegno lo decide il Coordinamento.`,
    )
    expect(buttons(html)).toEqual(['<a class="btn" href="/impegni">Torna agli impegni</a>'])
  })

  it('se la porta rifiuta: «Non puoi farlo per questo impegno.», e la strada verso gli altri impegni', async () => {
    fakeDoor({ outcome: 'refused' })
    const { res, html } = await apply('/impegni/IMP-0007/candidati')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain(
      'Non puoi farlo per questo impegno. Forse è appena stato preso: guarda gli altri impegni aperti.',
    )
    // TSb: «Guarda gli impegni» è la strada che la pagina propone, ed è il suo tasto pieno; la scheda resta di carta.
    expect(html).toContain('<a class="btn" href="/impegni">Guarda gli impegni</a>')
    expect(html).toContain('<a class="btn sec mini" href="/impegni/IMP-0007">Torna alla scheda</a>')
    expect(buttons(html)).toHaveLength(2)
  })

  it('un impegno che non è nell’istantanea: «Non puoi farlo per questo impegno.», senza chiamare la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await apply('/impegni/IMP-0099/candidati')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    // TSb: un'azione sola, e il tasto è pieno.
    expect(buttons(html)).toEqual(['<a class="btn" href="/impegni">Guarda gli impegni</a>'])
    expect(html).not.toContain('Torna alla scheda')
    expect(bodies).toEqual([])
  })

  it.each([
    ['la scorta di mail è finita', () => fakeDoor({ outcome: 'full' })],
    ['la porta non risponde un esito', () => fakeDoor(Response.json({ ok: false }))],
    ['la porta cade', () => vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('giù')))],
  ])('se %s dice di riprovare o scrivere alla segreteria', async (_, setUp) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setUp()
    const { res, html } = await apply()
    expect(res.status).toBe(503)
    expect(visibleText(html)).toContain(
      'Non siamo riusciti a mandare la candidatura. Riprova più tardi; se non va, scrivi alla segreteria.',
    )
    expect(visibleText(html)).toContain('Scrivi alla segreteria')
    // Due strade, la segreteria e la scheda: tutte e due di carta.
    expect(buttons(html)).toEqual([
      expect.stringMatching(/^<a class="btn sec" href="[^"]+">Scrivi alla segreteria<\/a>$/),
      '<a class="btn sec mini" href="/impegni/IMP-0006">Torna alla scheda</a>',
    ])
  })

  // TSb: senza la mail resta una strada sola, scrivere alla segreteria, e il tasto è pieno.
  it('senza una mail del socio dice di scrivere alla segreteria, col tasto pieno', async () => {
    fakeDoor({ outcome: 'noEmail' })
    const { res, html } = await apply()
    expect(visibleText(html)).toContain(
      'Non abbiamo una tua mail, e non sapremmo dove risponderti. Scrivi alla segreteria.',
    )
    expect(res.status).toBe(200)
    expect(buttons(html)).toEqual([expect.stringMatching(/^<a class="btn" href="[^"]+">Scrivi alla segreteria<\/a>$/)])
  })

  it('senza la porta configurata non parte niente, e lo dice allo stesso modo', async () => {
    const bodies = fakeDoor()
    const { res, html } = await apply(undefined, undefined, { vars: {} })
    expect(res.status).toBe(503)
    expect(visibleText(html)).toContain('Non siamo riusciti a mandare la candidatura.')
    expect(bodies).toEqual([])
  })

  it('senza numero socio non parte niente', async () => {
    const bodies = fakeDoor()
    const { res } = await asPerson('/impegni/IMP-0006/candidati', EMAILS.office, {
      reserved: await reservedWithOffice(),
      form: { letto: 'si' },
      vars: DOOR_VARS,
    })
    expect(res.status).toBe(403)
    expect(bodies).toEqual([])
  })

  it.each(['/impegni/nonimpegno/candidati', '/impegni/IMP-/candidati'])(
    '%s dà 404 e non chiama la porta',
    async (path) => {
      const bodies = fakeDoor()
      const { res } = await apply(path)
      expect(res.status).toBe(404)
      expect(bodies).toEqual([])
    },
  )

  it('su pages.dev una POST da un altro sito si ferma prima della porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await asPerson('/impegni/IMP-0006/candidati', EMAILS.rep, {
      form: { letto: 'si' },
      vars: DOOR_VARS,
      headers: { Origin: 'https://example.org' },
    })
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('La richiesta non è arrivata da una pagina della Bussola')
    expect(bodies).toEqual([])
  })
})

describe('la scheda: «A che punto sono» (T10, seconda parte)', () => {
  const numeric = (date: string) => date.split('-').reverse().join('/')
  /** La bacheca con IMP-0007 (del 101) con due note, o con i campi dati. */
  const withNotes = (fields: Partial<(typeof site.commitments)[number]> = {}) => ({
    ...site,
    commitments: site.commitments.map((one) =>
      one.id === 'IMP-0007'
        ? {
            ...one,
            progress: [
              { on: daysAgo(2), text: 'Portati i semi al mercato di sabato.' },
              { on: daysAgo(9), text: 'Preparati i barattoli.' },
            ],
            ...fields,
          }
        : one,
    ),
  })
  /** Il blocco «A che punto sono», come testo. */
  const block = (html: string) =>
    visibleText(html.match(/<section aria-labelledby="a-che-punto">[\s\S]*?<\/section>/)?.[0] ?? '').trim()

  it('ogni riga ha il giorno in cifre e il testo, la più nuova in cima', async () => {
    const { html } = await asPerson('/impegni/IMP-0007', EMAILS.rep, { site: withNotes() })
    expect(html).toContain('<h2 id="a-che-punto">A che punto sono</h2>')
    expect(block(html)).toBe(
      `A che punto sono ${numeric(daysAgo(2))} Portati i semi al mercato di sabato. ${numeric(daysAgo(9))} Preparati i barattoli.`,
    )
    expect(html).toContain('<dl class="dati impilato note">')
  })

  it('la vedono tutti i soci, non solo l’incaricato', async () => {
    const { html } = await asMember('/impegni/IMP-0007', { site: withNotes() })
    expect(block(html)).toContain('Portati i semi al mercato di sabato.')
  })

  it('un consegnato dice il giorno della consegna, anche senza note', async () => {
    const { html } = await asPerson('/impegni/IMP-0007', EMAILS.rep, {
      site: withNotes({ status: 'delivered', progress: [], deliveredOn: daysAgo(1) }),
    })
    expect(block(html)).toBe(`A che punto sono Consegnato il ${formatDay(daysAgo(1), today)}`)
  })

  it('senza note e senza consegna il blocco non c’è', async () => {
    const { html } = await asMember('/impegni/IMP-0007')
    expect(html).not.toContain('A che punto sono')
  })

  it('il testo di una nota esce com’è, senza HTML', async () => {
    const { html } = await asMember('/impegni/IMP-0007', {
      site: withNotes({ progress: [{ on: daysAgo(1), text: '<b>grassetto</b> & co' }] }),
    })
    expect(html).toContain('&lt;b&gt;grassetto&lt;/b&gt; &amp; co')
  })
})

describe('Home: «Cerchiamo persone»', () => {
  it('dice quanti impegni sono aperti, e porta alla bacheca', async () => {
    const { html } = await asMember('/')
    expect(html).toContain('<h2 id="cerchiamo-persone">Cerchiamo persone: 2 impegni</h2>')
    expect(html).toContain('<a class="btn sec" href="/impegni">Vedi gli impegni</a>')
  })

  // TSb: le righe sotto il titolo, senza scatola; il tasto sta dopo le righe, non fra loro.
  it('le righe stanno sotto il titolo, senza scatola', async () => {
    const { html } = await asMember('/')
    expect(html).toMatch(/<h2 id="cerchiamo-persone">[^<]+<\/h2><div class="righe"><article class="riga">/)
    // Dopo l'ultima riga si chiude l'elenco, e poi viene il tasto.
    expect(html).toContain('</article></div><a class="btn sec" href="/impegni">Vedi gli impegni</a>')
  })

  it('ogni titolo porta alla sua scheda', async () => {
    const { html } = await asMember('/')
    expect(html).toContain('<h3><a class="voce" href="/impegni/IMP-0006">Mappa dei semenzai</a></h3>')
    expect(html).toContain('<h3><a class="voce" href="/impegni/IMP-0011">Grafica del Raduno</a></h3>')
  })

  it('con un aperto solo dice «1 impegno»', async () => {
    const commitments = siteWithCommitments().commitments.filter((commitment) => commitment.id !== 'IMP-0011')
    const { html } = await asMember('/', { site: { ...siteFixture(), commitments } })
    expect(html).toContain('Cerchiamo persone: 1 impegno</h2>')
  })

  it('sparisce se non ce ne sono', async () => {
    const commitments = siteWithCommitments().commitments.filter((commitment) => commitment.status !== 'open')
    const { html } = await asMember('/', { site: { ...siteFixture(), commitments } })
    expect(html).not.toContain('Cerchiamo persone')
  })
})

describe('la ricerca', () => {
  it('trova un impegno con una parola del titolo, e porta alla sua scheda', async () => {
    const { html } = await asMember('/cerca?q=semenzai')
    expect(html).toContain('<h2 id="trovati-impegni">Impegni</h2>')
    expect(html).toContain('href="/impegni/IMP-0006">Mappa dei semenzai')
  })

  it('l’etichetta dice anche gli impegni', async () => {
    const { html } = await asMember('/cerca')
    expect(html).toContain('Cerca fra gruppi, cantieri, impegni e link')
  })
})
