import { RESERVED_KEY } from '@bussola/condiviso'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import app from './index.tsx'
import { PRIVACY_CONFIRMED, PRIVACY_VERSION, PrivacyPage } from './privacy.tsx'
import { accessJwt, EMAILS, reservedFixture, testEnv, useAccessKeys, visibleText } from './testing.ts'

beforeAll(useAccessKeys)
afterAll(() => {
  vi.unstubAllGlobals()
})

const MEMBERS = 'https://bussola.retemicrofarm.it'
const DRAFT = 'Bozza: il testo aspetta la conferma del segretario.'

/** Le otto parti dell'informativa, nell'ordine della pagina: l'`id` e il titolo com'è scritto. */
const PARTS = [
  ['chi', 'Chi tratta i tuoi dati'],
  ['dati', 'Quali dati e perché'],
  ['base', 'Su cosa si basa'],
  ['dove', 'Dove stanno'],
  ['cookie', 'Cookie e memoria del telefono'],
  ['tempi', 'Quanto li teniamo'],
  ['diritti', 'I tuoi diritti'],
  ['gennaio', 'Da gennaio, per i soci'],
]

/** Il «Torna all’indice» dopo ogni parte, come lo scrive la pagina. */
const BACK = '<a class="torna" href="#indice"><span aria-hidden="true">↑ </span>Torna all’indice</a>'

