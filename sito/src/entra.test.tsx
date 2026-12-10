import { ENTRY_KEY, LINKS_KEY } from '@bussola/condiviso'
import { afterEach, describe, expect, it, vi } from 'vitest'
import app from './index.tsx'
import { MEMBERS_HOSTS } from './security.ts'
import {
  enterWith,
  entryFixture,
  LINK_KEYS,
  linksFixture,
  MEET,
  MEMBERS_HOST,
  memoryKvNamespace,
  OFFICE_URL,
  requestMembersPage,
  requestPage,
  reservedFixture,
  SESSION_SECRET,
  setCookieOf,
  signedSession,
  siteFixture,
  testEnv,
  visibleText,
} from './testing.ts'

// La porta dei soci (T9, ADR 0003): sugli indirizzi dei soci si entra col link personale, senza Access. Le regole a
// date fisse stanno in session.test.ts; qui il giro intero, come lo fa un browser.
const FORM = 'https://forms.gle/Prova123'
const PAGES = [
  '/',
  '/cantieri',
  '/gruppi',
  '/gruppi/GDL-orti',
  '/impegni',
  '/link',
  '/primo-giorno',
  '/cerca?q=orti',
  '/io',
]

const GONE_TITLE = 'Questo link non funziona più'
const GONE_TEXT =
  'Succede quando un link è vecchio o è stato ritirato. Usa l’ultima mail che hai ricevuto, oppure chiedine uno nuovo qui sotto.'
const NO_JS = 'Questo browser non riesce ad aprire il link. Aprilo con Chrome o Safari.'
const TROUBLE_TITLE = 'Adesso non riusciamo a farti entrare'

