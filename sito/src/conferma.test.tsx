// «Confermo la consegna» (T10, seconda parte), su pages.dev: la mail che va alla porta è quella di chi è entrato con
// Access (in locale l'intestazione di prova, su pages.dev il JWT verificato), mai quella del modulo. Se è di chi
// verifica lo decide la porta, che qui è un `fetch` finto.
import {
  parseConfirmPayload,
  parseSignedRequest,
  RESERVED_KEY,
  SITE_KEY,
  type DoorAnswer,
  type ReservedSnapshot,
} from '@bussola/condiviso'
import { afterEach, describe, expect, it, vi } from 'vitest'
import app from './index.tsx'
import {
  accessJwt,
  commitment,
  commitmentsFixture,
  daysAgo,
  DOOR_VARS,
  EMAILS,
  MEMBERS_HOST,
  requestPage,
  reservedFixture,
  siteFixture,
  testEnv,
  useAccessKeys,
  visibleText,
} from './testing.ts'
import { formatDay } from './ui.tsx'

/** La Riservata con IMP-0015 consegnato, che verifica il 12 (la persona di EMAILS.board). */
const reserved = (): ReservedSnapshot => ({
  ...reservedFixture(),
  commitments: [
    ...commitmentsFixture(),
    commitment({
      id: 'IMP-0015',
      title: 'Calendario delle semine',
      status: 'delivered',
      verifierNumber: '12',
      assigneeNumber: '101',
      deliveredOn: daysAgo(1),
    }),
  ],
})

/** I tasti della pagina, fuori dalla barra: ogni link o bottone `btn`, pieno o di carta. */
const buttons = (html: string) => {
  const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? ''
  return [...main.matchAll(/<(a|button)\b[^>]*\bclass="btn[^"]*"[^>]*>[\s\S]*?<\/\1>/g)].map(([tag]) => tag)
}

/** La porta finta: ricorda i corpi delle richieste e risponde l'esito dato. */
function fakeDoor(answer: DoorAnswer | Response = { outcome: 'done' }) {
  const bodies: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body))
    if (answer instanceof Response) return answer
    return Response.json({ ok: answer.outcome === 'done' || answer.outcome === 'already', ...answer })
  })
  return bodies
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const confirm = (id = 'IMP-0015', email: string = EMAILS.board, data = {}) =>
  requestPage(`/riservata/impegni/${id}/conferma`, email, { reserved: reserved(), form: {}, vars: DOOR_VARS, ...data })

const sentEmail = (bodies: string[]) => parseConfirmPayload(parseSignedRequest(bodies[0] ?? '')?.payload ?? '')

