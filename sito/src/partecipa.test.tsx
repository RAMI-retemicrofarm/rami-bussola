// «Voglio partecipare» nella pagina del gruppo (T10): col consenso il referente riceve nome e mail del socio, senza
// non parte niente; un GdL senza referente con la mail manda alla segreteria. La porta è un `fetch` finto.
import { parseJoinPayload, parseSignedRequest, type DoorAnswer } from '@bussola/condiviso'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DOOR_VARS,
  EMAILS,
  enterWith,
  requestMembersPage,
  requestPage,
  reservedWithOffice,
  visibleText,
  type PageData,
} from './testing.ts'
import { formatDay } from './ui.tsx'

const today = new Date().toISOString().slice(0, 10)

function fakeDoor(answer: DoorAnswer = { outcome: 'done' }) {
  const bodies: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body))
    return Response.json({ ok: answer.outcome === 'done' || answer.outcome === 'already', ...answer })
  })
  return bodies
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const asMember = async (path: string, data: PageData = {}) => requestMembersPage(path, await enterWith(), data)
const join = (groupId = 'GDL-orti', form: Record<string, string> = { consenso: 'si' }, data: PageData = {}) =>
  asMember(`/gruppi/${groupId}/partecipa`, { form, vars: DOOR_VARS, ...data })

const CONSENT = 'Il referente può ricevere la mia mail'
const OFFICE_ONLY = 'Per entrare in questo gruppo scrivi alla segreteria: segreteria@retemicrofarm.it'

describe('la pagina del gruppo', () => {
  it('con un referente che ha la mail, a chi ha un numero socio: la spunta, il tasto e l’informativa accanto', async () => {
    const { html } = await asMember('/gruppi/GDL-orti')
    expect(html).toContain('<form method="post" action="/gruppi/GDL-orti/partecipa"')
    expect(html).toMatch(/<input [^>]*type="checkbox" name="consenso" value="si" required=""/)
    expect(visibleText(html)).toContain(CONSENT)
    expect(html).toContain(
      '<div class="tasto-e-link"><button type="submit" class="btn">Voglio partecipare</button><a href="/privacy">Come usiamo i tuoi dati</a></div>',
    )
    // Il modulo sta dopo «Come si partecipa», prima di «Dove e quando».
    const at = (text: string) => html.indexOf(text)
    expect(at('Come si partecipa')).toBeLessThan(at('Voglio partecipare'))
    expect(at('Voglio partecipare')).toBeLessThan(at('Dove e quando'))
  })

  it('senza un referente con la mail: niente modulo, si scrive alla segreteria', async () => {
    const { html } = await asMember('/gruppi/GDL-comunicazione')
    expect(html).not.toContain('/partecipa')
    expect(visibleText(html)).toContain(OFFICE_ONLY)
  })

  it('senza numero socio niente modulo: una riga dice come si chiede', async () => {
    const { html } = await requestPage('/gruppi/GDL-orti', EMAILS.office, { reserved: await reservedWithOffice() })
    expect(html).not.toContain('/partecipa')
    expect(visibleText(html)).toContain('Si chiede di entrare dal proprio link personale di socio')
  })
})

