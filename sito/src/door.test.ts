// La vetrina verso la porta di servizio (T9, ADR 0003): la firma con Web Crypto, la chiamata di «Mandami un nuovo
// link» e, da T10, quelle di «Mi candido» e «Voglio partecipare», che aspettano l'esito; con `fetch`, orologio e
// casuale finti.
import {
  ACTIONS_VECTOR,
  applyPayload,
  bytesToHex,
  checkSigned,
  confirmPayload,
  deliverPayload,
  joinPayload,
  parseLinkPayload,
  parseSignedRequest,
  progressPayload,
  SECRET_MIN_LENGTH,
  signingInput,
} from '@bussola/condiviso'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askForLink, doorOf, newNonce, sendAction, sign } from './door.ts'

const DOOR = { url: 'https://script.google.com/macros/s/porta-finta/exec', secret: 'segreto della porta, inventato' }
const AT = 1_795_338_000_000
const BYTES = Uint8Array.from({ length: 16 }, (_, i) => 255 - i)

/** L'HMAC rifatto qui, come lo rifà la porta: la vetrina non ha i tipi di Node, e Web Crypto basta. */
async function hmacHex(secret: string, text: string) {
  const utf8 = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(text))))
}

/** La porta finta: ricorda ogni chiamata e risponde come le si dice. */
function fakeDoor(answer: () => Promise<Response> = async () => Response.json({ ok: true })) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return answer()
  }) as unknown as typeof globalThis.fetch
  const deps = {
    fetch,
    now: () => AT,
    random: (bytes: Uint8Array<ArrayBuffer>) => {
      bytes.set(BYTES)
      return bytes
    },
  }
  return { calls, deps }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('la firma', () => {
  it('con Web Crypto rifà quella del vettore di prova', async () => {
    const { secret, request } = ACTIONS_VECTOR
    const signed = await sign(secret, request.action, request.payload, request.at, request.nonce)
    expect(signed).toEqual({ ...request, signature: ACTIONS_VECTOR.signature })
    // E l'HMAC rifatto in questa prova torna anche lui sul vettore: la prova della porta sotto non si regge su `sign`.
    expect(signingInput(request)).toBe(ACTIONS_VECTOR.input)
    expect(await hmacHex(secret, ACTIONS_VECTOR.input)).toBe(ACTIONS_VECTOR.signature)
  })

  it('il nonce sono 16 byte casuali, in 32 cifre esadecimali', () => {
    expect(newNonce((bytes) => (bytes.set(BYTES), bytes))).toBe(bytesToHex(BYTES))
    expect(newNonce()).toMatch(/^[0-9a-f]{32}$/)
    expect(newNonce()).not.toBe(newNonce())
  })
})

describe('la richiesta di un nuovo link alla porta', () => {
  it('parte come POST in testo, firmata, con la mail normalizzata', async () => {
    const { calls, deps } = fakeDoor()
    await askForLink(DOOR, '  Socia@Example.org ', deps)
    expect(calls).toHaveLength(1)
    const [{ url, init }] = calls as [(typeof calls)[number]]
    expect(url).toBe(DOOR.url)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=utf-8' })
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const request = parseSignedRequest(String(init.body))
    expect(request).toMatchObject({ action: 'link', at: AT, nonce: bytesToHex(BYTES) })
    if (!request) return
    const expected = await hmacHex(DOOR.secret, signingInput(request))
    expect(checkSigned(request, expected, AT)).toBe('ok')
    expect(parseLinkPayload(request.payload)).toEqual({ email: 'socia@example.org' })
  })

  it.each([['a b@c'], ['@'], ['socia@'], ['a@b@c']])(
    'una mail senza forma (%s) non fa partire niente',
    async (email) => {
      const { calls, deps } = fakeDoor()
      await askForLink(DOOR, email, deps)
      expect(calls).toEqual([])
    },
  )

  it.each([
    ['risponde ok:false', async () => Response.json({ ok: false })],
    ['risponde 500', async () => Response.json({ ok: true }, { status: 500 })],
    ['risponde una pagina', async () => new Response('<html>Errore</html>', { status: 200 })],
    ['cade', async () => Promise.reject(new TypeError('fetch failed per socia@example.org'))],
  ])('se la porta %s lo scrive nel registro, senza la mail, il segreto o il corpo', async (_, answer) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { calls, deps } = fakeDoor(answer)
    await expect(askForLink(DOOR, 'socia@example.org', deps)).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
    const logged = JSON.stringify(error.mock.calls)
    for (const secret of ['socia', DOOR.secret, String(calls[0]?.init.body)]) expect(logged).not.toContain(secret)
  })

  it('se la porta risponde ok:true il registro tace', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { deps } = fakeDoor()
    await askForLink(DOOR, 'socia@example.org', deps)
    expect(error).not.toHaveBeenCalled()
  })
})

