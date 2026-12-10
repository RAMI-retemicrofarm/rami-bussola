import { describe, expect, it } from 'vitest'
import { EMAILS, enterWith, requestMembersPage, requestPage, reservedFixture, visibleText } from './testing.ts'

// Le pagine di T7, dietro Access come il resto di pages.dev. I rifiuti del JWT di Access stanno in access.test.ts, le
// intestazioni in security.test.ts, le pagine una per una nei loro test.
const PAGES = ['/', '/cantieri', '/gruppi', '/gruppi/GDL-orti', '/link', '/primo-giorno', '/cerca?q=orti', '/riservata']

/** Una mail, o nove cifre di fila con al più due spazi, punti o trattini fra l'una e l'altra: un telefono. */
const EMAIL = /[^\s@<>"'=/]+@[^\s@<>"']+\.[a-z]{2,}/i
const PHONE = /\d(?:[\s.\-/()]{0,2}\d){8,}/

describe('le pagine', () => {
  it.each(PAGES)('%s si apre, ed è tutta nell’HTML: niente JavaScript', async (path) => {
    const { res, html } = await requestPage(path, EMAILS.board)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).not.toMatch(/<script/i)
  })

  it.each(PAGES)('%s non mostra mail né telefoni', async (path) => {
    for (const email of [EMAILS.board, EMAILS.rep]) {
      const { html } = await requestPage(path, email)
      // Il testo che si legge: i disegni delle icone hanno cifre, e i link le hanno negli id.
      const text = visibleText(html)
      expect(text).not.toMatch(EMAIL)
      expect(text).not.toMatch(PHONE)
      expect(html).not.toMatch(/href="(?:mailto|tel):/)
    }
  })

  it('chi non sta in «Persone della Riservata» trova il rifiuto anche sulle pagine nuove', async () => {
    for (const path of ['/', '/gruppi', '/link', '/primo-giorno', '/cerca?q=orti']) {
      const { res, html } = await requestPage(path, EMAILS.outsider)
      expect(res.status).toBe(403)
      expect(html).not.toContain('Orti e Suoli')
    }
  })
})

describe('la barra', () => {
  /** Le voci della barra, coi loro indirizzi. */
  const bar = (html: string) =>
    [...(html.match(/<nav class="barra"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1])

  it('ha Home, Cantieri, Gruppi, Impegni, Io e, per ultima e per chi ha un ruolo, Riservata', async () => {
    expect(bar((await requestPage('/', EMAILS.board)).html)).toEqual([
      '/',
      '/cantieri',
      '/gruppi',
      '/impegni',
      '/io',
      '/riservata',
    ])
  })

  it('ogni voce porta a una pagina che esiste', async () => {
    for (const href of bar((await requestPage('/', EMAILS.rep)).html))
      expect([href, (await requestPage(href ?? '', EMAILS.rep)).res.status]).toEqual([href, 200])
  })

  it('«Riservata» la vede solo chi ha un ruolo: chi non ne ha non entra, e non ha la barra', async () => {
    const snapshot = reservedFixture()
    const people = snapshot.people.map((person) => ({ ...person, roles: [] }))
    const { res, html } = await requestPage('/', EMAILS.board, { reserved: { ...snapshot, people } })
    expect(res.status).toBe(403)
    expect(bar(html)).toEqual([])
  })

  it('sulla pagina che non c’è non segna nessuna voce', async () => {
    const { html } = await requestPage('/qualunque', EMAILS.board)
    expect(bar(html)).toEqual(['/', '/cantieri', '/gruppi', '/impegni', '/io', '/riservata'])
    expect(html).not.toContain('aria-current')
    expect(html.match(/<nav class="barra"[\s\S]*?<\/nav>/)?.[0]).not.toContain('class="on"')
  })

  it('segna la voce della pagina, anche sulla pagina di un gruppo', async () => {
    expect((await requestPage('/', EMAILS.board)).html).toMatch(/<a[^>]*href="\/"[^>]*aria-current="page"/)
    expect((await requestPage('/gruppi/GDL-orti', EMAILS.board)).html).toMatch(
      /<a[^>]*href="\/gruppi"[^>]*aria-current="page"/,
    )
  })
})

// TSb: un indirizzo che non esiste ha una pagina della Bussola, non il «404 Not Found» nudo di Hono.
describe('la pagina che non c’è', () => {
  const TITLE = '<h1>Questa pagina non c’è</h1>'
  const LINE = '<p class="sub">Forse il link è vecchio, o è stato copiato a metà.</p>'
  const HOME = '<a class="btn" href="/">Vai alla Home</a>'
  const barOf = (html: string) =>
    [...(html.match(/<nav class="barra"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1])

  /** La pagina: 404, il titolo, la riga, «Vai alla Home» come solo tasto, pieno, e nessuna voce della barra scelta. */
  const expectNotFoundPage = (res: Response, html: string) => {
    expect(res.status).toBe(404)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toContain('<title>Pagina non trovata · Bussola</title>')
    expect(html).toContain(`<div class="momento">${TITLE}${LINE}${HOME}</div>`)
    expect(html.match(/class="btn[ "]/g)).toEqual(['class="btn"'])
    expect(html).not.toContain('aria-current')
    expect(html).not.toContain('Not Found')
  }

  it.each(['/qualunque', '/gruppi/GDL-orti/altro', '/riservata/qualunque', '/static-non-c-e.css'])(
    'dietro Access, a chi è nelle Persone: %s risponde con la pagina e la barra',
    async (path) => {
      const { res, html } = await requestPage(path, EMAILS.board)
      expectNotFoundPage(res, html)
      expect(barOf(html)).toEqual(['/', '/cantieri', '/gruppi', '/impegni', '/io', '/riservata'])
    },
  )

  it('dietro Access, anche una POST a un indirizzo che non c’è', async () => {
    const { res, html } = await requestPage('/qualunque', EMAILS.board, { form: { a: 'b' } })
    expectNotFoundPage(res, html)
  })

  it('dietro Access, chi non è nelle Persone ha ancora «Non puoi entrare», col 403', async () => {
    const { res, html } = await requestPage('/qualunque', EMAILS.outsider)
    expect(res.status).toBe(403)
    expect(html).toContain('<h1>Non puoi entrare</h1>')
    expect(html).not.toContain('Questa pagina non c’è')
  })

  it.each([
    ['GET /entra', '/entra', {}],
    ['POST /entra', '/entra', { form: { t: 'f'.repeat(32) } }],
    ['GET /nuovo-link', '/nuovo-link', {}],
    ['POST /nuovo-link', '/nuovo-link', { form: { email: 'socia@example.org' } }],
    ['GET /esci', '/esci', {}],
    ['POST /esci', '/esci', { form: {} }],
  ])('dietro Access %s risponde con la pagina che non c’è, senza inviti a entrare', async (_, path, data) => {
    const { res, html } = await requestPage(path, EMAILS.board, data)
    expectNotFoundPage(res, html)
    const text = visibleText(html)
    expect(text).not.toContain('Entra nella Bussola')
    expect(text).not.toContain('Mandami un nuovo link')
    expect(html).not.toContain('<form')
    expect(html).not.toContain('href="/entra"')
    expect(html).not.toContain('/static/entra.js')
    expect(res.headers.getSetCookie()).toEqual([])
  })

  it('sul dominio dei soci, a chi è entrato: 404, la pagina e la barra dei soci', async () => {
    const { res, html } = await requestMembersPage('/qualunque', await enterWith())
    expectNotFoundPage(res, html)
    expect(barOf(html)).toEqual(['/', '/cantieri', '/gruppi', '/impegni', '/io'])
  })

  it('sul dominio dei soci, a chi non è entrato, un indirizzo che non c’è porta ancora a /entra', async () => {
    const { res, html } = await requestMembersPage('/qualunque')
    expect([res.status, res.headers.get('Location')]).toEqual([302, '/entra'])
    expect(html).toBe('')
  })
})
