// «I tuoi impegni» in Io (T10, seconda parte): «A che punto sono» e «Ho consegnato» per l'incaricato, e le due POST
// verso la porta. Il numero socio viene solo da chi è entrato, mai dal modulo; il testo si pulisce prima di firmare,
// e uno che la porta rifiuterebbe (una mail, un telefono, troppo corto) torna con la riga d'errore, senza la porta.
// La porta è un `fetch` finto.
import {
  parseDeliverPayload,
  parseProgressPayload,
  parseSignedRequest,
  type DoorAnswer,
  type SiteSnapshot,
} from '@bussola/condiviso'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  daysAgo,
  DOOR_VARS,
  EMAILS,
  enterWith,
  LINK_KEYS,
  requestMembersPage,
  requestPage,
  reservedWithOffice,
  siteCommitment,
  siteWithCommitments,
  visibleText,
  type PageData,
} from './testing.ts'
import { formatDay } from './ui.tsx'

const today = daysAgo(0)

/**
 * Gli impegni della bacheca, più uno consegnato dal 101: il 101 ha IMP-0007 preso e IMP-0009 consegnato; IMP-0008
 * è del 56.
 */
const site = (): SiteSnapshot => {
  const base = siteWithCommitments()
  return {
    ...base,
    commitments: [
      ...base.commitments,
      siteCommitment({
        id: 'IMP-0009',
        title: 'Calendario delle semine',
        status: 'delivered',
        assigneeNumber: '101',
        assigneeRole: 'una persona di Orti e Suoli',
        deliveredOn: daysAgo(2),
      }),
    ],
  }
}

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

