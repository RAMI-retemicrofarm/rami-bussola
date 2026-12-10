// Le letture dell'archivio (KV) sulle pagine dei soci che rispondono senza un link valido (T9c). Sul piano gratuito
// di Cloudflare le letture (100.000 al giorno) e le richieste alle Functions (100.000) sono di tutto l'account: con al
// più una lettura per visita, chi inonda queste pagine non finisce le letture prima delle richieste, che servono anche
// alla Riservata. Le prove contano le chiavi lette da un archivio finto.
import { ENTRY_KEY, LINKS_KEY, SITE_KEY } from '@bussola/condiviso'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DOOR_VARS,
  enterWith,
  LINK_KEYS,
  memoryKvNamespace,
  requestMembersPage,
  setCookieOf,
  type PageData,
} from './testing.ts'

beforeEach(() => {
  // La porta finta: «Mandami un nuovo link» la chiama dopo la risposta.
  vi.stubGlobal('fetch', async () => Response.json({ ok: true }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Una pagina dei soci con un archivio finto che conta le letture: le chiavi lette, in ordine alfabetico. */
async function reads(path: string, data: PageData = {}, cookie?: string) {
  const kv = memoryKvNamespace()
  const get = vi.spyOn(kv, 'get')
  const { res, html } = await requestMembersPage(path, cookie, data, kv)
  return { res, html, keys: get.mock.calls.map(([key]) => String(key)).sort() }
}

describe('/entra legge solo ciò che le serve', () => {
  it('una visita legge solo l’elenco degli ingressi, che dice se entra qualcuno', async () => {
    const { res, keys } = await reads('/entra')
    expect(res.status).toBe(200)
    expect(keys).toEqual([ENTRY_KEY])
  })

  it('cento visite leggono cento volte gli ingressi, e mai il sito', async () => {
    const kv = memoryKvNamespace()
    const get = vi.spyOn(kv, 'get')
    for (let n = 0; n < 100; n++) await requestMembersPage('/entra', undefined, {}, kv)
    expect(get).toHaveBeenCalledTimes(100)
    expect(new Set(get.mock.calls.map(([key]) => key))).toEqual(new Set([ENTRY_KEY]))
  })

  it('chi è già dentro legge gli ingressi una volta', async () => {
    const cookie = await enterWith()
    const { html, keys } = await reads('/entra', {}, cookie)
    expect(html).toContain('Sei già dentro')
    expect(keys).toEqual([ENTRY_KEY])
  })

  it('quando non entra nessuno legge anche il sito, per il tasto della segreteria', async () => {
    const { html, keys } = await reads('/entra', { entry: null })
    expect(html).toContain('Scrivi alla segreteria')
    expect(keys).toEqual([ENTRY_KEY, SITE_KEY].sort())
  })

  it('senza il segreto dei cookie non entra nessuno: non legge gli ingressi, solo il sito per il tasto', async () => {
    const { html, keys } = await reads('/entra', { vars: { SESSION_SECRET: '' } })
    expect(html).toContain('Scrivi alla segreteria')
    expect(keys).toEqual([SITE_KEY])
  })
})

describe('POST /entra legge solo ciò che le serve', () => {
  it.each(['', 'ciao', 'f'.repeat(31), 'F'.repeat(32), `${'0'.repeat(30)}0g`])(
    'una chiave senza la forma di un link («%s») non legge niente, e ha la risposta di un link che non apre',
    async (t) => {
      const { res, html, keys } = await reads('/entra', { form: { t } })
      expect(res.status).toBe(403)
      expect(html).toContain('<h1>Questo link non funziona più</h1>')
      expect(keys).toEqual([])
    },
  )

  it('senza la chiave non legge niente', async () => {
    const { res, keys } = await reads('/entra', { form: {} })
    expect(res.status).toBe(403)
    expect(keys).toEqual([])
  })

  it('una chiave della forma giusta legge ingressi e impronte, la sbagliata come la giusta', async () => {
    const wrong = await reads('/entra', { form: { t: 'f'.repeat(32) } })
    const right = await reads('/entra', { form: { t: LINK_KEYS.member } })
    expect([wrong.res.status, right.res.status]).toEqual([403, 303])
    expect(wrong.keys).toEqual([ENTRY_KEY, LINKS_KEY].sort())
    expect(right.keys).toEqual(wrong.keys)
  })

  it('la quota che non risulta legge anche il sito, per come si paga', async () => {
    const { html, keys } = await reads('/entra', { form: { t: LINK_KEYS.lapsed } })
    expect(html).toContain('La tua quota non risulta')
    expect(keys).toEqual([ENTRY_KEY, LINKS_KEY, SITE_KEY].sort())
  })

  it('«Riprova fra poco» legge anche il sito, per il tasto della segreteria', async () => {
    const { res, keys } = await reads('/entra', { form: { t: LINK_KEYS.member }, links: null })
    expect(res.status).toBe(503)
    expect(keys).toEqual([ENTRY_KEY, LINKS_KEY, SITE_KEY].sort())
    // Senza il segreto dei cookie non entra nessuno: gli ingressi e le impronte non servono.
    const secretless = await reads('/entra', { form: { t: LINK_KEYS.member }, vars: { SESSION_SECRET: '' } })
    expect(secretless.res.status).toBe(503)
    expect(secretless.keys).toEqual([SITE_KEY])
  })
})

describe('le altre pagine senza un link', () => {
  it.each(['/nuovo-link', '/robots.txt', '/privacy'])('GET %s non legge niente', async (path) => {
    const { res, keys } = await reads(path)
    expect(res.status).toBe(200)
    expect(keys).toEqual([])
  })

  it('«Esci» non legge niente', async () => {
    const { res, keys } = await reads('/esci', { form: {} })
    expect(res.status).toBe(303)
    expect(keys).toEqual([])
  })

  it('«Mandami un nuovo link» legge il sito solo quando la pagina mostra il tasto della segreteria', async () => {
    const ask = (email: string, data: PageData = { vars: DOOR_VARS }, cookie?: string) =>
      reads('/nuovo-link', { form: { email }, ...data }, cookie)
    expect((await ask('senza-chiocciola')).keys).toEqual([])
    // Senza la porta configurata: «Non siamo riusciti a mandare la richiesta», col tasto.
    expect((await ask('uno@example.org', {})).keys).toEqual([SITE_KEY])
    let cookie: string | undefined
    for (const email of ['uno@example.org', 'due@example.org', 'tre@example.org']) {
      const sent = await ask(email, undefined, cookie)
      expect(sent.keys).toEqual([SITE_KEY])
      cookie = setCookieOf(sent.res).pair
    }
    // La quarta dallo stesso browser: «Aspetta 10 minuti», senza il tasto.
    const waiting = await ask('quattro@example.org', undefined, cookie)
    expect(waiting.res.status).toBe(429)
    expect(waiting.keys).toEqual([])
  })

  it('una POST da un altro sito legge solo il sito, per il tasto della segreteria', async () => {
    const { res, keys } = await reads('/entra', {
      form: { t: LINK_KEYS.member },
      headers: { Origin: 'https://example.org' },
    })
    expect(res.status).toBe(403)
    expect(keys).toEqual([SITE_KEY])
  })
})
