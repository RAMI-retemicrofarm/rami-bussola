import { RESERVED_KEY } from '@bussola/condiviso'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import app from './index.tsx'
import { accessJwt, reservedFixture, testEnv, useAccessKeys } from './testing.ts'

beforeAll(useAccessKeys)
afterAll(() => {
  vi.unstubAllGlobals()
})

const env = () => testEnv({ [RESERVED_KEY]: reservedFixture() })
const onPagesDev = async (path: string, jwt?: string) =>
  app.request(
    `https://rami-bussola.pages.dev${path}`,
    { headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} },
    env(),
  )

// «Una pagina qualsiasi»: le pagine, una che non c'è, un rifiuto di Access, robots.txt e gli indirizzi dei soci.
const anyPage = async () => {
  const jwt = await accessJwt()
  return [
    ['la Riservata', await onPagesDev('/riservata', jwt)],
    ['i Cantieri', await onPagesDev('/cantieri', jwt)],
    ['una pagina che non c’è', await onPagesDev('/non-esiste', jwt)],
    ['un rifiuto di Access', await onPagesDev('/riservata')],
    ['robots.txt', await onPagesDev('/robots.txt')],
    ['il rimando dal dominio dei soci', await app.request('https://bussola.retemicrofarm.it/riservata', {}, env())],
    ['l’informativa del dominio dei soci', await app.request('https://bussola.retemicrofarm.it/privacy', {}, env())],
    ['il rimando a /entra', await app.request('https://bussola.retemicrofarm.it/', {}, env())],
    ['/entra', await app.request('https://bussola-soci.pages.dev/entra', {}, env())],
    [
      'un link che non va',
      await app.request(
        'https://bussola-soci.pages.dev/entra',
        {
          method: 'POST',
          body: new URLSearchParams({ t: 'x' }),
          headers: { Origin: 'https://bussola-soci.pages.dev' },
        },
        env(),
      ),
    ],
    [
      'una POST da un altro sito',
      await app.request(
        'https://bussola-soci.pages.dev/entra',
        { method: 'POST', body: new URLSearchParams({ t: 'x' }), headers: { Origin: 'https://example.org' } },
        env(),
      ),
    ],
  ] as const
}

describe('le intestazioni di sicurezza, su ogni risposta della vetrina', () => {
  it("Content-Security-Policy contiene default-src 'self' e frame-ancestors 'none'", async () => {
    for (const [, res] of await anyPage()) {
      const csp = res.headers.get('Content-Security-Policy') ?? ''
      expect(csp).toContain("default-src 'self'")
      expect(csp).toContain("frame-ancestors 'none'")
    }
  })

  // T9: sugli indirizzi dei soci vale same-origin. Con no-referrer il browser scrive «Origin: null» nella POST di un
  // modulo, e «Entra nella Bussola» passerebbe solo dove c'è Sec-Fetch-Site: non su un iPhone fermo a iOS 15. Verso
  // gli altri siti same-origin tace quanto no-referrer.
  it('Referrer-Policy vale no-referrer su pages.dev e same-origin sugli indirizzi dei soci', async () => {
    const members = ['dominio dei soci', '/entra', 'un link che non va', 'una POST da un altro sito']
    for (const [name, res] of await anyPage()) {
      const onMembers = members.some((part) => name.includes(part))
      expect(res.headers.get('Referrer-Policy'), name).toBe(onMembers ? 'same-origin' : 'no-referrer')
    }
  })

  // T10: su pages.dev le pagine coi moduli dei soci («Mi candido», «Voglio partecipare») valgono same-origin per lo
  // stesso motivo: con no-referrer la POST di un iPhone fermo a iOS 15 si fermerebbe al controllo dell'origine.
  it.each(['/impegni/IMP-0006/candidati', '/gruppi/GDL-orti', '/gruppi/GDL-orti/partecipa'])(
    'su pages.dev %s, che ha un modulo, vale same-origin',
    async (path) => {
      const res = await onPagesDev(path, await accessJwt())
      expect(res.headers.get('Referrer-Policy')).toBe('same-origin')
    },
  )

  // T10, seconda parte: Io ha «A che punto sono» e «Ho consegnato», la scheda in Riservata «Confermo la consegna», e
  // le pagine che rispondono a quei moduli possono rimostrarli con l'errore.
  it.each([
    '/io',
    '/io/impegni/IMP-0013/a-che-punto',
    '/io/impegni/IMP-0013/consegnato',
    '/riservata/impegni/IMP-0015',
    '/riservata/impegni/IMP-0015/conferma',
  ])('su pages.dev anche %s vale same-origin', async (path) => {
    const res = await onPagesDev(path, await accessJwt())
    expect(res.headers.get('Referrer-Policy')).toBe('same-origin')
  })

  it.each(['/io/altro', '/riservata/impegni', '/riservata/impegni/IMP-0015/altro', '/riservata/cantieri/CAN-0001'])(
    'su pages.dev %s, senza moduli dei soci, resta no-referrer',
    async (path) => {
      const res = await onPagesDev(path, await accessJwt())
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
    },
  )

  // Da T10, seconda parte, la scheda in Riservata ha «Confermo la consegna» e vale same-origin (sotto).
  it.each(['/', '/impegni', '/impegni/IMP-0006', '/gruppi', '/riservata'])(
    'su pages.dev %s, senza moduli, resta no-referrer',
    async (path) => {
      const res = await onPagesDev(path, await accessJwt())
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
    },
  )

  it('X-Robots-Tag vale noindex', async () => {
    for (const [, res] of await anyPage()) expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
  })

  it('Strict-Transport-Security vale max-age=31536000', async () => {
    for (const [, res] of await anyPage()) expect(res.headers.get('Strict-Transport-Security')).toBe('max-age=31536000')
  })

  it('Permissions-Policy vale camera=(), microphone=(), geolocation=()', async () => {
    for (const [, res] of await anyPage())
      expect(res.headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()')
  })
})

describe('robots.txt', () => {
  it('chiude tutto a tutti, anche senza Access', async () => {
    const res = await onPagesDev('/robots.txt')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('User-agent: *\nDisallow: /\n')
  })
})

describe('niente sul telefono per le pagine con i dati della Riservata', () => {
  it('la Riservata risponde con Cache-Control: no-store', async () => {
    const res = await onPagesDev('/riservata', await accessJwt())
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('anche i Cantieri, che hanno i link coi codici dei gruppi', async () => {
    const res = await onPagesDev('/cantieri', await accessJwt())
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })
})

describe('il dominio dei soci', () => {
  it('/riservata rimanda a pages.dev', async () => {
    const res = await app.request('https://bussola.retemicrofarm.it/riservata', {}, env())
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toBe('https://rami-bussola.pages.dev/riservata')
  })

  it('il rimando non porta dati della Riservata', async () => {
    const res = await app.request('https://bussola.retemicrofarm.it/riservata', {}, env())
    expect(await res.text()).not.toContain('Scambio di semi')
  })
})