const year = () => new Date().getFullYear()
/** Le classi dei tasti della pagina, nell'ordine: `btn` è pieno, `btn sec` di carta. */
const buttons = (html: string) => [...html.matchAll(/class="(btn(?: [^"]*)?)"/g)].map((m) => m[1])
const bar = (html: string) =>
  [...(html.match(/<nav class="barra"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1])

afterEach(() => {
  vi.useRealTimers()
})

describe('gli indirizzi dei soci', () => {
  it('sono due: quello di RAMI e quello di prova', () => {
    expect(MEMBERS_HOSTS).toEqual(['bussola.retemicrofarm.it', 'bussola-soci.pages.dev'])
  })

  it.each(MEMBERS_HOSTS)('su %s /entra risponde senza Access', async (host) => {
    const { res, html } = await requestPage('/entra', undefined, { host })
    expect(res.status).toBe(200)
    expect(html).toContain(NO_JS)
  })

  it('un’anteprima dell’indirizzo di prova non è nell’elenco: resta dietro Access, che senza JWT rifiuta', async () => {
    for (const path of ['/entra', '/', '/io']) {
      const { res, html } = await requestPage(path, undefined, { host: `xyz.${MEMBERS_HOST}` })
      expect(res.status).toBe(403)
      expect(html).toBe('Accesso negato.')
    }
  })

  it('un cookie dei soci non apre niente su pages.dev', async () => {
    const cookie = await enterWith()
    const { res } = await requestPage('/', undefined, { host: 'rami-bussola.pages.dev', cookie })
    expect(res.status).toBe(403)
  })

  it('/riservata rimanda a pages.dev, anche a chi è entrato', async () => {
    for (const cookie of [undefined, await enterWith()]) {
      const { res, html } = await requestMembersPage('/riservata', cookie)
      expect(res.status).toBe(302)
      expect(res.headers.get('Location')).toBe('https://rami-bussola.pages.dev/riservata')
      expect(html).toBe('')
    }
  })

  it('/robots.txt resta aperto', async () => {
    const { res, html } = await requestMembersPage('/robots.txt')
    expect(res.status).toBe(200)
    expect(html).toBe('User-agent: *\nDisallow: /\n')
  })
})

describe('GET /entra', () => {
  it.each([
    ['senza cookie', async () => undefined, '/entra'],
    ['con un cookie valido', () => enterWith(), '/entra'],
    [
      'con la chiave nella domanda dell’indirizzo, come uno scanner che la indovina',
      async () => undefined,
      '/entra?t=',
    ],
  ])('non crea una sessione e non cambia niente (%s)', async (_, cookie, path) => {
    const kv = memoryKvNamespace()
    const target = path.endsWith('=') ? `${path}${LINK_KEYS.member}` : path
    const { res } = await requestMembersPage(target, await cookie(), {}, kv)
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(kv.puts).toEqual([])
  })

  it('risponde con Cache-Control: no-store', async () => {
    expect((await requestMembersPage('/entra')).res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('il titolo è sobrio, senza niente di personale: finisce nell’anteprima di WhatsApp', async () => {
    for (const cookie of [undefined, await enterWith()])
      expect((await requestMembersPage('/entra', cookie)).html).toContain('<title>Entra nella Bussola</title>')
  })

  it('«Questo browser non riesce ad aprire il link» si vede di partenza: lo nasconde lo script, se parte', async () => {
    const { html } = await requestMembersPage('/entra')
    expect(html).toContain(`<p>${NO_JS}</p>`)
    expect(html).not.toMatch(/<noscript/i)
    // Lo script è un file, in testa alla pagina: quelli in linea la CSP non li lascia partire.
    expect(html).toMatch(/<head>[\s\S]*<script src="\/static\/entra\.js"><\/script>[\s\S]*<\/head>/)
    expect(html.match(/<script/g)).toHaveLength(1)
  })

  it('il tasto «Entra nella Bussola» manda la chiave con una POST normale, ed è nascosto finché la chiave non c’è', async () => {
    const { html } = await requestMembersPage('/entra')
    const block = html.match(/<div id="entra-chiave" hidden="">([\s\S]*?)<\/div>/)?.[1] ?? ''
    expect(block).toContain('<h1>Ciao! Tocca il tasto per entrare.</h1>')
    expect(block).toMatch(/<form[^>]*method="post"[^>]*action="\/entra"/)
    expect(block).toContain('<input type="hidden" name="t"/>')
    expect(block).toMatch(/<button[^>]*type="submit"[^>]*>Entra nella Bussola<\/button>/)
    expect(visibleText(block)).toContain(
      'Non serve nessuna password. Una volta dentro, il telefono si ricorda di te finché puoi entrare: quota in regola, o da rinnovare fino al 31/3.',
    )
    expect(block).toContain('Per ritrovarci più in fretta: tocca i tre puntini e scegli «Apri nel browser».')
  })

  it('senza chiave dice di toccare il link ricevuto, o di chiederne uno nuovo qui sotto', async () => {
    const { html } = await requestMembersPage('/entra')
    const block = html.match(/<div id="entra-senza-chiave" hidden="">([\s\S]*?)<\/div>/)?.[1] ?? ''
    expect(block).toContain('Per entrare tocca il link che hai ricevuto per mail o su WhatsApp.')
    expect(block).toContain('Non lo trovi? Chiedine uno nuovo qui sotto.')
    expect(block).not.toContain('Scrivi alla segreteria')
    expect(html).not.toContain('Sei già dentro')
  })

  it('con una sessione valida e senza chiave dice «Sei già dentro», con «Vai alla Home»', async () => {
    const { html } = await requestMembersPage('/entra', await enterWith())
    const block = html.match(/<div id="entra-senza-chiave" hidden="">([\s\S]*?)<\/div>/)?.[1] ?? ''
    expect(block).toContain('<h1>Sei già dentro</h1>')
    expect(block).toMatch(/<a class="btn" href="\/">\s*Vai alla Home\s*<\/a>/)
    expect(block).not.toContain('Per entrare tocca il link')
    // Con la chiave nell'indirizzo il tasto c'è sempre: chi tocca un link nuovo entra con quello.
    expect(html).toContain('<div id="entra-chiave" hidden="">')
  })

  it('non ha la barra né la fascia «Versione di prova», neanche per chi è già dentro', async () => {
    for (const cookie of [undefined, await enterWith()]) {
      const { html } = await requestMembersPage('/entra', cookie, { vars: { BETA_FEEDBACK_URL: FORM } })
      expect(html).not.toContain('class="barra"')
      expect(html).not.toContain('Versione di prova')
    }
  })

  it('non porta dati: né cantieri né gruppi né numeri soci', async () => {
    const { html } = await requestMembersPage('/entra', await enterWith())
    for (const data of ['Scambio di semi', 'Orti e Suoli', '101', 'tesseramento']) expect(html).not.toContain(data)
  })
})

describe('POST /entra, col link buono', () => {
  it('porta alla Home', async () => {
    const { res, html } = await requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.member } })
    expect(res.status).toBe(303)
    expect(res.headers.get('Location')).toBe('/')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toBe('')
  })

  it('mette un cookie HttpOnly, Secure e SameSite=Lax, solo di quell’host, per 12 mesi', async () => {
    const { res } = await requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.member } })
    expect(res.headers.getSetCookie()).toHaveLength(1)
    const { header } = setCookieOf(res)
    expect(header).toMatch(/^__Host-bussola=[^;]+; /)
    const attributes = header.split('; ').slice(1)
    expect(attributes.sort()).toEqual(['HttpOnly', 'Max-Age=31536000', 'Path=/', 'SameSite=Lax', 'Secure'])
  })

  it('nel cookie ci sono numero socio, versione dei link e ora, con la firma: né la chiave né altro', async () => {
    const before = Date.now()
    const { res } = await requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.member } })
    const value = decodeURIComponent(setCookieOf(res).pair.split('=').slice(1).join('='))
    const [number, version, issuedAt] = JSON.parse(value.slice(0, value.lastIndexOf('.'))) as [string, number, number]
    expect([number, version]).toEqual(['101', 2])
    expect(issuedAt).toBeGreaterThanOrEqual(before)
    expect(issuedAt).toBeLessThanOrEqual(Date.now())
    expect(value).not.toContain(LINK_KEYS.member)
  })

  it('con quel cookie la Home si apre, con la barra dei soci', async () => {
    const { res, html } = await requestMembersPage('/', await enterWith())
    expect(res.status).toBe(200)
    expect(html).toContain('<h1>Bussola</h1>')
    expect(bar(html)).toEqual(['/', '/cantieri', '/gruppi', '/impegni', '/io'])
  })

  it('chi ha già un cookie valido e tocca un link nuovo entra con quello', async () => {
    const { res } = await requestMembersPage('/entra', await enterWith(LINK_KEYS.member), {
      form: { t: LINK_KEYS.renewing },
    })
    expect(res.status).toBe(303)
    const { html } = await requestMembersPage('/io', setCookieOf(res).pair)
    expect(visibleText(html)).toContain('n. 102')
  })

  it('una POST che il browser manda con «Origin: null» ma dalla stessa pagina passa', async () => {
    // Sugli indirizzi dei soci `Referrer-Policy` vale `same-origin`, e i browser nell'origine scrivono l'indirizzo
    // (entra-pagina.test.tsx, e2e/entra.spec.ts). Se uno scrive lo stesso «null», vale Sec-Fetch-Site.
    const { res } = await requestMembersPage('/entra', undefined, {
      form: { t: LINK_KEYS.member },
      headers: { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(res.status).toBe(303)
  })

  it('in locale, e solo lì, il cookie non ha Secure né prefisso: WebKit lo rifiuterebbe su http://localhost', async () => {
    const { res } = await requestPage('/entra', undefined, {
      form: { t: LINK_KEYS.member },
      headers: { 'X-Bussola-Prova-Host': MEMBERS_HOST },
    })
    expect(res.status).toBe(303)
    const { header } = setCookieOf(res)
    expect(header).toMatch(/^bussola=[^;]+; /)
    expect(header.split('; ').slice(1).sort()).toEqual(['HttpOnly', 'Max-Age=31536000', 'Path=/', 'SameSite=Lax'])
  })
})

describe('POST /entra, col link che non va', () => {
  const post = (form: Record<string, string>, cookie?: string) => requestMembersPage('/entra', cookie, { form })

  it('chiave sbagliata, sconosciuta, scaduta, ritirata, rovinata o mancante: lo stesso testo e lo stesso codice', async () => {
    const answers = await Promise.all([
      post({ t: 'f'.repeat(32) }),
      post({ t: LINK_KEYS.expired }),
      post({ t: LINK_KEYS.retired }),
      post({ t: LINK_KEYS.member.slice(0, 20) }),
      post({ t: `${LINK_KEYS.member}0` }),
      post({ t: LINK_KEYS.member.toUpperCase().replace(/0/g, 'A') }),
      post({ t: '' }),
      post({}),
    ])
    for (const { res, html } of answers) {
      expect(res.status).toBe(403)
      expect(res.headers.getSetCookie()).toEqual([])
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      expect(html).toBe(answers[0]?.html)
    }
    const text = visibleText(answers[0]?.html ?? '')
    expect(text).toContain(GONE_TITLE)
    expect(text).toContain(GONE_TEXT)
    expect(answers[0]?.html).toContain('action="/nuovo-link"')
  })

  it('la pagina non ha la barra, né la fascia, né il tasto per entrare', async () => {
    const { html } = await requestMembersPage('/entra', undefined, {
      form: { t: LINK_KEYS.retired },
      vars: { BETA_FEEDBACK_URL: FORM },
    })
    expect(html).toContain(`<h1>${GONE_TITLE}</h1>`)
    expect(html).not.toContain('class="barra"')
    expect(html).not.toContain('Versione di prova')
    expect(html).not.toContain('Entra nella Bussola</button>')
  })

  it('un link che non va non toglie il cookie a chi è già dentro', async () => {
    const { res } = await post({ t: LINK_KEYS.retired }, await enterWith())
    expect(res.status).toBe(403)
    expect(res.headers.getSetCookie()).toEqual([])
  })
})

/** Il titolo di «La tua quota non risulta»: è anche lo stato, con la sua forma (mezzo cerchio, come nel disegno). */
const DUES_TITLE =
  /<h1><span class="stato warn"><span class="dot mezzo" aria-hidden="true"><\/span>La tua quota non risulta<\/span><\/h1>/

describe('«La tua quota non risulta»', () => {
  const lapsed = (data = {}) => requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.lapsed }, ...data })

  it('il link giusto di un socio non in regola non fa entrare', async () => {
    const { res, html } = await lapsed()
    expect(res.status).toBe(403)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toMatch(DUES_TITLE)
    expect(html).not.toContain('class="barra"')
  })

  it('dice quanto costa la quota e cosa fare se è già pagata', async () => {
    expect(visibleText((await lapsed()).html)).toContain(
      'Per entrare serve la quota dell’anno: sono 30 €, con un bonifico. Se l’hai già pagata, scrivici: la cerchiamo noi.',
    )
  })

  it('«Come pagare» ha l’IBAN e la causale con l’anno di oggi e il numero socio, con «Copia»', async () => {
    const { html } = await lapsed()
    const text = visibleText(html)
    expect(text).toContain('Come pagare')
    expect(text).toContain('IT60 X054 2811 1010 0000 0123 456')
    expect(text).toContain(`tesseramento socio ${year()} n. 103`)
    expect(html).toContain(`data-copia="tesseramento socio ${year()} n. 103"`)
    expect(html).toContain('data-copia="IT60X0542811101000000123456"')
    expect(html).toMatch(/<head>[\s\S]*<script src="\/static\/copia\.js"><\/script>[\s\S]*<\/head>/)
    expect(html).toContain(`href="${OFFICE_URL}"`)
    expect(text).toContain('Scrivi alla segreteria')
  })

  it('senza l’IBAN nelle Impostazioni: solo la causale e la segreteria, e nessun importo', async () => {
    const { html } = await lapsed({ site: { ...siteFixture(), dues: null } })
    const text = visibleText(html)
    expect(text).toContain(`tesseramento socio ${year()} n. 103`)
    expect(text).toContain('Per entrare serve la quota dell’anno. Se l’hai già pagata, scrivici: la cerchiamo noi.')
    expect(text).not.toContain('IBAN')
    expect(text).not.toContain('€')
    expect(text).toContain('Scrivi alla segreteria')
  })

  // TSb: la pagina ha un'azione sola, scrivere alla segreteria, e quel tasto è pieno. I «Copia» sono di carta.
  it('«Scrivi alla segreteria» è il solo tasto pieno; gli altri sono i «Copia», di carta', async () => {
    const { html } = await lapsed()
    expect(html).toContain(`<a class="btn" href="${OFFICE_URL}">Scrivi alla segreteria</a>`)
    expect(buttons(html)).toEqual(['btn sec mini', 'btn sec mini', 'btn'])
  })

  it('vale anche per chi entrava fino a ieri', async () => {
    const { res, html } = await requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.overdue } })
    expect(res.status).toBe(403)
    expect(html).toMatch(DUES_TITLE)
    expect(visibleText(html)).toContain(`tesseramento socio ${year()} n. 104`)
  })

  it('chi è da rinnovare entra fino al 31/3, e dal 1/4 no', async () => {
    const links = await linksFixture()
    const snapshots = {
      entry: { ...entryFixture(), members: [{ memberNumber: '102', until: '2027-03-31', linkVersion: 0 }] },
      links: { ...links, links: links.links.map((link) => ({ ...link, expiresOn: '2028-11-20' })) },
    }
    const tap = { ...snapshots, form: { t: LINK_KEYS.renewing } }
    // Il 31/3 alle 23:30 di Roma entra ancora; un'ora dopo, il 1/4, non più.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-31T21:30:00Z') })
    const march = await requestMembersPage('/entra', undefined, tap)
    expect(march.res.status).toBe(303)
    const cookie = setCookieOf(march.res).pair
    expect((await requestMembersPage('/', cookie, snapshots)).res.status).toBe(200)

    vi.setSystemTime(new Date('2027-03-31T22:30:00Z'))
    const april = await requestMembersPage('/entra', undefined, tap)
    expect(april.res.status).toBe(403)
    expect(april.html).toMatch(DUES_TITLE)
    expect(visibleText(april.html)).toContain('tesseramento socio 2027 n. 102')
    // E il telefono che si ricordava non entra più.
    const { res } = await requestMembersPage('/', cookie, snapshots)
    expect([res.status, res.headers.get('Location')]).toEqual([302, '/entra'])
  })
})

