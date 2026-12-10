// Le letture dell'archivio (KV) della bacheca e di «Voglio partecipare» sulle pagine dei soci (T10), col criterio di
// T9c (entra-letture.test.tsx): ogni pagina legge solo ciò che mostra. Chi è entrato legge già l'elenco degli
// ingressi, che dice se la sessione vale; un id senza la forma giusta si ferma lì, senza il sito e senza la porta.
// Le prove contano le chiavi delle istantanee lette da un archivio finto; quelle del conto dell'uso (O5) restano
// fuori, e la visita di prima le ha già scritte.
import { ENTRY_KEY, SITE_KEY } from '@bussola/condiviso'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DOOR_VARS,
  enterWith,
  memoryKvNamespace,
  requestMembersPage,
  siteWithCommitments,
  type PageData,
} from './testing.ts'

let calls: string[]

beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    calls.push(String(init?.body))
    return Response.json({ ok: true, outcome: 'done' })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Le istantanee lette da una pagina dei soci, per il socio 101, dopo una prima visita che ha già contato l'uso. */
async function reads(path: string, data: PageData = {}) {
  const cookie = await enterWith()
  const kv = memoryKvNamespace()
  const page = { site: siteWithCommitments(), vars: DOOR_VARS }
  await requestMembersPage('/io', cookie, page, kv)
  const get = vi.spyOn(kv, 'get')
  const { res } = await requestMembersPage(path, cookie, { ...page, ...data }, kv)
  const keys = get.mock.calls.map(([key]) => String(key)).filter((key) => key.startsWith('v1/'))
  return { res, keys: keys.sort() }
}

const SESSION_AND_SITE = [ENTRY_KEY, SITE_KEY].sort()

describe('la bacheca legge solo ciò che le serve', () => {
  it.each(['/impegni', '/impegni?filtro=miei', '/impegni/IMP-0006', '/impegni/IMP-0006/candidati'])(
    '%s legge la sessione e il sito',
    async (path) => {
      const { res, keys } = await reads(path)
      expect(res.status).toBe(200)
      expect(keys).toEqual(SESSION_AND_SITE)
    },
  )

  it.each(['/impegni/nonimpegno', '/impegni/IMP-', '/impegni/nonimpegno/candidati'])(
    'un id senza la forma di un impegno (%s) non legge il sito',
    async (path) => {
      const { res, keys } = await reads(path)
      expect(res.status).toBe(404)
      expect(keys).toEqual([ENTRY_KEY])
    },
  )
})

describe('le due POST leggono solo ciò che le serve', () => {
  it('«Mi candido» con un id malformato non legge il sito e non chiama la porta', async () => {
    const { res, keys } = await reads('/impegni/nonimpegno/candidati', { form: { letto: 'si' } })
    expect(res.status).toBe(404)
    expect(keys).toEqual([ENTRY_KEY])
    expect(calls).toEqual([])
  })

  it('«Mi candido» per un impegno che non è nel sito legge la sessione e il sito, e non chiama la porta', async () => {
    const { res, keys } = await reads('/impegni/IMP-0099/candidati', { form: { letto: 'si' } })
    expect(res.status).toBe(403)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toEqual([])
  })

  it('«Mi candido» senza spunta legge il sito, per rileggere la scheda, e non chiama la porta', async () => {
    const { res, keys } = await reads('/impegni/IMP-0006/candidati', { form: {} })
    expect(res.status).toBe(400)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toEqual([])
  })

  it('«Mi candido» con la spunta legge la sessione e il sito, e chiama la porta una volta', async () => {
    const { res, keys } = await reads('/impegni/IMP-0006/candidati', { form: { letto: 'si' } })
    expect(res.status).toBe(200)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toHaveLength(1)
  })

  it('«Voglio partecipare» con un id malformato non legge il sito e non chiama la porta', async () => {
    const { res, keys } = await reads('/gruppi/GDL%20orti/partecipa', { form: { consenso: 'si' } })
    expect(res.status).toBe(404)
    expect(keys).toEqual([ENTRY_KEY])
    expect(calls).toEqual([])
  })

  it('«Voglio partecipare» per un gruppo che non è nel sito legge la sessione e il sito, e non chiama la porta', async () => {
    const { res, keys } = await reads('/gruppi/GDL-nessuno/partecipa', { form: { consenso: 'si' } })
    expect(res.status).toBe(403)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toEqual([])
  })

  it('«Voglio partecipare» senza spunta legge il sito, e non chiama la porta', async () => {
    const { res, keys } = await reads('/gruppi/GDL-orti/partecipa', { form: {} })
    expect(res.status).toBe(400)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toEqual([])
  })

  it('«Voglio partecipare» con la spunta legge la sessione e il sito, e chiama la porta una volta', async () => {
    const { res, keys } = await reads('/gruppi/GDL-orti/partecipa', { form: { consenso: 'si' } })
    expect(res.status).toBe(200)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toHaveLength(1)
  })
})
