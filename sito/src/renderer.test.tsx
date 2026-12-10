import { describe, expect, it } from 'vitest'
import { EMAILS, enterWith, requestMembersPage, requestPage } from './testing.ts'

/** Ciò che sta fra l'apertura e la chiusura dell'header della pagina. */
const header = (html: string) => html.match(/<body>\s*<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? ''

describe('la cornice delle pagine', () => {
  // Chi si muove fra i landmark con lo screen reader deve incontrare l'avviso di dove si trova: fuori da ogni
  // landmark non lo trova (la regola «region» di axe).
  it.each(['/riservata', '/riservata/impegni/IMP-0001'])(
    'su %s la fascia «Solo Direttivo, Coordinamento e segreteria» sta nell’header',
    async (path) => {
      const { html } = await requestPage(path, EMAILS.board)
      expect(header(html)).toContain('Solo Direttivo, Coordinamento e segreteria')
    },
  )

  it('fuori dalla Riservata l’header ha solo il marchio', async () => {
    const { html } = await requestPage('/cantieri', EMAILS.board)
    expect(header(html)).toContain('Bussola')
    expect(html).not.toContain('Solo Direttivo, Coordinamento e segreteria')
  })
})

// TB: per la beta, in testa a ogni pagina, un tocco per dire com'è andata. L'indirizzo del Modulo dei riscontri sta
// nella variabile BETA_FEEDBACK_URL di wrangler.jsonc; alla consegna si svuota, e la fascia se ne va.
describe('la fascia «Versione di prova · Dicci com’è andata»', () => {
  const FORM = 'https://forms.gle/Prova123'
  const LINK = `<a href="${FORM}">Dicci com’è andata</a>`
  const withForm = (path: string, email: string = EMAILS.board, url = FORM) =>
    requestPage(path, email, { vars: { BETA_FEEDBACK_URL: url } })

  it.each([
    '/',
    '/cantieri',
    '/gruppi',
    '/gruppi/GDL-orti',
    '/link',
    '/primo-giorno',
    '/cerca?q=orti',
    '/riservata',
    '/riservata/impegni/IMP-0001',
    '/io',
    '/privacy',
    '/gruppi/non-esiste',
  ])('con la variabile piena, %s ha la fascia nell’header, col link al Modulo', async (path) => {
    const { html } = await withForm(path)
    const top = header(html)
    expect(top).toContain('Versione di prova')
    expect(top).toContain(LINK)
    // Una sola, e dentro l'header: fuori da ogni landmark chi usa lo screen reader non la incontra.
    expect(html.split('Versione di prova')).toHaveLength(2)
  })

  it('sta fra il marchio e la fascia della Riservata', async () => {
    const top = header((await withForm('/riservata')).html)
    const at = (words: string) => top.indexOf(words)
    expect(at('marchio')).toBeGreaterThanOrEqual(0)
    expect(at('Versione di prova')).toBeGreaterThan(at('marchio'))
    expect(at('Solo Direttivo')).toBeGreaterThan(at('Versione di prova'))
  })

  it('c’è anche per chi legge «Non puoi entrare»: può dire che non è riuscito', async () => {
    const { res, html } = await withForm('/', EMAILS.outsider)
    expect(res.status).toBe(403)
    expect(header(html)).toContain(LINK)
  })

  it('con la variabile vuota la fascia non c’è', async () => {
    for (const url of ['', '   '])
      expect((await withForm('/cantieri', EMAILS.board, url)).html).not.toContain('Versione di prova')
    expect((await requestPage('/cantieri', EMAILS.board)).html).not.toContain('Versione di prova')
  })

  it.each([
    'https://example.org/modulo',
    'http://forms.gle/Prova123',
    'https://forms.gle.example.org/Prova123',
    'https://docs.google.com/document/d/abc/edit',
    'javascript:alert(1)',
  ])('con «%s», che non è un Modulo Google, la fascia non c’è', async (url) => {
    const { res, html } = await withForm('/cantieri', EMAILS.board, url)
    expect(res.status).toBe(200)
    expect(html).not.toContain('Versione di prova')
    expect(html).not.toContain(url)
  })

  // T9: sugli indirizzi dei soci la fascia la vede solo il socio entrato. Su /entra e sulle pagine d'errore no: chi
  // non è dentro non ha ancora niente da raccontare, e /entra la aprono anche le anteprime delle chat.
  it.each(['/', '/cantieri', '/gruppi', '/gruppi/GDL-orti', '/link', '/primo-giorno', '/cerca?q=orti', '/io'])(
    'sull’indirizzo dei soci, al socio entrato %s mostra la fascia',
    async (path) => {
      const { res, html } = await requestMembersPage(path, await enterWith(), { vars: { BETA_FEEDBACK_URL: FORM } })
      expect(res.status).toBe(200)
      expect(header(html)).toContain(LINK)
      expect(html.split('Versione di prova')).toHaveLength(2)
    },
  )

  it.each(['/entra', '/privacy'])(
    'sull’indirizzo dei soci, %s non ha la fascia, neanche per chi è entrato',
    async (path) => {
      for (const cookie of [undefined, await enterWith()]) {
        const { res, html } = await requestMembersPage(path, cookie, { vars: { BETA_FEEDBACK_URL: FORM } })
        expect(res.status).toBe(200)
        expect(html).not.toContain('Versione di prova')
        expect(html).not.toContain(FORM)
      }
    },
  )

  it('sull’indirizzo dei soci, con la variabile vuota la fascia non c’è neanche per chi è entrato', async () => {
    expect((await requestMembersPage('/', await enterWith())).html).not.toContain('Versione di prova')
  })
})

describe('il titolo delle pagine', () => {
  it('ha il nome della pagina e «Bussola»', async () => {
    expect((await requestPage('/cantieri', EMAILS.board)).html).toContain('<title>Cantieri · Bussola</title>')
    expect((await requestPage('/', EMAILS.board)).html).toContain('<title>Bussola · RAMI</title>')
  })

  it('un nome che dice già «Bussola» resta com’è', async () => {
    expect((await requestMembersPage('/entra')).html).toContain('<title>Entra nella Bussola</title>')
  })
})