describe('quando la Bussola non riesce a controllare chi entra', () => {
  const enter = (data = {}) => requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.member }, ...data })

  it.each([
    ['manca SESSION_SECRET', { vars: { SESSION_SECRET: '' } }],
    ['SESSION_SECRET è fatto di soli spazi', { vars: { SESSION_SECRET: '   ' } }],
    ['manca l’elenco degli ingressi', { entry: null }],
    ['mancano le impronte dei link', { links: null }],
  ])('se %s non entra nessuno, e la pagina lo dice senza errori tecnici', async (_, data) => {
    const { res, html } = await enter(data)
    expect(res.status).toBe(503)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const text = visibleText(html)
    expect(text).toContain(TROUBLE_TITLE)
    expect(text).toContain('Non dipende da te né dal tuo link')
    expect(text).toContain('Scrivi alla segreteria')
    expect(text).not.toMatch(/SESSION_SECRET|KV|json|undefined|null|Error|503/)
    expect(html).not.toContain('class="barra"')
    // TSb: un'azione sola, e quel tasto è pieno.
    expect(html).toContain(`<a class="btn" href="${OFFICE_URL}">Scrivi alla segreteria</a>`)
    expect(buttons(html)).toEqual(['btn'])
  })

  it.each([
    ['l’elenco degli ingressi', ENTRY_KEY],
    ['le impronte dei link', LINKS_KEY],
  ])('lo stesso se %s nel KV sono rovinati', async (_, key) => {
    for (const ruined of ['{"version":1,"publishedAt":"ieri","members":[', '{"version":2}', '"ciao"', '[]']) {
      const kv = memoryKvNamespace()
      // requestPage scrive le istantanee buone: quella rovinata si rimette sopra a ogni lettura.
      const get = kv.get.bind(kv) as (key: string, type?: string) => Promise<unknown>
      kv.get = (async (name: string, type?: string) => {
        if (name !== key) return get(name, type)
        if (type !== 'json') return ruined
        return JSON.parse(ruined)
      }) as typeof kv.get
      const { res, html } = await requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.member } }, kv)
      expect(res.status).toBe(503)
      expect(res.headers.getSetCookie()).toEqual([])
      expect(html).toContain(`<h1>${TROUBLE_TITLE}</h1>`)
    }
  })

  it('una chiave sbagliata riceve la stessa pagina di una giusta: da qui non si capisce quale vale', async () => {
    const right = await enter({ links: null })
    const wrong = await requestMembersPage('/entra', undefined, { form: { t: 'f'.repeat(32) }, links: null })
    expect(wrong.res.status).toBe(right.res.status)
    expect(wrong.html).toBe(right.html)
  })

  it('senza l’elenco degli ingressi chi era dentro torna a /entra, che dice che non dipende da lui', async () => {
    const cookie = await enterWith()
    const home = await requestMembersPage('/', cookie, { entry: null })
    expect([home.res.status, home.res.headers.get('Location')]).toEqual([302, '/entra'])
    for (const data of [{ entry: null }, { vars: { SESSION_SECRET: '' } }]) {
      const { res, html } = await requestMembersPage('/entra', cookie, data)
      expect(res.status).toBe(200)
      const block = html.match(/<div id="entra-senza-chiave" hidden="">([\s\S]*?)<\/div>/)?.[1] ?? ''
      expect(block).toContain(`<h1>${TROUBLE_TITLE}</h1>`)
      expect(block).not.toContain('Per entrare tocca il link')
      expect(block).not.toContain('Sei già dentro')
    }
  })
})

