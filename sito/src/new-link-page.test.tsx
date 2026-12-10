// «Mandami un nuovo link» sugli indirizzi dei soci (T9): il modulo, la risposta uguale per ogni mail e la richiesta
// firmata verso la porta, che parte dopo la risposta. La porta è un `fetch` finto; la regola del conto sta in
// new-link.test.ts, la firma in door.test.ts.
import {
  bytesToHex,
  checkSigned,
  ENTRY_KEY,
  LINKS_KEY,
  parseLinkPayload,
  parseSignedRequest,
  SITE_KEY,
  signingInput,
} from '@bussola/condiviso'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from './index.tsx'
import {
  DOOR_VARS,
  EMAILS,
  enterWith,
  entryFixture,
  LINK_KEYS,
  linksFixture,
  MEMBERS_HOST,
  OFFICE_URL,
  requestMembersPage,
  requestPage,
  SESSION_SECRET,
  setCookieOf,
  siteFixture,
  testEnv,
  visibleText,
} from './testing.ts'

const TITLE = 'Mandami un nuovo link'
const DONE =
  'Fatto. Se questa mail è nell’elenco dei soci, tra pochi minuti ti arriva un link. Guarda anche nella posta indesiderata.'
const NOT_ARRIVING =
  'Non arriva? Forse hai usato un’altra mail per iscriverti: scrivi alla segreteria o chiedi il link su WhatsApp.'
const INTRO = 'Scrivi la mail che hai dato a RAMI. Se è nell’elenco dei soci, ti mandiamo un link nuovo.'
const NO_AT = 'Controlla la mail: sembra mancare la @.'
const NOT_SENT = 'Non siamo riusciti a mandare la richiesta. Riprova tra poco; se non va, scrivi alla segreteria.'
const WAIT = 'Hai già chiesto un link da poco. Aspetta 10 minuti e riprova.'
/** Le classi dei tasti della pagina, nell'ordine: `btn` è pieno, `btn sec` di carta. */
const buttons = (html: string) => [...html.matchAll(/class="(btn(?: [^"]*)?)"/g)].map((m) => m[1])

/** Le chiamate arrivate alla porta finta, coi loro corpi. */
let calls: { url: string; body: string }[] = []
let answer: () => Promise<Response> = async () => Response.json({ ok: true })

beforeEach(() => {
  calls = []
  answer = async () => Response.json({ ok: true })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body) })
    return answer()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** La POST del modulo, da un browser senza il cookie del conto o con quello dato. */
const ask = (email: string, cookie?: string, vars: Record<string, string> = DOOR_VARS) =>
  requestMembersPage('/nuovo-link', cookie, { form: { email }, vars })

/** Il campo della mail, com'è nella pagina. */
const field = (html: string) => html.match(/<input[^>]*name="email"[^>]*>/)?.[0] ?? ''

async function hmacHex(secret: string, text: string) {
  const utf8 = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(text))))
}

describe('il modulo «Mandami un nuovo link»', () => {
  it('è un modulo HTML normale, verso /nuovo-link, che va anche senza JavaScript', async () => {
    const { res, html } = await requestMembersPage('/nuovo-link')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toContain(`<title>${TITLE} · Bussola</title>`)
    expect(html).toContain(`<h1>${TITLE}</h1>`)
    expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/nuovo-link"[^>]*novalidate/)
    expect(html).toMatch(/<label for="nuovo-link-mail">La tua mail<\/label>/)
    const input = field(html)
    for (const attribute of [
      'id="nuovo-link-mail"',
      'type="email"',
      'inputmode="email"',
      'autocomplete="email"',
      'autocapitalize="none"',
      'autocorrect="off"',
      'spellcheck="false"',
      'maxlength="254"',
    ])
      expect(input).toContain(attribute)
    expect(input).not.toContain('aria-invalid')
    expect(input).not.toContain('value=')
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Mandami un nuovo link<\/button>/)
    expect(html).not.toContain('class="barra"')
  })

  it('accanto al tasto ha il link «Come usiamo i tuoi dati», verso /privacy', async () => {
    const { html } = await requestMembersPage('/nuovo-link')
    expect(html).toMatch(/Mandami un nuovo link<\/button>\s*<a href="\/privacy"[^>]*>Come usiamo i tuoi dati<\/a>/)
  })

  it('la pagina carica lo script dell’entrata, da file', async () => {
    const { html } = await requestMembersPage('/nuovo-link')
    expect(html).toMatch(/<head>[\s\S]*<script src="\/static\/entra\.js"><\/script>[\s\S]*<\/head>/)
  })

  it('non c’è sugli indirizzi di Access', async () => {
    for (const data of [{}, { form: { email: 'socia@example.org' }, vars: DOOR_VARS }]) {
      const { res, html } = await requestPage('/nuovo-link', EMAILS.board, data)
      expect(res.status).toBe(404)
      expect(html).not.toContain(TITLE)
      // TSb: al posto del 404 nudo, la pagina che non c'è, senza il modulo.
      expect(html).toContain('<h1>Questa pagina non c’è</h1>')
      expect(html).not.toContain('<form')
    }
    expect(calls).toEqual([])
  })
})

