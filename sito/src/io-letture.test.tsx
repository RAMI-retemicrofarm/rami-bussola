// Le letture dell'archivio (KV) di Io e delle POST dell'incaricato sulle pagine dei soci (T10, seconda parte), col
// criterio di T9c (entra-letture.test.tsx): ogni pagina legge solo ciò che mostra. «I tuoi impegni» stanno
// nell'istantanea del sito, che Io leggeva già per la quota: nessuna lettura in più. Un id senza la forma giusta si
// ferma alla sessione, senza il sito e senza la porta. Le prove contano le chiavi delle istantanee lette da un
// archivio finto; quelle del conto dell'uso (O5) restano fuori, e la visita di prima le ha già scritte.
import { ENTRY_KEY, RESERVED_KEY, SITE_KEY } from '@bussola/condiviso'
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
  await requestMembersPage('/', cookie, page, kv)
  const get = vi.spyOn(kv, 'get')
  const { res, html } = await requestMembersPage(path, cookie, { ...page, ...data }, kv)
  const keys = get.mock.calls.map(([key]) => String(key)).filter((key) => key.startsWith('v1/'))
  return { res, html, keys: keys.sort() }
}

const SESSION_AND_SITE = [ENTRY_KEY, SITE_KEY].sort()

describe('Io legge solo ciò che le serve', () => {
  it('con «I tuoi impegni» legge la sessione e il sito, mai la Riservata', async () => {
    const { res, html, keys } = await reads('/io')
    expect(res.status).toBe(200)
    expect(html).toContain('I tuoi impegni')
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(keys).not.toContain(RESERVED_KEY)
  })
})

describe('le POST dell’incaricato leggono solo ciò che le serve', () => {
  it.each(['a-che-punto', 'consegnato'])(
    '%s con un id malformato non legge il sito e non chiama la porta',
    async (end) => {
      const { res, keys } = await reads(`/io/impegni/nonimpegno/${end}`, {
        form: { testo: 'Seminato', consegnato: 'si' },
      })
      expect(res.status).toBe(404)
      expect(keys).toEqual([ENTRY_KEY])
      expect(calls).toEqual([])
    },
  )

  it.each(['a-che-punto', 'consegnato'])(
    '%s per un impegno che non è nel sito legge la sessione e il sito, e non chiama la porta',
    async (end) => {
      const { res, keys } = await reads(`/io/impegni/IMP-0099/${end}`, {
        form: { testo: 'Seminato', consegnato: 'si' },
      })
      expect(res.status).toBe(403)
      expect(keys).toEqual(SESSION_AND_SITE)
      expect(calls).toEqual([])
    },
  )

  it('«A che punto sono» con un testo da rifare legge la sessione e il sito, e non chiama la porta', async () => {
    const { res, keys } = await reads('/io/impegni/IMP-0007/a-che-punto', { form: { testo: 'ok' } })
    expect(res.status).toBe(400)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toEqual([])
  })

  it.each([
    ['a-che-punto', { testo: 'Seminato il basilico' }],
    ['consegnato', { consegnato: 'si' }],
  ])('%s fatto bene legge la sessione e il sito, e chiama la porta una volta', async (end, form) => {
    const { res, keys } = await reads(`/io/impegni/IMP-0007/${end}`, { form })
    expect(res.status).toBe(200)
    expect(keys).toEqual(SESSION_AND_SITE)
    expect(calls).toHaveLength(1)
  })
})