const main = (html: string) => html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? ''
/** I tasti della pagina, fuori dalla barra: ogni link o bottone `btn`, pieno o di carta. */
const buttons = (html: string) =>
  [...main(html).matchAll(/<(a|button)\b[^>]*\bclass="btn[^"]*"[^>]*>[\s\S]*?<\/\1>/g)].map(([tag]) => tag)
/** La card di un impegno in «I tuoi impegni». */
const card = (html: string, id: string) =>
  html.match(new RegExp(`<article class="card" id="impegno-${id}"[^>]*>[\\s\\S]*?</article>`))?.[0] ?? ''

/** Una pagina dei soci, come il socio entrato dal suo link (di partenza il 101). */
const asMember = async (path: string, data: PageData = {}, key: string = LINK_KEYS.member) =>
  requestMembersPage(path, await enterWith(key), { site: site(), ...data })

/** Una pagina su pages.dev, come la persona con quella mail (il rappresentante ha il numero 34). */
const asPerson = (path: string, email: string = EMAILS.rep, data: PageData = {}) =>
  requestPage(path, email, { site: site(), ...data })

describe('Io: «I tuoi impegni»', () => {
  it('c’è per chi ha preso degli impegni, coi suoi e basta', async () => {
    const { res, html } = await asMember('/io')
    expect(res.status).toBe(200)
    expect(html).toContain('<h2 id="i-tuoi-impegni">I tuoi impegni</h2>')
    expect(card(html, 'IMP-0007')).not.toBe('')
    expect(card(html, 'IMP-0009')).not.toBe('')
    // Quello del 56, e gli aperti, no.
    expect(html).not.toContain('Verbali del Coordinamento')
    expect(html).not.toContain('impegno-IMP-0006')
  })

  it('il titolo porta alla scheda, e lo stato si dice a parole', async () => {
    const taken = card((await asMember('/io')).html, 'IMP-0007')
    expect(taken).toContain('<a class="voce" href="/impegni/IMP-0007">Banco dei semi agli scambi</a>')
    expect(visibleText(taken)).toContain('Preso')
  })

  it('per un preso, «A che punto sono»: una casella con l’etichetta, al più 500 caratteri, la riga d’aiuto e «Aggiungi»', async () => {
    const taken = card((await asMember('/io')).html, 'IMP-0007')
    expect(taken).toContain('<form method="post" action="/io/impegni/IMP-0007/a-che-punto" class="a-che-punto">')
    expect(taken).toContain('<label for="a-che-punto-IMP-0007">A che punto sono</label>')
    expect(taken).toMatch(/<textarea id="a-che-punto-IMP-0007" name="testo" [^>]*maxlength="500"/)
    expect(taken).toMatch(/<textarea [^>]*aria-describedby="a-che-punto-IMP-0007-aiuto"/)
    expect(visibleText(taken)).toContain(
      'Si vede nella scheda dell’impegno, per tutti i soci. Niente indirizzi mail né numeri di telefono.',
    )
    // Col titolo nel nome del tasto: con più impegni, chi usa un lettore di schermo sa a quale si riferisce.
    expect(taken).toContain(
      '<button type="submit" class="btn sec" aria-label="Aggiungi: Banco dei semi agli scambi">Aggiungi</button>',
    )
    expect(taken).toMatch(/<article [^>]*aria-labelledby="impegno-IMP-0007-titolo"/)
    expect(taken).toContain('<h3 id="impegno-IMP-0007-titolo">')
  })

  it('accanto ad «Aggiungi» c’è il link all’informativa', async () => {
    const taken = card((await asMember('/io')).html, 'IMP-0007')
    expect(taken).toMatch(
      /<div class="tasto-e-link"><button type="submit" class="btn sec" aria-label="[^"]*">Aggiungi<\/button><a href="\/privacy">Come usiamo i tuoi dati<\/a><\/div>/,
    )
  })

  it('per un preso, «Ho consegnato», con la spunta obbligatoria', async () => {
    const taken = card((await asMember('/io')).html, 'IMP-0007')
    expect(taken).toContain('<form method="post" action="/io/impegni/IMP-0007/consegnato">')
    expect(taken).toMatch(/<input id="consegnato-IMP-0007" type="checkbox" name="consegnato" value="si" required=""/)
    expect(taken).toContain('<label for="consegnato-IMP-0007">Ho finito e consegnato ciò che la scheda chiede</label>')
    expect(taken).toContain(
      '<button type="submit" class="btn" aria-label="Ho consegnato: Banco dei semi agli scambi">Ho consegnato</button>',
    )
  })

  // TSb, scelta del titolare del 30/11, «Pieno solo se è uno»: lo stesso tasto su più schede è di carta su ognuna.
  describe('«Ho consegnato» è pieno solo se è uno', () => {
    /** I tasti pieni della pagina: `btn` senza `sec` né `discreto`. */
    const full = (html: string) => buttons(html).filter((tag) => !/class="btn (?:[^"]* )?(?:sec|discreto)\b/.test(tag))
    const deliverButtons = (html: string) => buttons(html).filter((tag) => tag.includes('>Ho consegnato</button>'))

    it('con due impegni da consegnare, due «Ho consegnato» di carta e nessun tasto pieno', async () => {
      const snapshot = site()
      const second = siteCommitment({
        id: 'IMP-0010',
        title: 'Semenzaio di quartiere',
        status: 'ongoing',
        assigneeNumber: '101',
        assigneeRole: 'una persona di Orti e Suoli',
      })
      const { html } = await asMember('/io', { site: { ...snapshot, commitments: [...snapshot.commitments, second] } })
      expect(deliverButtons(html)).toEqual([
        '<button type="submit" class="btn sec" aria-label="Ho consegnato: Banco dei semi agli scambi">Ho consegnato</button>',
        '<button type="submit" class="btn sec" aria-label="Ho consegnato: Semenzaio di quartiere">Ho consegnato</button>',
      ])
      expect(full(html)).toEqual([])
    })

    it('con un impegno solo da consegnare, «Ho consegnato» è pieno', async () => {
      const snapshot = site()
      const commitments = snapshot.commitments.filter((one) => one.id !== 'IMP-0009')
      const { html } = await asMember('/io', { site: { ...snapshot, commitments } })
      expect(card(html, 'IMP-0009')).toBe('')
      expect(full(html)).toEqual([
        '<button type="submit" class="btn" aria-label="Ho consegnato: Banco dei semi agli scambi">Ho consegnato</button>',
      ])
    })

    it('con uno consegnato e uno no, quello che resta è pieno', async () => {
      const { html } = await asMember('/io')
      expect(card(html, 'IMP-0009')).not.toBe('')
      expect(deliverButtons(html)).toHaveLength(1)
      expect(full(html)).toEqual([
        '<button type="submit" class="btn" aria-label="Ho consegnato: Banco dei semi agli scambi">Ho consegnato</button>',
      ])
    })
  })

  it('per un consegnato, il giorno e chi lo guarda adesso, senza moduli', async () => {
    const delivered = card((await asMember('/io')).html, 'IMP-0009')
    expect(visibleText(delivered)).toContain(
      `Consegnato il ${formatDay(daysAgo(2), today)}: ora lo controlla chi verifica.`,
    )
    expect(delivered).not.toContain('<form')
  })

  it('un consegnato senza il giorno lo dice lo stesso', async () => {
    const snapshot = site()
    const commitments = snapshot.commitments.map((one) => (one.id === 'IMP-0009' ? { ...one, deliveredOn: null } : one))
    const delivered = card((await asMember('/io', { site: { ...snapshot, commitments } })).html, 'IMP-0009')
    expect(visibleText(delivered)).toContain('Consegnato: ora lo controlla chi verifica.')
  })

  it('chi non ha preso impegni non ha la sezione, né i moduli', async () => {
    const { html } = await asMember('/io', {}, LINK_KEYS.renewing)
    expect(html).not.toContain('I tuoi impegni')
    expect(html).not.toContain('a-che-punto')
    expect(html).not.toContain('Ho consegnato')
  })

  it('senza l’istantanea del sito Io si apre lo stesso, senza la sezione', async () => {
    const { res, html } = await asMember('/io', { site: null })
    expect(res.status).toBe(200)
    expect(html).not.toContain('I tuoi impegni')
  })

  it('su pages.dev vale il numero della persona della Riservata', async () => {
    const snapshot = site()
    const commitments = snapshot.commitments.map((one) =>
      one.id === 'IMP-0008' ? { ...one, assigneeNumber: '34' } : one,
    )
    const { html } = await asPerson('/io', EMAILS.rep, { site: { ...snapshot, commitments } })
    expect(card(html, 'IMP-0008')).toContain('action="/io/impegni/IMP-0008/a-che-punto"')
    expect(visibleText(card(html, 'IMP-0008'))).toContain('In corso')
    expect(html).not.toContain('impegno-IMP-0007')
  })

  it('su pages.dev chi non ha un numero socio non ha la sezione', async () => {
    const { html } = await asPerson('/io', EMAILS.office, { reserved: await reservedWithOffice() })
    expect(html).not.toContain('I tuoi impegni')
  })

  it('nella scheda dei soci l’incaricato non trova i moduli, ma la strada verso Io; gli altri nemmeno quella', async () => {
    const mine = main((await asMember('/impegni/IMP-0007')).html)
    expect(mine).not.toContain('<form')
    expect(mine).toContain('<a class="btn sec" href="/io#impegno-IMP-0007">Scrivi a che punto sei, in Io</a>')
    const other = main((await asMember('/impegni/IMP-0008')).html)
    expect(other).not.toContain('<form')
    expect(other).not.toContain('/io#impegno')
  })
})