/** Le voci dell'indice in cima: l'`id` a cui saltano e il nome. */
const indexOf = (html: string) => {
  const nav = html.match(/<nav [^>]*id="indice"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? ''
  return [...nav.matchAll(/<li><a href="#([^"]+)">([^<]+)<\/a><\/li>/g)].map((m) => [m[1], m[2]])
}

/** I titoli delle parti, col loro `id`. */
const partsOf = (html: string) => [...html.matchAll(/<h2 id="([^"]+)">([^<]+)<\/h2>/g)].map((m) => [m[1], m[2]])

/** Ogni parte, dal suo titolo al titolo dopo; l'ultima fino alla fine del contenuto. */
const partSections = (html: string) => {
  const main = html.match(/<main[^>]*>([\s\S]*)<\/main>/)?.[1] ?? html
  return main.split(/(?=<h2[ >])/).slice(1)
}

/**
 * Il testo che si legge, senza ciò che TSb aggiunge (l'indice e i «Torna all’indice»), senza la lista di tre salti
 * che c'era prima, la riga della bozza e la data della versione, che cambia col testo.
 */
const confirmedText = (html: string) =>
  visibleText(
    html
      .replace(/<nav [\s\S]*?<\/nav>/g, '')
      .replace(/<a class="torna"[\s\S]*?<\/a>/g, '')
      .replace(/<p class="bozza">[\s\S]*?<\/p>/g, '')
      .replace(/<p class="piccolo">Versione del [^<]*<\/p>/g, ''),
  ).trim()

const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

/**
 * L'impronta del testo confermato dal segretario il 25/11/2026, presa da `confirmedText` sulla pagina di `d9b360e`,
 * prima di TSb. Se cambia, il testo torna da lui.
 */
const CONFIRMED_TEXT_SHA256 = '1a590d01234ef459483c98a85ac679031c61bf4adac4586f72f3d58a51ab4459'

/** Un KV che conta le letture: sul dominio dei soci non se ne fa nessuna. */
function watchedEnv() {
  const env = testEnv({ [RESERVED_KEY]: reservedFixture() })
  const get = vi.spyOn(env.BUSSOLA, 'get')
  return { env, get }
}

const request = (url: string, headers: Record<string, string> = {}) => {
  const { env, get } = watchedEnv()
  return { res: app.request(url, { headers }, env), get }
}

describe('il dominio dei soci, senza Access', () => {
  it('/privacy risponde a chiunque, senza JWT, con l’informativa', async () => {
    const { res, get } = request(`${MEMBERS}/privacy`)
    const response = await res
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('<h1>Come usiamo i dati</h1>')
    expect(html).toContain('Rete Agroecologica Microfarm Italia APS')
    expect(html).toContain('segreteria@retemicrofarm.it')
    expect(get).not.toHaveBeenCalled()
  })

  it('/privacy non ha la barra e ha una cache pubblica breve', async () => {
    const response = await request(`${MEMBERS}/privacy`).res
    expect(await response.text()).not.toContain('class="barra"')
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
  })

  // Da T9 il dominio dei soci ha l'entrata col link personale (entra.test.tsx): la pagina «apre a gennaio» non c'è più.
  for (const path of ['/', '/cantieri', '/qualunque', '/privacy/altro'])
    it(`${path}, a chi non è entrato, non dà niente: porta a /entra, senza leggere il KV`, async () => {
      const { res, get } = request(`${MEMBERS}${path}`)
      const response = await res
      expect(response.status).toBe(302)
      expect(response.headers.get('Location')).toBe('/entra')
      expect(await response.text()).toBe('')
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(get).not.toHaveBeenCalled()
    })

  // Le frasi che il segretario conferma: se cambiano, il testo torna da lui.
  it('l’informativa nomina Cloudflare Access, i registri di 24 ore e il legittimo interesse per chi non è socio', async () => {
    const html = await (await request(`${MEMBERS}/privacy`).res).text()
    expect(html).toContain('<b>Cloudflare Access</b> fa entrare nella Riservata')
    expect(html).toContain('Conserva per 24 ore i registri degli accessi')
    expect(html).toContain('<li>I registri degli accessi di Cloudflare Access: 24 ore.</li>')
    expect(html).toMatch(/rappresentanti dei GdL che non sono soci, il legittimo interesse di RAMI/)
  })

  it('l’informativa nomina ciò che chiede il Modulo dei cantieri: il nome di chi aggiorna e ciò che scrive', async () => {
    const html = (await (await request(`${MEMBERS}/privacy`).res).text()).replace(/\s+/g, ' ')
    expect(html).toContain('Se aggiorni un cantiere dal Modulo')
    expect(html).toMatch(/il tuo nome e ciò che scrivi, per sapere chi ha fatto l’aggiornamento/)
  })

  it('l’informativa nomina ciò che chiede il Modulo degli impegni a chi propone, e che nome e mail restano su Google', async () => {
    const html = (await (await request(`${MEMBERS}/privacy`).res).text()).replace(/\s+/g, ' ')
    expect(html).toContain(
      'Se proponi un impegno dal Modulo, il tuo nome e cognome, il numero di socio e la mail, per sapere chi l’ha ' +
        'proposto e scriverti sulla scheda.',
    )
    expect(html).toContain(
      'Nome, cognome e mail restano nel Foglio della Bussola, su Google, che leggono la segreteria e chi cura la ' +
        'Bussola: non vanno sul sito né nella Riservata.',
    )
    expect(html).toContain(
      '<li>Nome, cognome e mail di chi propone un impegno: 2 anni dalla proposta, come le risposte ai Moduli.</li>',
    )
  })

  it('l’informativa dice che i Fogli sono dell’account della Bussola, non della segreteria (ADR 0004)', async () => {
    const html = (await (await request(`${MEMBERS}/privacy`).res).text()).replace(/\s+/g, ' ')
    expect(html).toContain('l’anagrafica, le quote e i pagamenti, in un Foglio dell’account della Bussola.')
    expect(html).not.toContain('account della segreteria')
  })

  it('l’informativa dice che Google e Cloudflare sono società degli Stati Uniti, e su cosa si basa il trasferimento', async () => {
    const html = (await (await request(`${MEMBERS}/privacy`).res).text()).replace(/\s+/g, ' ')
    expect(html).toContain('Google e Cloudflare sono società degli Stati Uniti')
    expect(html).toContain('Data Privacy Framework')
    expect(html).toContain('clausole contrattuali standard')
  })

  it('ha in cima l’indice delle otto parti, nell’ordine della pagina, ognuna verso il suo titolo', async () => {
    const html = await (await request(`${MEMBERS}/privacy`).res).text()
    expect(indexOf(html)).toEqual(PARTS)
    expect(partsOf(html)).toEqual(PARTS)
    // Nessun titolo di parte senza il suo `id`: le otto sono tutte, e tutte nell'indice.
    expect(html.match(/<h2[ >]/g)).toHaveLength(PARTS.length)
    expect(html).toMatch(/<nav class="salti indice" id="indice" aria-labelledby="indice-titolo">/)
    expect(html).toContain('<p class="gruppo" id="indice-titolo">In questa pagina · 8</p>')
    expect(html.indexOf('<h1>')).toBeLessThan(html.indexOf('id="indice"'))
    expect(html.indexOf('id="indice"')).toBeLessThan(html.indexOf('<h2'))
    // Una sola lista di salti: quella di tre voci di prima non resta accanto all'indice.
    expect(html.match(/<nav /g)).toHaveLength(1)
  })

  it('dopo ogni parte, per ultimo, «Torna all’indice»: otto in tutto', async () => {
    const html = await (await request(`${MEMBERS}/privacy`).res).text()
    expect(html.match(new RegExp(BACK, 'g'))).toHaveLength(PARTS.length)
    for (const part of partSections(html)) {
      expect(part.match(new RegExp(BACK, 'g'))).toHaveLength(1)
      expect(part.trimEnd()).toMatch(new RegExp(`${BACK}$`))
    }
  })

  it('il testo dell’informativa, fuori dall’indice e dai «Torna all’indice», è quello confermato dal segretario', async () => {
    expect(await sha256(confirmedText((<PrivacyPage />).toString()))).toBe(CONFIRMED_TEXT_SHA256)
  })

  it('/riservata rimanda ancora a pages.dev', async () => {
    const response = await request(`${MEMBERS}/riservata`).res
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('https://rami-bussola.pages.dev/riservata')
  })

  it('robots.txt chiude ancora tutto', async () => {
    const response = await request(`${MEMBERS}/robots.txt`).res
    expect(await response.text()).toBe('User-agent: *\nDisallow: /\n')
  })
})

describe('su pages.dev /privacy sta dietro Access, come il resto', () => {
  it('senza JWT dà 403', async () => {
    const response = await request('https://rami-bussola.pages.dev/privacy').res
    expect(response.status).toBe(403)
  })

  it('con un JWT valido mostra l’informativa', async () => {
    const response = await request('https://rami-bussola.pages.dev/privacy', {
      'Cf-Access-Jwt-Assertion': await accessJwt(),
    }).res
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('<h1>Come usiamo i dati</h1>')
    // Con la barra l'indice e i «Torna all’indice» sono gli stessi che senza.
    expect(html).toContain('class="barra"')
    expect(indexOf(html)).toEqual(PARTS)
    expect(partsOf(html)).toEqual(PARTS)
    expect(html.match(new RegExp(BACK, 'g'))).toHaveLength(PARTS.length)
  })
})

describe('l’host di prova delle E2E', () => {
  const asMembers = { 'X-Bussola-Prova-Host': 'bussola.retemicrofarm.it' }

  it('da localhost fa trattare la richiesta come del dominio dei soci', async () => {
    const { res, get } = request('http://localhost:8788/cantieri', asMembers)
    const response = await res
    expect([response.status, response.headers.get('Location')]).toEqual([302, '/entra'])
    expect(get).not.toHaveBeenCalled()
  })

  it('da localhost vale anche per il rimando della Riservata', async () => {
    const response = await request('http://localhost:8788/riservata', asMembers).res
    expect(response.status).toBe(302)
  })

  it('su pages.dev non conta: senza JWT si rifiuta', async () => {
    for (const path of ['/', '/privacy', '/cantieri']) {
      const response = await request(`https://rami-bussola.pages.dev${path}`, asMembers).res
      expect(response.status).toBe(403)
      expect(await response.text()).toBe('Accesso negato.')
    }
  })

  it('sul dominio dei soci non lo si può spegnere', async () => {
    const response = await request(`${MEMBERS}/cantieri`, {
      'X-Bussola-Prova-Host': 'rami-bussola.pages.dev',
      'X-Bussola-Prova-Mail': EMAILS.board,
    }).res
    expect([response.status, response.headers.get('Location')]).toEqual([302, '/entra'])
  })

  it('senza l’intestazione, localhost resta com’era', async () => {
    const { res, get } = request('http://localhost:8788/cantieri', { 'X-Bussola-Prova-Mail': EMAILS.board })
    expect(await (await res).text()).toContain('<h1>Cantieri</h1>')
    // La spia conta davvero le letture: qui il KV si legge.
    expect(get).toHaveBeenCalled()
  })
})

// Il segretario ha confermato il testo il 25/11/2026, e il titolare il 29/11 ha scelto di togliere la scritta.
describe('l’informativa confermata', () => {
  it('non ha più la scritta «Bozza»: la versione è una data vera, e la pagina la dice', async () => {
    const html = await (await request(`${MEMBERS}/privacy`).res).text()
    expect(PRIVACY_CONFIRMED).toBe(true)
    expect(html).not.toContain('Bozza')
    expect(html).not.toContain('class="bozza"')
    expect(PRIVACY_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // Non prima del sì del segretario: la versione cambia col testo confermato.
    expect(PRIVACY_VERSION >= '2026-11-25').toBe(true)
    const day = new Intl.DateTimeFormat('it-IT', { dateStyle: 'long', timeZone: 'UTC' }).format(
      new Date(`${PRIVACY_VERSION}T00:00:00Z`),
    )
    expect(html).toContain(`<p class="piccolo">Versione del ${day}.</p>`)
  })

  it('se un testo nuovo tornasse da confermare, la riga della bozza torna in cima, prima del testo', () => {
    const html = (<PrivacyPage confirmed={false} />).toString()
    expect(html).toContain(DRAFT)
    expect(html.indexOf(DRAFT)).toBeLessThan(html.indexOf('<h2'))
  })

  it('confermata, la riga non c’è e resta la data della versione', () => {
    const html = (<PrivacyPage confirmed version="2026-11-02" />).toString()
    expect(html).not.toContain(DRAFT)
    expect(html).toContain('Versione del 2 novembre 2026.')
  })
})
