import { describe, expect, it } from 'vitest'
import { HEALTH } from './cycle.ts'
import { memoryState } from './memory.ts'
import {
  runSiteCheck,
  SITE_EVERY_MS,
  SITE_LATE_MS,
  SITE_STATE_KEY,
  siteHealth,
  type SiteCheckDeps,
} from './site-check.ts'

const URL = 'https://anteprima.rami-bussola.pages.dev'
const ACCESS = 'https://esempio.cloudflareaccess.com/cdn-cgi/access/login/anteprima.rami-bussola.pages.dev?kid=1'
const now = new Date('2026-12-12T10:20:00Z')

describe('siteHealth', () => {
  it('un rinvio ad Access vuol dire che il sito risponde e che Access è davanti', () => {
    expect(siteHealth(URL, { status: 302, location: ACCESS })).toEqual({
      piece: HEALTH.siteUp,
      status: 'a posto',
      note: 'anteprima.rami-bussola.pages.dev risponde, e Access chiede chi sei.',
    })
  })

  it.each([
    { name: 'una pagina', status: 200, location: '' },
    { name: 'un no della vetrina', status: 403, location: '' },
    { name: 'una pagina che non c’è', status: 404, location: '' },
    { name: 'un rinvio che non è di Access', status: 302, location: 'https://rami-bussola.pages.dev/entra' },
    {
      name: 'un rinvio a un sito che somiglia ad Access',
      status: 302,
      location: 'https://cloudflareaccess.com.example.org/login',
    },
    { name: 'un rinvio ad Access senza https', status: 302, location: 'http://esempio.cloudflareaccess.com/login' },
  ])('risponde senza Access davanti: $name, ed è urgente', ({ status, location }) => {
    const health = siteHealth(URL, { status, location })
    expect(health.status).toBe('ferma')
    expect(health.note).toBe(
      `Urgente: anteprima.rami-bussola.pages.dev risponde ${status} senza passare da Access, la porta che chiede la ` +
        'mail. Le pagine riservate restano chiuse, ma nessuno riesce a entrare. Guarda subito l’applicazione ' +
        '«rami-bussola» in Cloudflare Access e avvisa lo sviluppatore.',
    )
  })

  it('senza Access davanti, con la pagina che risponde 200: rosso, «ferma»', () => {
    expect(siteHealth(URL, { status: 200, location: '' })).toEqual({
      piece: HEALTH.siteUp,
      status: 'ferma',
      note:
        'Urgente: anteprima.rami-bussola.pages.dev risponde 200 senza passare da Access, la porta che chiede la mail. ' +
        'Le pagine riservate restano chiuse, ma nessuno riesce a entrare. Guarda subito l’applicazione «rami-bussola» ' +
        'in Cloudflare Access e avvisa lo sviluppatore.',
    })
  })

  it.each([500, 502, 503, 522, 530])('un errore del server: %i', (status) => {
    const health = siteHealth(URL, { status, location: '' })
    expect(health.status).toBe('da guardare')
    expect(health.note).toBe(
      `anteprima.rami-bussola.pages.dev ha risposto ${status}: un errore del server. Riprovo fra un’ora. Se resta ` +
        'così, avvisa lo sviluppatore.',
    )
  })

  it('un rinvio ad Access con un errore del server resta da guardare', () => {
    expect(siteHealth(URL, { status: 503, location: ACCESS }).status).toBe('da guardare')
  })

  it('se non si arriva lo dice, con il perché in breve', () => {
    const health = siteHealth(URL, { error: 'DNS error: https://anteprima.rami-bussola.pages.dev ' + 'x'.repeat(400) })
    expect(health.status).toBe('da guardare')
    expect(health.note).toContain('anteprima.rami-bussola.pages.dev non risponde: DNS error')
    expect(health.note).toMatch(/\. Riprovo fra un’ora\. Se resta così, avvisa lo sviluppatore\.$/)
    expect(health.note.length).toBeLessThan(320)
    expect(siteHealth(URL, { error: 'DNS error' }).note).toBe(
      'anteprima.rami-bussola.pages.dev non risponde: DNS error. Riprovo fra un’ora. Se resta così, avvisa lo ' +
        'sviluppatore.',
    )
  })

  // Il collaudo del 26/11: un errore che finisce col punto dava «… error.. Riprovo».
  it('un errore che finisce col punto non lascia due punti di fila', () => {
    expect(siteHealth(URL, { error: 'Address unavailable. ' }).note).toBe(
      'anteprima.rami-bussola.pages.dev non risponde: Address unavailable. Riprovo fra un’ora. Se resta così, ' +
        'avvisa lo sviluppatore.',
    )
  })
})

describe('runSiteCheck', () => {
  const bench = (given: Partial<SiteCheckDeps> = {}, last: string | null = null) => {
    const state = memoryState()
    if (last !== null) state.set(SITE_STATE_KEY, last)
    const asked: string[] = []
    const deps: SiteCheckDeps = {
      url: URL,
      state,
      now,
      probe: (url) => {
        asked.push(url)
        return { status: 302, location: ACCESS }
      },
      ...given,
    }
    return { deps, asked, state, run: () => runSiteCheck(deps) }
  }
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

  it('chiede l’indirizzo del sito, senza seguire il rinvio, e ricorda quando', () => {
    const { run, asked, state } = bench()
    expect(run()).toEqual({
      kind: 'done',
      row: {
        piece: HEALTH.siteUp,
        status: 'a posto',
        note: 'anteprima.rami-bussola.pages.dev risponde, e Access chiede chi sei.',
      },
    })
    expect(asked).toEqual([URL])
    expect(state.get(SITE_STATE_KEY)).toBe(now.toISOString())
  })

  it('una volta all’ora: dopo 59 minuti no, dopo 60 sì', () => {
    const minute = 60_000
    const early = bench({}, ago(59 * minute))
    expect(early.run()).toEqual({ kind: 'notDue' })
    expect(early.asked).toEqual([])
    const due = bench({}, ago(SITE_EVERY_MS))
    expect(due.run().kind).toBe('done')
  })

  it.each([
    { name: 'illeggibile', last: 'boh' },
    { name: 'nel futuro', last: new Date(now.getTime() + 3_600_000).toISOString() },
  ])('un’ora ricordata $name non ferma il controllo', ({ last }) => {
    expect(bench({}, last).run().kind).toBe('done')
  })

  it('se il giro ha già usato due minuti, aspetta il giro dopo senza chiedere niente', () => {
    const late = bench({ cycleStartedAt: new Date(now.getTime() - SITE_LATE_MS - 1) })
    expect(late.run()).toEqual({ kind: 'late' })
    expect(late.asked).toEqual([])
    expect(bench({ cycleStartedAt: new Date(now.getTime() - SITE_LATE_MS) }).run().kind).toBe('done')
  })

  it('un errore non ferma niente: la riga lo dice, e si riprova un’ora dopo', () => {
    const { run, state } = bench({
      probe: () => {
        throw new Error('DNS error')
      },
    })
    const outcome = run()
    expect(outcome).toMatchObject({ kind: 'done', row: { status: 'da guardare' } })
    expect(state.get(SITE_STATE_KEY)).toBe(now.toISOString())
  })

  it('anche ciò che non è un errore si dice: il testo lanciato', () => {
    const { run } = bench({
      probe: () => {
        // Un servizio può lanciare un testo, non un errore.
        throw 'Address unavailable'
      },
    })
    expect(run()).toMatchObject({ kind: 'done', row: { note: expect.stringContaining('Address unavailable') } })
  })
})