describe('POST /gruppi/<id>/partecipa', () => {
  it('senza la spunta la pagina lo dice, e la porta non si chiama', async () => {
    const bodies = fakeDoor()
    const { res, html } = await join(undefined, {})
    expect(res.status).toBe(400)
    expect(visibleText(html)).toContain(`Spunta «${CONSENT}» per mandare la richiesta.`)
    expect(html).toMatch(/aria-invalid="true"/)
    expect(html).toMatch(/<input id="partecipa-consenso" [^>]*autofocus=""/)
    expect(bodies).toEqual([])
  })

  it('con la spunta manda il numero di chi è entrato e il gruppo, e dice che il referente scriverà', async () => {
    const bodies = fakeDoor({ outcome: 'done' })
    const { res, html } = await join(undefined, { consenso: 'si', memberNumber: '999' })
    expect(res.status).toBe(200)
    const request = parseSignedRequest(bodies[0]!)
    expect(request?.action).toBe('join')
    expect(parseJoinPayload(request?.payload ?? '')).toEqual({ memberNumber: '101', groupId: 'GDL-orti' })
    expect(visibleText(html)).toContain('Fatto: il referente riceve il tuo nome e la tua mail, e ti scriverà.')
    expect(html).toContain('href="/gruppi/GDL-orti"')
  })

  it('la seconda volta dice il giorno della prima', async () => {
    fakeDoor({ outcome: 'already', on: today })
    expect(visibleText((await join()).html)).toContain(`Hai già chiesto di entrare il ${formatDay(today, today)}.`)
  })

  it('se la porta rifiuta: «Non puoi farlo per questo gruppo.»', async () => {
    fakeDoor({ outcome: 'refused' })
    const { res, html } = await join()
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo gruppo.')
  })

  it('se il gruppo non ha un referente con la mail, si scrive alla segreteria', async () => {
    fakeDoor({ outcome: 'noReferent' })
    const { html } = await join('GDL-comunicazione')
    expect(visibleText(html)).toContain('Scrivi a segreteria@retemicrofarm.it: ti mette in contatto col gruppo.')
  })

  it('se non abbiamo la mail del socio, lo dice e manda alla segreteria', async () => {
    fakeDoor({ outcome: 'noEmail' })
    const { html } = await join()
    expect(visibleText(html)).toContain('Non abbiamo una tua mail, e il referente non saprebbe dove scriverti.')
    expect(visibleText(html)).toContain('Scrivi alla segreteria')
  })

  it('se la porta non riesce dice di riprovare o scrivere alla segreteria', async () => {
    fakeDoor({ outcome: 'full' })
    const { res, html } = await join()
    expect(res.status).toBe(503)
    expect(visibleText(html)).toContain(
      'Non siamo riusciti a mandare la richiesta. Riprova più tardi; se non va, scrivi alla segreteria.',
    )
  })

  it('un gruppo che non è nell’istantanea: «Non puoi farlo per questo gruppo.», senza chiamare la porta', async () => {
    const bodies = fakeDoor()
    const { res, html } = await join('GDL-nessuno')
    expect(res.status).toBe(403)
    expect(visibleText(html)).toContain('Non puoi farlo per questo gruppo.')
    // TSb: un'azione sola, e il tasto è pieno (la pagina sta in gruppi.tsx).
    const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? ''
    expect(main.match(/<(?:a|button)\b[^>]*\bclass="btn[^"]*"[^>]*>[^<]*<\/(?:a|button)>/g)).toEqual([
      '<a class="btn" href="/gruppi">Guarda i Gruppi</a>',
    ])
    expect(bodies).toEqual([])
  })

  it.each([
    ['un id con lo spazio', 'GDL%20orti', 404],
    ['un id troppo lungo', 'G'.repeat(41), 404],
  ])('%s dà 404 e non chiama la porta', async (_, groupId, status) => {
    const bodies = fakeDoor()
    const { res, html } = await join(groupId)
    expect(res.status).toBe(status)
    expect(html).toContain('<h1>Gruppo non trovato</h1>')
    // TSb: un'azione sola, e il tasto è pieno.
    const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? ''
    expect(main.match(/<(?:a|button)\b[^>]*\bclass="btn[^"]*"[^>]*>[^<]*<\/(?:a|button)>/g)).toEqual([
      '<a class="btn" href="/gruppi">Guarda i Gruppi</a>',
    ])
    expect(bodies).toEqual([])
  })

  it('su pages.dev una POST da un altro sito si ferma prima della porta', async () => {
    const bodies = fakeDoor()
    const { res } = await requestPage('/gruppi/GDL-orti/partecipa', EMAILS.rep, {
      form: { consenso: 'si' },
      vars: DOOR_VARS,
      headers: { Origin: 'https://example.org' },
    })
    expect(res.status).toBe(403)
    expect(bodies).toEqual([])
  })
})