describe('POST /nuovo-link', () => {
  it('due mail diverse danno lo stesso codice e la stessa pagina, byte per byte', async () => {
    const first = await ask('socia@example.org')
    const second = await ask('nessuno@example.org')
    expect(first.res.status).toBe(200)
    expect(second.res.status).toBe(200)
    expect(second.html).toBe(first.html)
    const text = visibleText(first.html)
    expect(text).toContain(DONE)
    expect(text).toContain(NOT_ARRIVING)
    expect(first.html).toContain(`href="${OFFICE_URL}"`)
    expect(text).toContain('Scrivi alla segreteria')
    // Senza il modulo, e senza ripetere la mail scritta.
    expect(first.html).not.toContain('<form')
    expect(first.html).not.toContain('socia')
  })

  it('la pagina di «Fatto» si chiama «Richiesta mandata»: «Mandami un nuovo link» era l’ordine, già eseguito', async () => {
    for (const email of ['socia@example.org', 'nessuno@example.org']) {
      const { html } = await ask(email)
      expect(html).toContain('<title>Richiesta mandata · Bussola</title>')
      expect(html).toContain('<h1>Richiesta mandata</h1>')
      expect(html).not.toContain(TITLE)
    }
  })

  it('la pagina col modulo tiene «Mandami un nuovo link», anche dopo un errore', async () => {
    const pages = [
      await requestMembersPage('/nuovo-link'),
      await ask('socia.example.org'),
      await ask('socia@example.org', undefined, {}),
    ]
    for (const { html } of pages) {
      expect(html).toContain(`<title>${TITLE} · Bussola</title>`)
      expect(html).toContain(`<h1>${TITLE}</h1>`)
    }
  })

  it('sotto il titolo dice quale mail scrivere, anche dopo un errore; su /entra il modulo non la ripete', async () => {
    const pages = [
      await requestMembersPage('/nuovo-link'),
      await ask('socia.example.org'),
      await ask('socia@example.org', undefined, {}),
    ]
    for (const { html } of pages) expect(html).toContain(`<h1>${TITLE}</h1><p>${INTRO}</p>`)
    expect((await requestMembersPage('/entra')).html).not.toContain(INTRO)
  })

  it('la pagina di «Fatto» non dà per scontato chi legge, e ha «Riprova con un’altra mail», che torna al modulo', async () => {
    const { html } = await ask('socia@example.org')
    expect(html).toContain(`<p>${NOT_ARRIVING}</p>`)
    expect(html).not.toContain('ti sei iscritto')
    const again = html.indexOf('<a class="btn sec" href="/nuovo-link">Riprova con un’altra mail</a>')
    expect(again).toBeGreaterThan(html.indexOf(NOT_ARRIVING))
    // Prima la strada che il socio fa da sé, poi la segreteria.
    expect(html.indexOf('Scrivi alla segreteria')).toBeGreaterThan(again)
    // TSb: due azioni alla pari, tutte e due di carta: nessun tasto pieno.
    expect(buttons(html)).toEqual(['btn sec', 'btn sec'])
  })

  it('risponde con Cache-Control: no-store', async () => {
    expect((await ask('socia@example.org')).res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('manda alla porta una richiesta firmata, con la mail normalizzata', async () => {
    await ask('  Socia@Example.org ')
    expect(calls).toHaveLength(1)
    const [call] = calls as [(typeof calls)[number]]
    expect(call.url).toBe(DOOR_VARS.PORTA_URL)
    const request = parseSignedRequest(call.body)
    expect(request?.action).toBe('link')
    if (!request) return
    const expected = await hmacHex(DOOR_VARS.PORTA_SECRET, signingInput(request))
    expect(checkSigned(request, expected, Date.now())).toBe('ok')
    expect(parseLinkPayload(request.payload)).toEqual({ email: 'socia@example.org' })
  })

  it('una mail senza forma riceve la stessa risposta, ma non fa partire niente', async () => {
    const good = await ask('socia@example.org')
    calls = []
    const odd = await ask('a b@c')
    expect(odd.res.status).toBe(200)
    expect(odd.html).toBe(good.html)
    expect(calls).toEqual([])
  })

  it('mette il cookie del conto, con gli attributi di quello della sessione', async () => {
    const { header } = setCookieOf((await ask('socia@example.org')).res)
    expect(header).toMatch(/^__Host-bussola-link=1\.\d+; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
  })

  it.each([
    ['vuota', ''],
    ['di soli spazi', '   '],
    ['senza @', 'socia.example.org'],
  ])(
    'una mail %s: 400, l’errore sul campo, il valore che resta, nessuna chiamata e nessun cookie',
    async (_, email) => {
      const { res, html } = await ask(email)
      expect(res.status).toBe(400)
      expect(res.headers.getSetCookie()).toEqual([])
      expect(calls).toEqual([])
      expect(html).toMatch(new RegExp(`<p id="nuovo-link-errore"[^>]*>${NO_AT}</p>`))
      const input = field(html)
      expect(input).toContain('aria-invalid="true"')
      expect(input).toContain('aria-describedby="nuovo-link-errore"')
      if (email.trim()) expect(input).toContain(`value="${email}"`)
    },
  )

  it.each([
    ['senza PORTA_URL', { PORTA_SECRET: DOOR_VARS.PORTA_SECRET }],
    ['senza PORTA_SECRET', { PORTA_URL: DOOR_VARS.PORTA_URL }],
    ['con PORTA_SECRET vuoto', { ...DOOR_VARS, PORTA_SECRET: ' ' }],
    // La porta rifiuterebbe tutto: la vetrina non firma nemmeno.
    ['con PORTA_SECRET di 31 caratteri', { ...DOOR_VARS, PORTA_SECRET: 's'.repeat(31) }],
    ['con PORTA_SECRET di 31 caratteri e spazi ai bordi', { ...DOOR_VARS, PORTA_SECRET: ` ${'s'.repeat(31)}\n` }],
  ])('%s: 503, lo dice e porta alla segreteria, senza chiamata né cookie', async (_, vars) => {
    const { res, html } = await ask('socia@example.org', undefined, vars)
    expect(res.status).toBe(503)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(calls).toEqual([])
    expect(visibleText(html)).toContain(NOT_SENT)
    expect(html).toContain(`href="${OFFICE_URL}"`)
    expect(field(html)).toContain('value="socia@example.org"')
    // TSb: due azioni, e un solo tasto pieno: quello del modulo; la segreteria di carta.
    expect(buttons(html)).toEqual(['btn', 'btn sec'])
  })

  it('la quarta richiesta dallo stesso browser, entro 10 minuti: 429, nessuna chiamata, il cookie non cambia', async () => {
    let cookie: string | undefined
    for (const email of ['uno@example.org', 'due@example.org', 'tre@example.org']) {
      const { res } = await ask(email, cookie)
      expect(res.status).toBe(200)
      cookie = setCookieOf(res).pair
    }
    expect(cookie).toMatch(/^__Host-bussola-link=3\./)
    expect(calls).toHaveLength(3)
    const { res, html } = await ask('quattro@example.org', cookie)
    expect(res.status).toBe(429)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(calls).toHaveLength(3)
    expect(visibleText(html)).toContain(WAIT)
    expect(field(html)).toContain('value="quattro@example.org"')
  })

  it('da un altro sito: «Riprova dal link che hai ricevuto», 403, nessuna chiamata', async () => {
    const { res, html } = await requestMembersPage('/nuovo-link', undefined, {
      form: { email: 'socia@example.org' },
      headers: { Origin: 'https://example.org' },
      vars: DOOR_VARS,
    })
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Riprova dal link che hai ricevuto')
    // Vale anche qui: il testo non parla solo di «Entra nella Bussola», e c'è la strada per ricominciare.
    expect(visibleText(html)).toContain('Se non ce l’hai più, ricomincia da qui.')
    expect(html).not.toContain('poi «Entra nella Bussola»')
    expect(html).toMatch(/<a class="btn" href="\/entra">\s*Ricomincia\s*<\/a>/)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(calls).toEqual([])
  })

  it.each([
    ['risponde ok:false', async () => Response.json({ ok: false })],
    ['risponde 500', async () => new Response('Errore', { status: 500 })],
    ['cade', async () => Promise.reject(new TypeError('fetch failed'))],
  ])('se la porta %s la pagina è la stessa, e nel registro non c’è la mail', async (_, failing) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const good = await ask('socia@example.org')
    answer = failing
    const bad = await ask('socia@example.org')
    expect(bad.res.status).toBe(200)
    expect(bad.html).toBe(good.html)
    expect(error).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(error.mock.calls)).not.toContain('socia')
  })
})

describe('la chiamata alla porta, su Pages', () => {
  it('parte dopo la risposta: la pagina arriva prima che la porta finisca, e il lavoro va a waitUntil', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let finished = false
    vi.stubGlobal('fetch', async () => {
      await gate
      finished = true
      return Response.json({ ok: true })
    })
    const pending: Promise<unknown>[] = []
    const context = { waitUntil: vi.fn((work: Promise<unknown>) => pending.push(work)), passThroughOnException() {} }
    const values = { [SITE_KEY]: siteFixture(), [ENTRY_KEY]: entryFixture(), [LINKS_KEY]: await linksFixture() }
    const res = await app.request(
      `https://${MEMBERS_HOST}/nuovo-link`,
      {
        method: 'POST',
        body: new URLSearchParams({ email: 'socia@example.org' }),
        headers: { Origin: `https://${MEMBERS_HOST}` },
      },
      { ...testEnv(values), SESSION_SECRET, ...DOOR_VARS },
      context as unknown as ExecutionContext,
    )
    expect(res.status).toBe(200)
    expect(visibleText(await res.text())).toContain(DONE)
    expect(context.waitUntil).toHaveBeenCalledTimes(1)
    expect(finished).toBe(false)
    release()
    await Promise.all(pending)
    expect(finished).toBe(true)
  })
})

describe('dove compare il modulo', () => {
  it('su /entra c’è di partenza, una volta sola, fuori dai pezzi nascosti: va anche senza JavaScript', async () => {
    const { html } = await requestMembersPage('/entra')
    expect(html.match(/action="\/nuovo-link"/g)).toHaveLength(1)
    const start = html.indexOf('<form id="nuovo-link" method="post" action="/nuovo-link" novalidate')
    expect(start).toBeGreaterThan(0)
    // Fuori da ogni pezzo: prima del modulo, ogni `div` aperto in main è chiuso. Il modulo stesso non è nascosto.
    const before = html.slice(html.indexOf('<main'), start)
    expect(before.match(/<div/g)?.length).toBe(before.match(/<\/div>/g)?.length)
    expect(html.slice(start).match(/^<form[^>]*>/)?.[0]).not.toContain('hidden')
    // Dopo «Questo browser non riesce ad aprire il link»: senza JavaScript si legge sotto.
    expect(start).toBeGreaterThan(html.indexOf('Questo browser non riesce'))
  })

  it('su /entra non c’è per chi è già dentro, né quando non entra nessuno', async () => {
    for (const [cookie, vars] of [
      [await enterWith(), {}],
      [undefined, { SESSION_SECRET: '' }],
    ] as const) {
      const { html } = await requestMembersPage('/entra', cookie, { vars })
      expect(html).not.toContain('action="/nuovo-link"')
    }
  })

  it('«Questo link non funziona più» ha il modulo, al posto di «Scrivi alla segreteria», e lo script', async () => {
    const { res, html } = await requestMembersPage('/entra', undefined, { form: { t: LINK_KEYS.retired } })
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain(
      'Succede quando un link è vecchio o è stato ritirato. Usa l’ultima mail che hai ricevuto, oppure chiedine uno nuovo qui sotto.',
    )
    expect(html.match(/action="\/nuovo-link"/g)).toHaveLength(1)
    expect(html).not.toContain('Scrivi alla segreteria')
    expect(html).toContain('<script src="/static/entra.js"></script>')
  })
})