describe('una POST che non arriva dalla pagina della Bussola', () => {
  it.each([
    ['da un altro sito', { Origin: 'https://example.org' }],
    ['da un altro sito, detto dal browser', { Origin: 'https://example.org', 'Sec-Fetch-Site': 'cross-site' }],
    ['da un sottodominio', { Origin: `https://xyz.${MEMBERS_HOST}`, 'Sec-Fetch-Site': 'same-site' }],
    ['con «Origin: null»', { Origin: 'null' }],
  ])('%s: /entra risponde con una pagina vera, col codice 403, e non fa entrare', async (_, headers) => {
    const { res, html } = await requestMembersPage('/entra', undefined, {
      form: { t: LINK_KEYS.member },
      headers,
      vars: { BETA_FEEDBACK_URL: FORM },
    })
    expect(res.status).toBe(403)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).not.toBe('Forbidden')
    expect(html).toContain('<html lang="it">')
    const text = visibleText(html)
    expect(text).toContain('Riprova dal link che hai ricevuto')
    expect(text).toContain(
      'La richiesta non è arrivata da una pagina della Bussola, e per sicurezza l’abbiamo fermata. Tocca di nuovo il link che hai ricevuto per mail o su WhatsApp. Se non ce l’hai più, ricomincia da qui.',
    )
    // Il tasto principale è «Ricomincia», verso `/entra` (senza chiave mostra già il modulo); quello della segreteria è
    // il secondo, dopo «Se non va ancora, scrivi alla segreteria.».
    expect(html).toMatch(/<a class="btn" href="\/entra">\s*Ricomincia\s*<\/a>/)
    // Due azioni: «Ricomincia» pieno, la segreteria di carta.
    expect(buttons(html)).toEqual(['btn', 'btn sec'])
    expect(text).toMatch(/Ricomincia Se non va ancora, scrivi alla segreteria\. Scrivi alla segreteria/)
    expect(text).toContain('Scrivi alla segreteria')
    expect(html).toContain(`href="${OFFICE_URL}"`)
    expect(html).not.toContain('class="barra"')
    expect(html).not.toContain('Versione di prova')
  })

  it('senza origine: la stessa pagina', async () => {
    const { default: members } = await import('./index.tsx')
    const res = await members.request(
      `https://${MEMBERS_HOST}/entra`,
      { method: 'POST', body: new URLSearchParams({ t: LINK_KEYS.member }) },
      { ...testEnv({ [ENTRY_KEY]: entryFixture(), [LINKS_KEY]: await linksFixture() }), SESSION_SECRET },
    )
    expect(res.status).toBe(403)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(visibleText(await res.text())).toContain('Riprova dal link che hai ricevuto')
  })

  it('«Esci» da un altro sito non toglie il cookie', async () => {
    const { res } = await requestMembersPage('/esci', await enterWith(), {
      form: {},
      headers: { Origin: 'https://example.org' },
    })
    expect(res.status).toBe(403)
    expect(res.headers.getSetCookie()).toEqual([])
  })
})