describe('POST /io/impegni/<id>/a-che-punto', () => {
  const progress = (id = 'IMP-0007', form: Record<string, string> = { testo: 'Seminato il basilico' }, data = {}) =>
    asMember(`/io/impegni/${id}/a-che-punto`, { form, vars: DOOR_VARS, ...data })

  it('manda alla porta il numero di chi è entrato, l’impegno e il testo pulito, e dice quando si vede', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    // Un numero socio nel modulo non conta: vale quello della sessione.
    const { res, html } = await progress(undefined, { testo: '  Seminato\r\n il   basilico  ', memberNumber: '999' })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(bodies).toHaveLength(1)
    const request = parseSignedRequest(bodies[0]!)
    expect(request?.action).toBe('progress')
    expect(parseProgressPayload(request?.payload ?? '')).toEqual({
      memberNumber: '101',
      commitmentId: 'IMP-0007',
      text: 'Seminato il basilico',
    })
    expect(html).toContain('<h1>Riga aggiunta</h1>')
    expect(visibleText(html)).toContain('La riga entra nella scheda entro 10 minuti.')
    // TSb: dopo l'azione «Torna a Io» è l'unico tasto, ed è pieno.
    expect(buttons(html)).toEqual(['<a class="btn" href="/io">Torna a Io</a>'])
  })

  it.each([
    ['una mail', 'Scrivetemi a mario@example.org', 'Togli gli indirizzi mail: la riga si vede a tutti i soci.'],
    ['una chiocciola', 'Siamo @ metà', 'Togli gli indirizzi mail: la riga si vede a tutti i soci.'],
    ['un telefono', 'Chiamatemi al 333 123 4567', 'Togli i numeri di telefono: la riga si vede a tutti i soci.'],
    ['un testo troppo corto', ' ok ', 'Scrivi da 3 a 500 caratteri.'],
    ['un testo troppo lungo', 'a'.repeat(501), 'Scrivi da 3 a 500 caratteri.'],
  ])('con %s torna 400 con la riga giusta, il testo scritto e senza la porta', async (_, text, message) => {
    const bodies = fakeDoor()
    const { res, html } = await progress(undefined, { testo: text })
    expect(res.status).toBe(400)
    expect(visibleText(html)).toContain(message)
    expect(html).toMatch(/<textarea id="a-che-punto-IMP-0007" [^>]*aria-invalid="true"/)
    expect(html).toMatch(/aria-describedby="a-che-punto-IMP-0007-aiuto a-che-punto-IMP-0007-errore"/)
    expect(html).toMatch(/<textarea [^>]*autofocus=""/)
    expect(html).toContain(`>${text}</textarea>`)
    expect(html).toContain('<a class="btn sec mini" href="/io">Torna a Io</a>')
    expect(bodies).toEqual([])
  })

  it('una data e un’ora non sono un telefono', async () => {
    const bodies = fakeDoor()
    const { res } = await progress(undefined, { testo: 'Incontro il 12/11/2026 alle 18:30, poi semina' })
    expect(res.status).toBe(200)
    expect(bodies).toHaveLength(1)
  })

  it('senza il campo è come un testo vuoto', async () => {
    const bodies = fakeDoor()
    const { res, html } = await progress(undefined, {})
    expect(res.status).toBe(400)
    expect(visibleText(html)).toContain('Scrivi da 3 a 500 caratteri.')
    expect(bodies).toEqual([])
  })

  it('un impegno che il sito non ha: 403, «Non puoi farlo per questo impegno.», senza la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await progress('IMP-0099')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    expect(html).toContain('href="/io">Torna a Io</a>')
    expect(bodies).toEqual([])
  })

  it.each(['nonimpegno', 'IMP-'])('l’id %s dà 404 e non chiama la porta', async (id) => {
    const bodies = fakeDoor()
    const { res } = await progress(id)
    expect(res.status).toBe(404)
    expect(bodies).toEqual([])
  })

  it('se la porta rifiuta (non è l’incaricato): 403 e la frase', async () => {
    const bodies = fakeDoor({ outcome: 'refused' })
    const { res, html } = await progress('IMP-0008')
    expect(bodies).toHaveLength(1)
    expect(res.status).toBe(403)
    expect(html).toContain('<h1>Non puoi farlo</h1>')
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    expect(html).toContain('href="/io">Torna a Io</a>')
  })

  it('la seconda volta, con lo stesso testo, dice il giorno della prima', async () => {
    fakeDoor({ outcome: 'already', on: today })
    const { res, html } = await progress()
    expect(res.status).toBe(200)
    expect(html).toContain('<h1>Riga già aggiunta</h1>')
    expect(visibleText(html)).toContain(`Hai già aggiunto questa riga il ${formatDay(today, today)}.`)
    expect(buttons(html)).toEqual(['<a class="btn" href="/io">Torna a Io</a>'])
  })

  it.each([
    ['la scorta di mail è finita', () => fakeDoor({ outcome: 'full' })],
    ['la porta non risponde un esito', () => fakeDoor(Response.json({ ok: false }))],
    ['la porta cade', () => vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('giù')))],
  ])('se %s: 503, riprova o scrivi alla segreteria', async (_, setUp) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setUp()
    const { res, html } = await progress()
    expect(res.status).toBe(503)
    expect(visibleText(html)).toContain(
      'Non siamo riusciti ad aggiungere la riga. Riprova più tardi; se non va, scrivi alla segreteria.',
    )
    expect(visibleText(html)).toContain('Scrivi alla segreteria')
    expect(html).toContain('href="/io">Torna a Io</a>')
  })

  it('senza la porta configurata: 503, e non parte niente', async () => {
    const bodies = fakeDoor()
    const { res } = await progress(undefined, undefined, { vars: {} })
    expect(res.status).toBe(503)
    expect(bodies).toEqual([])
  })

  it('su pages.dev il numero è quello della persona della Riservata', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    await asPerson('/io/impegni/IMP-0007/a-che-punto', EMAILS.rep, {
      form: { testo: 'Seminato il basilico' },
      vars: DOOR_VARS,
    })
    expect(parseProgressPayload(parseSignedRequest(bodies[0]!)?.payload ?? '')?.memberNumber).toBe('34')
  })

  it('su pages.dev senza numero socio: 403, senza la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await asPerson('/io/impegni/IMP-0007/a-che-punto', EMAILS.office, {
      reserved: await reservedWithOffice(),
      form: { testo: 'Seminato il basilico' },
      vars: DOOR_VARS,
    })
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    expect(bodies).toEqual([])
  })

  it('su pages.dev una POST da un altro sito si ferma prima della porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await asPerson('/io/impegni/IMP-0007/a-che-punto', EMAILS.rep, {
      form: { testo: 'Seminato il basilico' },
      vars: DOOR_VARS,
      headers: { Origin: 'https://example.org' },
    })
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('La richiesta non è arrivata da una pagina della Bussola')
    expect(bodies).toEqual([])
  })
})