describe('POST /riservata/impegni/<id>/conferma', () => {
  it('manda alla porta la mail di chi è entrato e l’impegno, non la mail del modulo, e dice cosa succede', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    const { res, html } = await confirm(undefined, 'Direttivo@Example.org', {
      form: { email: 'altro@example.org' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(parseSignedRequest(bodies[0]!)?.action).toBe('confirm')
    expect(sentEmail(bodies)).toEqual({ email: EMAILS.board, commitmentId: 'IMP-0015' })
    expect(html).toContain('<h1>Consegna confermata</h1>')
    expect(visibleText(html)).toContain(
      'L’impegno si chiude come completato, e l’incaricato riceve una mail, con la segreteria in copia.',
    )
    // TSb: dopo l'azione «Torna alla scheda» è l'unico tasto, ed è pieno.
    expect(buttons(html)).toEqual(['<a class="btn" href="/riservata/impegni/IMP-0015">Torna alla scheda</a>'])
  })

  it('con la mail di un’altra persona la porta rifiuta: 403 e la frase', async () => {
    const bodies = fakeDoor({ outcome: 'refused' })
    const { res, html } = await confirm(undefined, EMAILS.rep)
    expect(sentEmail(bodies)?.email).toBe(EMAILS.rep)
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    expect(html).toContain('href="/riservata/impegni/IMP-0015">Torna alla scheda</a>')
  })

  it('la seconda volta dice il giorno della prima', async () => {
    const today = daysAgo(0)
    fakeDoor({ outcome: 'already', on: today })
    const { res, html } = await confirm()
    expect(res.status).toBe(200)
    expect(html).toContain('<h1>Consegna già confermata</h1>')
    expect(visibleText(html)).toContain(
      `La consegna è già stata confermata il ${formatDay(today, today)}: l’impegno è chiuso.`,
    )
    expect(buttons(html)).toEqual(['<a class="btn" href="/riservata/impegni/IMP-0015">Torna alla scheda</a>'])
  })

  it('un impegno che la Riservata non ha: 403 e la frase, senza la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await confirm('IMP-0099')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo impegno.')
    expect(html).toContain('<a class="btn sec" href="/riservata">Torna alla Riservata</a>')
    // Due strade, la segreteria e la Riservata: tutte e due di carta.
    expect(buttons(html)).toHaveLength(2)
    expect(bodies).toEqual([])
  })

  it('un id senza la forma di un impegno: 404, senza la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await confirm('nonimpegno')
    expect(res.status).toBe(404)
    // TSb: l'impegno che non c'è ha un'azione sola, e il tasto è pieno (la pagina sta in impegni.tsx).
    expect(buttons(html)).toEqual(['<a class="btn" href="/riservata">Torna alla Riservata</a>'])
    expect(bodies).toEqual([])
  })

  it.each([
    ['la porta non risponde un esito', () => fakeDoor(Response.json({ ok: false }))],
    ['la porta cade', () => vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('giù')))],
  ])('se %s: 503, riprova o scrivi alla segreteria', async (_, setUp) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setUp()
    const { res, html } = await confirm()
    expect(res.status).toBe(503)
    expect(visibleText(html)).toContain(
      'Non siamo riusciti a confermare la consegna. Riprova più tardi; se non va, scrivi alla segreteria.',
    )
  })

  it('senza la porta configurata: 503, e non parte niente', async () => {
    const bodies = fakeDoor()
    const { res } = await confirm(undefined, undefined, { vars: {} })
    expect(res.status).toBe(503)
    expect(bodies).toEqual([])
  })

  it('una POST da un altro sito si ferma prima della porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await confirm(undefined, undefined, { headers: { Origin: 'https://example.org' } })
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('La richiesta non è arrivata da una pagina della Bussola')
    expect(bodies).toEqual([])
  })

  it('sugli indirizzi dei soci non c’è: rimanda a pages.dev, senza la porta', async () => {
    const bodies = fakeDoor()
    const { res } = await requestPage('/riservata/impegni/IMP-0015/conferma', undefined, {
      host: MEMBERS_HOST,
      form: {},
      vars: DOOR_VARS,
    })
    expect(res.status).toBe(302)
    expect(bodies).toEqual([])
  })
})

describe('su pages.dev, col JWT di Access', () => {
  it('la mail che va alla porta è quella del JWT verificato', async () => {
    await useAccessKeys()
    const keys = globalThis.fetch
    const bodies: string[] = []
    // Le chiavi di Access dal fetch finto di useAccessKeys; il resto è la porta.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (String(url).includes('/cdn-cgi/access/certs')) return keys(url, init)
      bodies.push(String(init?.body))
      return Response.json({ ok: true, outcome: 'done' })
    })
    const origin = 'https://rami-bussola.pages.dev'
    const res = await app.request(
      `${origin}/riservata/impegni/IMP-0015/conferma`,
      {
        method: 'POST',
        body: new URLSearchParams({ email: EMAILS.rep }),
        headers: {
          'Cf-Access-Jwt-Assertion': await accessJwt({ email: EMAILS.board }),
          Origin: origin,
          // Il tentativo di passarsi per un'altra persona con l'intestazione di prova: fuori dal locale non conta.
          'X-Bussola-Prova-Mail': EMAILS.rep,
        },
      },
      { ...testEnv({ [RESERVED_KEY]: reserved(), [SITE_KEY]: siteFixture() }), ...DOOR_VARS },
    )
    expect(res.status).toBe(200)
    expect(sentEmail(bodies)).toEqual({ email: EMAILS.board, commitmentId: 'IMP-0015' })
  })
})