describe('senza una sessione valida', () => {
  const toEnter = async (path: string, cookie?: string, data = {}) => {
    const { res, html } = await requestMembersPage(path, cookie, data)
    expect([path, res.status, res.headers.get('Location')]).toEqual([path, 302, '/entra'])
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.getSetCookie()).toEqual([])
    expect(html).toBe('')
  }

  it.each([...PAGES, '/qualunque', '/gruppi/non-esiste'])('%s porta a /entra', async (path) => {
    await toEnter(path)
  })

  it('un cookie dalla firma cambiata porta a /entra', async () => {
    const cookie = await enterWith()
    const [name = '', value = ''] = cookie.split('=')
    const signed = decodeURIComponent(value)
    // Il primo carattere della firma: l'ultimo porta anche due bit che non contano, e cambiarlo può non cambiarla.
    const at = signed.lastIndexOf('.') + 1
    const other = signed[at] === 'A' ? 'B' : 'A'
    const forged = `${signed.slice(0, at)}${other}${signed.slice(at + 1)}`
    await toEnter('/', `${name}=${encodeURIComponent(forged)}`)
    // Lo stesso cookie, rimesso com'era, entra: la prova sopra fallisce per quel carattere.
    expect((await requestMembersPage('/', `${name}=${encodeURIComponent(signed)}`)).res.status).toBe(200)
  })

  it('anche uno col contenuto cambiato e la firma di prima', async () => {
    const cookie = await enterWith()
    await toEnter('/', cookie.replace('%22101%22', '%22102%22'))
    expect(cookie).toContain('%22101%22')
  })

  it('anche uno firmato con un altro segreto', async () => {
    const session = { memberNumber: '101', linkVersion: 2, issuedAt: Date.now() }
    await toEnter('/', await signedSession(session, 'un altro segreto'))
    // Lo stesso contenuto, firmato col segreto giusto, entra: la prova sopra fallisce per la firma.
    expect((await requestMembersPage('/', await signedSession(session))).res.status).toBe(200)
  })

  it('un cookie più vecchio di 12 mesi non vale più', async () => {
    const day = 86_400_000
    const at = (days: number) => ({ memberNumber: '101', linkVersion: 2, issuedAt: Date.now() - days * day })
    expect((await requestMembersPage('/', await signedSession(at(364)))).res.status).toBe(200)
    await toEnter('/', await signedSession(at(366)))
  })

  it('il socio tolto dall’elenco degli ingressi non entra più', async () => {
    const cookie = await enterWith()
    const entry = { ...entryFixture(), members: entryFixture().members.filter((m) => m.memberNumber !== '101') }
    await toEnter('/', cookie, { entry })
  })

  it('dopo «Ritira i link» la versione cambia, e il telefono non si ricorda più', async () => {
    const cookie = await enterWith()
    const members = entryFixture().members.map((m) => (m.memberNumber === '101' ? { ...m, linkVersion: 3 } : m))
    await toEnter('/', cookie, { entry: { ...entryFixture(), members } })
  })

  it('senza SESSION_SECRET un cookie buono non vale', async () => {
    await toEnter('/', await enterWith(), { vars: { SESSION_SECRET: '' } })
  })

  it('la mail di prova di Access non conta: sugli indirizzi dei soci Access non si guarda', async () => {
    const res = await app.request(
      `https://${MEMBERS_HOST}/`,
      { headers: { 'X-Bussola-Prova-Mail': 'direttivo@example.org', 'Cf-Access-Jwt-Assertion': 'x.y.z' } },
      { ...testEnv(), SESSION_SECRET },
    )
    expect([res.status, res.headers.get('Location')]).toEqual([302, '/entra'])
  })
})