describe('POST /io/impegni/<id>/consegnato', () => {
  const deliver = (id = 'IMP-0007', form: Record<string, string> = { consegnato: 'si' }, data = {}) =>
    asMember(`/io/impegni/${id}/consegnato`, { form, vars: DOOR_VARS, ...data })

  it('senza la spunta torna 400 con la riga d’errore, e la porta non si chiama', async () => {
    const bodies = fakeDoor()
    const { res, html } = await deliver(undefined, {})
    expect(res.status).toBe(400)
    expect(visibleText(html)).toContain(
      'Spunta «Ho finito e consegnato ciò che la scheda chiede» per segnare la consegna.',
    )
    expect(html).toMatch(/<input id="consegnato-IMP-0007" [^>]*autofocus="" aria-invalid="true"/)
    expect(html).toContain('<a class="btn sec mini" href="/io">Torna a Io</a>')
    expect(bodies).toEqual([])
  })

  it('con la spunta manda alla porta il numero di chi è entrato e l’impegno, e dice chi riceve la mail', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    const { res, html } = await deliver(undefined, { consegnato: 'si', memberNumber: '999' })
    expect(res.status).toBe(200)
    const request = parseSignedRequest(bodies[0]!)
    expect(request?.action).toBe('deliver')
    expect(parseDeliverPayload(request?.payload ?? '')).toEqual({ memberNumber: '101', commitmentId: 'IMP-0007' })
    expect(html).toContain('<h1>Consegna segnata</h1>')
    expect(visibleText(html)).toContain('Consegna segnata: chi verifica riceve una mail, la segreteria in copia.')
    // TSb: dopo l'azione «Torna a Io» è l'unico tasto, ed è pieno.
    expect(buttons(html)).toEqual(['<a class="btn" href="/io">Torna a Io</a>'])
  })

  it('la seconda volta dice il giorno della prima', async () => {
    fakeDoor({ outcome: 'already', on: today })
    const { html } = await deliver()
    expect(html).toContain('<h1>Consegna già segnata</h1>')
    expect(visibleText(html)).toContain(
      `Hai già segnato la consegna il ${formatDay(today, today)}. Ora la controlla chi verifica.`,
    )
    expect(buttons(html)).toEqual(['<a class="btn" href="/io">Torna a Io</a>'])
  })

  it('se la porta rifiuta: 403 e la frase', async () => {
    fakeDoor({ outcome: 'refused' })
    const { res, html } = await deliver('IMP-0008')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    // Due strade, la segreteria e Io: tutte e due di carta.
    expect(buttons(html)).toEqual([
      expect.stringContaining('Scrivi alla segreteria'),
      '<a class="btn sec" href="/io">Torna a Io</a>',
    ])
  })

  it('un impegno che il sito non ha: 403, senza la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await deliver('IMP-0099')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    expect(bodies).toEqual([])
  })

  it('se la mail a chi verifica non parte: 503, e non è segnata', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeDoor(Response.json({ ok: false }))
    const { res, html } = await deliver()
    expect(res.status).toBe(503)
    expect(html).toContain('<h1>Consegna non segnata</h1>')
    expect(visibleText(html)).toContain(
      'Non siamo riusciti a segnare la consegna. Riprova più tardi; se non va, scrivi alla segreteria.',
    )
  })
})