describe('«Mi candido» e «Voglio partecipare» verso la porta', () => {
  const apply = applyPayload({ memberNumber: '101', commitmentId: 'IMP-0006' })

  it('parte come POST in testo, firmata, col contenuto dato, e restituisce l’esito', async () => {
    const { calls, deps } = fakeDoor(async () => Response.json({ ok: true, outcome: 'done' }))
    expect(await sendAction(DOOR, 'apply', apply, deps)).toEqual({ outcome: 'done' })
    const [{ url, init }] = calls as [(typeof calls)[number]]
    expect(url).toBe(DOOR.url)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=utf-8' })
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const request = parseSignedRequest(String(init.body))
    expect(request).toMatchObject({ action: 'apply', at: AT, payload: apply })
    if (!request) return
    expect(checkSigned(request, await hmacHex(DOOR.secret, signingInput(request)), AT)).toBe('ok')
  })

  it('«già fatto» torna col giorno di prima', async () => {
    const join = joinPayload({ memberNumber: '101', groupId: 'GDL-orti' })
    const { deps } = fakeDoor(async () => Response.json({ ok: true, outcome: 'already', on: '2026-11-20' }))
    expect(await sendAction(DOOR, 'join', join, deps)).toEqual({ outcome: 'already', on: '2026-11-20' })
  })

  it.each(['refused', 'noReferent', 'noEmail', 'full'] as const)('l’esito %s torna com’è', async (outcome) => {
    const { deps } = fakeDoor(async () => Response.json({ ok: false, outcome }))
    expect(await sendAction(DOOR, 'apply', apply, deps)).toEqual({ outcome })
  })

  it.each([
    ['risponde il rifiuto di T9, senza esito', async () => Response.json({ ok: false })],
    ['risponde un esito che non conosce', async () => Response.json({ ok: true, outcome: 'forse' })],
    ['risponde 500', async () => Response.json({ ok: true, outcome: 'done' }, { status: 500 })],
    ['risponde una pagina', async () => new Response('<html>Errore</html>', { status: 200 })],
    ['cade', async () => Promise.reject(new TypeError('fetch failed per 101'))],
  ])(
    'se la porta %s dà null e lo scrive nel registro, senza il contenuto, il segreto o il corpo',
    async (_, answer) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { calls, deps } = fakeDoor(answer)
      await expect(sendAction(DOOR, 'apply', apply, deps)).resolves.toBeNull()
      expect(error).toHaveBeenCalledTimes(1)
      const logged = JSON.stringify(error.mock.calls)
      for (const secret of ['101', 'IMP-0006', DOOR.secret, String(calls[0]?.init.body)])
        expect(logged).not.toContain(secret)
    },
  )

  it('con un esito il registro tace', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { deps } = fakeDoor(async () => Response.json({ ok: false, outcome: 'refused' }))
    await sendAction(DOOR, 'apply', apply, deps)
    expect(error).not.toHaveBeenCalled()
  })
})

describe('«A che punto sono», «Ho consegnato» e «Confermo la consegna» verso la porta (T10)', () => {
  const payloads = {
    progress: progressPayload({ memberNumber: '101', commitmentId: 'IMP-0013', text: 'Seminato il basilico' }),
    deliver: deliverPayload({ memberNumber: '101', commitmentId: 'IMP-0013' }),
    confirm: confirmPayload({ email: 'direttivo@example.org', commitmentId: 'IMP-0015' }),
  } as const

  it.each(Object.entries(payloads) as [keyof typeof payloads, string][])(
    '%s parte firmato, col contenuto dato, e restituisce l’esito',
    async (action, payload) => {
      const { calls, deps } = fakeDoor(async () => Response.json({ ok: true, outcome: 'done' }))
      expect(await sendAction(DOOR, action, payload, deps)).toEqual({ outcome: 'done' })
      const request = parseSignedRequest(String(calls[0]?.init.body))
      expect(request).toMatchObject({ action, at: AT, payload })
      if (!request) return
      expect(checkSigned(request, await hmacHex(DOOR.secret, signingInput(request)), AT)).toBe('ok')
    },
  )

  it.each([
    ['progress', 'A che punto sono'],
    ['deliver', 'Ho consegnato'],
    ['confirm', 'Confermo la consegna'],
  ] as const)(
    'se la porta cade, per %s il registro dice «%s», mai il socio, la mail, l’impegno o il testo',
    async (action, name) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { deps } = fakeDoor(async () => Promise.reject(new TypeError('giù')))
      await expect(sendAction(DOOR, action, payloads[action], deps)).resolves.toBeNull()
      const logged = JSON.stringify(error.mock.calls)
      expect(logged).toContain(name)
      for (const secret of ['101', 'IMP-0013', 'IMP-0015', 'direttivo', 'basilico'])
        expect(logged).not.toContain(secret)
    },
  )
})

describe('la porta configurata', () => {
  const secret = 'x'.repeat(SECRET_MIN_LENGTH)

  it('c’è con indirizzo e segreto, senza gli spazi intorno', () => {
    expect(doorOf({ PORTA_URL: ` ${DOOR.url} `, PORTA_SECRET: ` ${secret} ` })).toEqual({ url: DOOR.url, secret })
  })

  it.each([
    ['senza indirizzo', { PORTA_SECRET: secret }],
    ['senza segreto', { PORTA_URL: DOOR.url }],
    ['col segreto troppo corto', { PORTA_URL: DOOR.url, PORTA_SECRET: secret.slice(1) }],
    ['con valori vuoti', { PORTA_URL: ' ', PORTA_SECRET: ' ' }],
  ])('non c’è %s', (_, env) => {
    expect(doorOf(env)).toBeNull()
  })
})