describe('con la sessione, le pagine dei soci', () => {
  it.each(PAGES)('%s si apre, con la barra e Cache-Control: no-store', async (path) => {
    const { res, html } = await requestMembersPage(path, await enterWith())
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(bar(html)).toEqual(['/', '/cantieri', '/gruppi', '/impegni', '/io'])
    expect(res.headers.getSetCookie()).toEqual([])
  })

  it('i Cantieri vengono dall’istantanea del sito, anche se la riservata non c’è', async () => {
    const { html } = await requestMembersPage('/cantieri', await enterWith(), { reserved: null })
    for (const title of ['Rete dei mercati contadini', 'Scambio di semi autunnale', 'Orto condiviso'])
      expect(html).toContain(title)
    expect(html).toContain('Tutti (4)')
  })

  it('e non dalla riservata: se il sito non ha cantieri, non se ne vedono', async () => {
    const cookie = await enterWith()
    const site = { ...siteFixture(), projects: [] }
    for (const path of ['/cantieri', '/', '/cerca?q=semi']) {
      const { html } = await requestMembersPage(path, cookie, { site })
      expect(html).not.toContain('Scambio di semi autunnale')
    }
    expect((await requestMembersPage('/cantieri', cookie, { site })).html).toContain('Non ci sono cantieri aperti.')
  })

  it('«Da aggiornare» segue i giorni dell’istantanea del sito: con 45, un cantiere fermo da 30 non lo è', async () => {
    const cookie = await enterWith()
    const card = (html: string, title: string) => html.slice(html.indexOf(`>${title}<`)).split('</article>')[0]
    const usual = (await requestMembersPage('/cantieri', cookie)).html
    expect(card(usual, 'Sito dei prodotti locali')).toContain('Da aggiornare · 30 giorni fa')
    expect(usual).toContain('non si aggiorna da 30 giorni o più')
    const { html } = await requestMembersPage('/cantieri', cookie, { site: { ...siteFixture(), staleDays: 45 } })
    expect(card(html, 'Sito dei prodotti locali')).toContain('Aggiornato 30 giorni fa')
    expect(html).toContain('non si aggiorna da 45 giorni o più')
    // Chi è in ritardo sulla scadenza resta da aggiornare, con qualunque soglia.
    expect(card(html, 'Scambio di semi autunnale')).toContain('Da aggiornare · 20 giorni fa')
  })

  it('la Home e Cerca trovano i cantieri del sito', async () => {
    const cookie = await enterWith()
    expect((await requestMembersPage('/', cookie, { reserved: null })).html).toContain('Rete dei mercati contadini')
    expect((await requestMembersPage('/cerca?q=mercati', cookie, { reserved: null })).html).toContain(
      'Rete dei mercati contadini',
    )
  })

  it('senza l’istantanea del sito le pagine lo dicono a parole', async () => {
    const { res, html } = await requestMembersPage('/cantieri', await enterWith(), { site: null })
    expect(res.status).toBe(200)
    expect(html).toContain('I cantieri non sono ancora arrivati dal Foglio.')
  })

  it('il rappresentante entrato dal suo link da socio non ha i tasti del rappresentante', async () => {
    const cookie = await enterWith(LINK_KEYS.rep)
    for (const path of [
      '/',
      '/cantieri',
      '/cantieri?filtro=mio',
      '/gruppi/GDL-orti',
      '/cerca?q=orti',
      '/link',
      '/io',
    ]) {
      const { res, html } = await requestMembersPage(path, cookie)
      expect(res.status).toBe(200)
      for (const words of [
        'Aggiorna il tuo gruppo',
        'Aggiungi un incontro',
        'Aggiungi un cantiere',
        'Il mio gruppo',
        'Sei referente',
        'È il tuo gruppo',
      ])
        expect([path, html.includes(words)]).toEqual([path, false])
    }
  })

  it('niente dell’istantanea riservata arriva a una pagina dei soci', async () => {
    const cookie = await enterWith(LINK_KEYS.rep)
    const reserved = reservedFixture()
    const secrets = [
      // i Moduli coi codici dei gruppi, gli incontri non aperti ai soci, la pagina della segreteria, la Riservata
      'docs.google.com/forms/d/e/prova',
      'docs.google.com/forms/d/e/incontro',
      'k-orti',
      MEET.ortiInternal,
      MEET.coordination,
      reserved.officePageUrl ?? '',
      'Quote associative',
      'Riservata',
      'Segreteria</a>',
    ]
    for (const path of PAGES) {
      const { html } = await requestMembersPage(path, cookie)
      for (const secret of secrets) expect([path, secret, html.includes(secret)]).toEqual([path, secret, false])
    }
  })

  it('i link del Coordinamento e di un gruppo non si aprono: il socio vede solo i suoi', async () => {
    const { html } = await requestMembersPage('/link', await enterWith(LINK_KEYS.rep))
    expect(html).toContain('https://calendar.example.org/rami')
    expect(html).not.toContain('https://drive.google.com/drive/folders/coordinamento')
    expect(html).not.toContain('https://drive.google.com/drive/folders/orti')
  })

  it('l’informativa resta aperta e uguale, con la sua cache', async () => {
    const { res, html } = await requestMembersPage('/privacy', await enterWith())
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300')
    expect(html).toContain('<h1>Come usiamo i dati</h1>')
  })
})

describe('«Esci»', () => {
  it('toglie il cookie, e la pagina dopo è /entra', async () => {
    const { res, html } = await requestMembersPage('/esci', await enterWith(), { form: {} })
    expect(res.status).toBe(303)
    expect(res.headers.get('Location')).toBe('/entra')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toBe('')
    const { header } = setCookieOf(res)
    expect(header).toMatch(/^__Host-bussola=; /)
    expect(header.split('; ').slice(1).sort()).toEqual(['HttpOnly', 'Max-Age=0', 'Path=/', 'SameSite=Lax', 'Secure'])
  })

  it('anche senza cookie porta a /entra', async () => {
    const { res } = await requestMembersPage('/esci', undefined, { form: {} })
    expect([res.status, res.headers.get('Location')]).toEqual([303, '/entra'])
  })

  it('una GET a /esci non toglie niente: chi apre i link al posto della persona non la fa uscire', async () => {
    const { res } = await requestMembersPage('/esci', await enterWith())
    expect(res.headers.getSetCookie()).toEqual([])
  })
})
