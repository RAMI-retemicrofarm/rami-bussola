// La pagina `/entra`, per ciò che dice ai browser e alle anteprime delle chat: i ritocchi dopo la rilettura di T9
// (20/11/2026). Il giro dell'entrata sta in entra.test.tsx; ciò che fa lo script, nelle prove nel browser.
import { describe, expect, it } from 'vitest'
import { enterWith, LINK_KEYS, OFFICE_URL, requestMembersPage, visibleText } from './testing.ts'

/** Il pezzo della pagina con quell'id, dall'apertura alla chiusura del suo `div`. */
const block = (html: string, id: string) => html.match(new RegExp(`<div id="${id}"[^>]*>[\\s\\S]*?</div>`))?.[0] ?? ''
const meta = (html: string, name: string) =>
  html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1] ?? null

describe('un browser senza Sec-Fetch-Site, come Safari prima del 16.4', () => {
  it('entra, se la POST porta l’origine vera della pagina', async () => {
    const { res } = await requestMembersPage('/entra', undefined, {
      form: { t: LINK_KEYS.member },
      headers: { Origin: 'https://bussola-soci.pages.dev' },
    })
    expect(res.status).toBe(303)
    expect(res.headers.get('Set-Cookie')).toContain('__Host-bussola=')
  })

  it('/entra e Io rispondono con Referrer-Policy: same-origin, così il browser l’origine vera la scrive', async () => {
    const enter = await requestMembersPage('/entra')
    expect(enter.res.headers.get('Referrer-Policy')).toBe('same-origin')
    const me = await requestMembersPage('/io', await enterWith())
    expect(me.res.status).toBe(200)
    expect(me.res.headers.get('Referrer-Policy')).toBe('same-origin')
  })
})

describe('l’anteprima di /entra nelle chat', () => {
  it('ha un titolo e una descrizione sobri, senza niente di personale', async () => {
    const { html } = await requestMembersPage('/entra')
    expect(meta(html, 'description')).toBe('Il link personale per la Bussola di RAMI. Non serve nessuna password.')
    expect(meta(html, 'og:title')).toBe('Entra nella Bussola')
    expect(meta(html, 'og:description')).toBe(meta(html, 'description'))
  })

  it('la descrizione c’è solo su /entra: le altre pagine non finiscono nelle anteprime', async () => {
    const { res, html } = await requestMembersPage('/', await enterWith())
    expect(res.status).toBe(200)
    expect(meta(html, 'description')).toBeNull()
    expect(meta(html, 'og:title')).toBeNull()
  })
})

describe('un link arrivato a metà', () => {
  const FIRST = 'Toccalo di nuovo dalla mail o da WhatsApp.'

  it('ha il suo pezzo, nascosto di partenza: dice di ritoccare il link, o di chiederne uno nuovo qui sotto', async () => {
    const { html } = await requestMembersPage('/entra')
    const broken = block(html, 'entra-chiave-rotta')
    expect(broken).toMatch(/^<div id="entra-chiave-rotta" hidden/)
    expect(visibleText(broken)).toContain('Il link non è arrivato intero')
    expect(visibleText(broken)).toContain(`${FIRST} Se non va ancora, chiedine uno nuovo qui sotto.`)
    expect(broken).not.toContain('Scrivi alla segreteria')
    expect(broken).not.toContain('<form')
    expect(broken).not.toContain('Vai alla Home')
  })

  it('per chi è già dentro non manda a un modulo che non c’è: «Intanto sei già dentro», col tasto per la Home', async () => {
    const { html } = await requestMembersPage('/entra', await enterWith())
    const broken = block(html, 'entra-chiave-rotta')
    expect(visibleText(broken)).toContain('Il link non è arrivato intero')
    expect(visibleText(broken)).toContain(`${FIRST} Intanto sei già dentro.`)
    expect(broken).toMatch(/<a class="btn" href="\/">\s*Vai alla Home\s*<\/a>/)
    expect(broken).not.toContain('qui sotto')
    // Sotto non c'è il modulo: la frase di prima mandava a niente.
    expect(html).not.toContain('<form id="nuovo-link"')
  })

  it('quando non entra nessuno manda alla segreteria, perché sotto non c’è il modulo', async () => {
    const { html } = await requestMembersPage('/entra', undefined, { vars: { SESSION_SECRET: '' } })
    const broken = block(html, 'entra-chiave-rotta')
    expect(visibleText(broken)).toContain(`${FIRST} Se non va ancora, scrivi alla segreteria.`)
    expect(visibleText(broken)).toContain('Scrivi alla segreteria')
    expect(broken).toContain(`href="${OFFICE_URL}"`)
    expect(visibleText(broken)).not.toContain('qui sotto')
    expect(broken).not.toContain('Vai alla Home')
  })

  // TSb: quando non entra nessuno, il pezzo che si vede ha un'azione sola, e quel tasto è pieno.
  it.each(['entra-chiave-rotta', 'entra-senza-chiave'])(
    'quando non entra nessuno, in %s «Scrivi alla segreteria» è il solo tasto, ed è pieno',
    async (id) => {
      const { html } = await requestMembersPage('/entra', undefined, { vars: { SESSION_SECRET: '' } })
      const piece = block(html, id)
      expect(piece).toContain(`<a class="btn" href="${OFFICE_URL}">Scrivi alla segreteria</a>`)
      expect([...piece.matchAll(/class="(btn(?: [^"]*)?)"/g)].map((m) => m[1])).toEqual(['btn'])
    },
  )
})

describe('/entra con JavaScript spento', () => {
  const NO_JS = 'Questo browser non riesce ad aprire il link. Aprilo con Chrome o Safari.'
  const ASK = 'Se non ci riesci, chiedi qui sotto un link nuovo.'
  const noJs = (html: string) => html.match(/<div class="senza-js">[\s\S]*?<\/div>/)?.[0] ?? ''

  it('dopo «Questo browser non riesce…» manda al modulo, che sta sotto', async () => {
    const { html } = await requestMembersPage('/entra')
    expect(visibleText(noJs(html))).toContain(`${NO_JS} ${ASK}`)
    expect(html).toContain('<form id="nuovo-link"')
  })

  it('senza modulo sotto la riga non c’è: per chi è già dentro e quando non entra nessuno', async () => {
    for (const [cookie, data] of [
      [await enterWith(), {}],
      [undefined, { vars: { SESSION_SECRET: '' } }],
    ] as const) {
      const { html } = await requestMembersPage('/entra', cookie, data)
      expect(html).not.toContain('<form id="nuovo-link"')
      expect(visibleText(noJs(html))).toContain(NO_JS)
      expect(visibleText(noJs(html))).not.toContain(ASK)
    }
  })
})

describe('l’attesa dopo «Entra nella Bussola»', () => {
  it('ha la riga «Ci mette più del solito», nascosta di partenza e annunciata quando compare', async () => {
    const { html } = await requestMembersPage('/entra')
    expect(html).toMatch(
      /<p id="entra-lento"[^>]*role="status"[^>]*hidden[^>]*>Ci mette più del solito\. Aspetta ancora un momento\.<\/p>/,
    )
  })
})

describe('senza connessione', () => {
  it('la pagina ha già la riga che lo dice, nascosta: la mostra lo script se al tocco la rete non c’è', async () => {
    const { html } = await requestMembersPage('/entra')
    expect(html).toMatch(
      /<p id="entra-senza-rete"[^>]*role="alert"[^>]*hidden[^>]*>Non c’è connessione\. Il link resta valido: riprova tra poco\.<\/p>/,
    )
  })
})
