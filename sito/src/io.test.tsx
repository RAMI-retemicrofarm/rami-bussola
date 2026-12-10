import { normalizeEmail, type ReservedPerson, type Role } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from './identity.ts'
import {
  EMAILS,
  enterWith,
  entryFixture,
  graceEnd,
  LINK_KEYS,
  OFFICE_PAGE_URL,
  requestMembersPage,
  requestPage,
  reservedFixture,
  siteFixture,
  siteWithCommitments,
  visibleText,
} from './testing.ts'

// Io (T9): per il socio la quota, la causale da copiare ed «Esci»; per chi entra con Access i suoi ruoli e, se ha il
// ruolo segreteria, «Segreteria» come primo tasto. «Segreteria» sta solo qui, mai nella barra.
const untilYear = () => graceEnd().slice(0, 4)
const bar = (html: string) => html.match(/<nav class="barra"[\s\S]*?<\/nav>/)?.[0] ?? ''
const main = (html: string) => html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? ''
/** Il primo tasto della pagina: il primo link fatto a tasto, o il primo bottone. */
const firstButton = (html: string) =>
  main(html).match(/<(?:a|button)[^>]*class="btn[^"]*"[^>]*>[\s\S]*?<\/(?:a|button)>/)?.[0]

/** I tasti pieni della pagina: un link o un bottone `btn` senza `sec` né `discreto`. */
const fullButtons = (html: string) =>
  [...main(html).matchAll(/<(a|button)\b[^>]*\bclass="([^"]*)"[^>]*>[\s\S]*?<\/\1>/g)]
    .filter(([, , classes]) => {
      const list = classes!.split(' ')
      return list.includes('btn') && !list.includes('sec') && !list.includes('discreto')
    })
    .map(([tag]) => tag)

/** L'istantanea riservata con la persona della mail del Direttivo, coi ruoli dati. */
async function withRoles(roles: Role[], fields: Partial<ReservedPerson> = {}) {
  const person: ReservedPerson = {
    fingerprint: await sha256Hex(normalizeEmail(EMAILS.board)),
    memberNumber: null,
    roles,
    groupId: roles.includes('rep') ? 'GDL-orti' : null,
    ...fields,
  }
  return { ...reservedFixture(), people: [person] }
}

describe('Io, per il socio', () => {
  const io = async (key: string = LINK_KEYS.member, data = {}) => requestMembersPage('/io', await enterWith(key), data)

  it('si apre con Cache-Control: no-store, e la voce «Io» della barra è segnata', async () => {
    const { res, html } = await io()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toContain('<h1>Io</h1>')
    expect(bar(html)).toMatch(/<a[^>]*href="\/io"[^>]*aria-current="page"/)
  })

  it('dice fino a quando vale la quota: «Vale fino al 31/3/…»', async () => {
    expect(visibleText((await io()).html)).toContain(`Vale fino al 31/3/${untilYear()}`)
  })

  it('la data è quella dell’elenco degli ingressi, scritta corta', async () => {
    const entry = { ...entryFixture(), members: [{ memberNumber: '101', until: '2031-10-05', linkVersion: 2 }] }
    const cookie = await enterWith(LINK_KEYS.member, { entry })
    expect(visibleText((await requestMembersPage('/io', cookie, { entry })).html)).toContain('Vale fino al 5/10/2031')
  })

  it('ha la causale da copiare, con l’anno di «fino a quando» e il numero socio, e il tasto «Copia»', async () => {
    const { html } = await io()
    const reason = `tesseramento socio ${untilYear()} n. 101`
    expect(visibleText(html)).toContain(reason)
    expect(html).toMatch(new RegExp(`<button[^>]*type="button"[^>]*data-copia="${reason}"[^>]*>`))
    expect(html).toContain('aria-label="Copia la causale"')
    expect(html).toMatch(/<head>[\s\S]*<script src="\/static\/copia\.js"><\/script>[\s\S]*<\/head>/)
  })

  it('senza JavaScript la causale resta un testo, leggibile e selezionabile: il tasto compare solo con lo script', async () => {
    const { html } = await io()
    // «n.» e il numero stanno insieme anche su uno schermo stretto: il testo non cambia, e si copia con lo spazio.
    expect(html).toMatch(/<strong[^>]*>tesseramento socio \d{4} <span class="nowrap">n\. 101<\/span><\/strong>/)
    for (const button of html.match(/<button[^>]*data-copia[^>]*>/g) ?? []) expect(button).toContain('hidden')
    expect(html.match(/<script/g)).toHaveLength(1)
  })

  it('ha l’IBAN, se le Impostazioni della segreteria ce l’hanno', async () => {
    expect(visibleText((await io()).html)).toContain('IT60 X054 2811 1010 0000 0123 456')
    const without = visibleText((await io(LINK_KEYS.member, { site: { ...siteFixture(), dues: null } })).html)
    expect(without).not.toContain('IBAN')
    expect(without).toContain(`tesseramento socio ${untilYear()} n. 101`)
  })

  it('ha «Esci», che manda una POST a /esci', async () => {
    const { html } = await io()
    expect(main(html)).toMatch(/<form[^>]*method="post"[^>]*action="\/esci"[^>]*>\s*<button[^>]*>Esci<\/button>/)
    // TSb: «Esci» è di solo testo, una parola sottolineata, senza contorno né ombra.
    expect(main(html)).toContain('<button type="submit" class="btn discreto">Esci</button>')
    expect(main(html)).not.toMatch(/class="btn sec"[^>]*>Esci</)
  })

  it('non ha ruoli, né «Segreteria», né la riga della Riservata', async () => {
    const { html } = await io(LINK_KEYS.rep)
    const text = visibleText(html)
    expect(text).not.toContain('Segreteria')
    expect(text).not.toContain('I tuoi ruoli')
    expect(text).not.toContain('appresentante')
    expect(text).not.toContain('rami-bussola.pages.dev')
  })

  it('si apre anche senza l’istantanea del sito: la causale c’è lo stesso', async () => {
    const { res, html } = await io(LINK_KEYS.member, { site: null })
    expect(res.status).toBe(200)
    expect(visibleText(html)).toContain(`tesseramento socio ${untilYear()} n. 101`)
  })
})

describe('Io, per chi entra con Access', () => {
  const io = (email: string, data = {}) => requestPage('/io', email, data)

  it('si apre con Cache-Control: no-store, con la barra e la voce «Io» segnata', async () => {
    const { res, html } = await io(EMAILS.board)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(html).toContain('<h1>Io</h1>')
    expect(bar(html)).toMatch(/<a[^>]*href="\/io"[^>]*aria-current="page"/)
  })

  it.each([
    [['board'], ['Direttivo']],
    [['rep'], ['Rappresentante del GdL Orti e Suoli']],
    [['office'], ['Segreteria']],
    [['keeper'], ['Cura della Bussola']],
    [
      ['board', 'rep'],
      ['Direttivo', 'Rappresentante del GdL Orti e Suoli'],
    ],
  ] as [Role[], string[]][])('chi ha i ruoli %j li trova a parole: %j', async (roles, labels) => {
    const { html } = await io(EMAILS.board, { reserved: await withRoles(roles) })
    // TSb: l'elenco dei ruoli senza scatola, sotto il suo titolo.
    expect(main(html)).toMatch(/<h2>I tuoi ruoli<\/h2><ul class="elenco righe ruoli">/)
    const list = main(html).match(/<ul class="elenco righe ruoli">([\s\S]*?)<\/ul>/)?.[1] ?? ''
    expect([...list.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1])).toEqual(labels)
    expect(visibleText(html)).toContain('I tuoi ruoli')
  })

  // TSb, scelta del titolare del 30/11: «Segreteria» resta il primo tasto, ma di carta, sempre.
  it('chi ha il ruolo segreteria vede «Segreteria» come primo tasto, di carta, verso la pagina della segreteria', async () => {
    const { html } = await io(EMAILS.board, { reserved: await withRoles(['office']) })
    expect(firstButton(html)).toMatch(
      new RegExp(`^<a class="btn sec" href="${OFFICE_PAGE_URL}">\\s*Segreteria\\s*</a>$`),
    )
  })

  it('la segreteria senza impegni non ha nessun tasto pieno', async () => {
    const { html } = await io(EMAILS.board, { reserved: await withRoles(['office']) })
    expect(html).not.toContain('I tuoi impegni')
    expect(fullButtons(html)).toEqual([])
  })

  it('la segreteria con un impegno: «Segreteria» di carta, e il pieno è «Ho consegnato»', async () => {
    const { html } = await io(EMAILS.board, {
      reserved: await withRoles(['office'], { memberNumber: '101' }),
      site: siteWithCommitments(),
    })
    expect(firstButton(html)).toContain('class="btn sec"')
    expect(fullButtons(html)).toEqual([
      '<button type="submit" class="btn" aria-label="Ho consegnato: Banco dei semi agli scambi">Ho consegnato</button>',
    ])
  })

  it('sotto «Segreteria» una riga dice con quale account entrare; chi non ha il tasto non la legge', async () => {
    const line = 'Entra con l’account della segreteria.'
    const office = await io(EMAILS.board, { reserved: await withRoles(['office']) })
    expect(main(office.html)).toMatch(new RegExp(`Segreteria\\s*</a>\\s*<p class="small">${line}</p>`))
    const board = await io(EMAILS.board, { reserved: await withRoles(['board']) })
    expect(visibleText(board.html)).not.toContain(line)
  })

  it('anche chi è insieme Direttivo e segreteria', async () => {
    const { html } = await io(EMAILS.board, { reserved: await withRoles(['board', 'office']) })
    expect(firstButton(html)).toContain(`href="${OFFICE_PAGE_URL}"`)
  })

  it.each([[['board']], [['rep']], [['keeper']], [['board', 'rep', 'keeper']]] as [Role[]][])(
    'chi non ha il ruolo segreteria (%j) non vede il tasto',
    async (roles) => {
      const { html } = await io(EMAILS.board, { reserved: await withRoles(roles) })
      expect(html).not.toContain(OFFICE_PAGE_URL)
      expect(main(html)).not.toMatch(/<a[^>]*>\s*Segreteria\s*<\/a>/)
    },
  )

  it('finché il motore non sa l’indirizzo della pagina, il tasto non c’è', async () => {
    const reserved = { ...(await withRoles(['office'])), officePageUrl: null }
    const { html } = await io(EMAILS.board, { reserved })
    expect(main(html)).not.toMatch(/<a[^>]*>\s*Segreteria\s*<\/a>/)
    expect(visibleText(html)).toContain('I tuoi ruoli')
  })

  it('«Segreteria» non compare mai nella barra, su nessuna pagina', async () => {
    const reserved = await withRoles(['board', 'office'])
    for (const path of ['/', '/cantieri', '/gruppi', '/io', '/riservata']) {
      const { html } = await requestPage(path, EMAILS.board, { reserved })
      expect(bar(html)).not.toBe('')
      expect(bar(html)).not.toContain('Segreteria')
      expect(bar(html)).not.toContain(OFFICE_PAGE_URL)
    }
  })

  it('dice da dove si entra nella Riservata', async () => {
    expect(visibleText((await io(EMAILS.board)).html)).toContain(
      'Per la Riservata entra sempre da rami-bussola.pages.dev: dal link dei soci non si vede.',
    )
  })

  it('non ha «Esci»: da Access non si esce da qui', async () => {
    const { html } = await io(EMAILS.rep)
    expect(html).not.toContain('action="/esci"')
    expect(visibleText(html)).not.toContain('Esci')
  })

  it('chi ha un numero socio che sta negli ingressi trova anche quota e causale', async () => {
    // Il rappresentante della prova è il socio 34, che negli ingressi c'è.
    const text = visibleText((await io(EMAILS.rep)).html)
    expect(text).toContain(`Vale fino al 31/3/${untilYear()}`)
    expect(text).toContain(`tesseramento socio ${untilYear()} n. 34`)
  })

  it('chi non ha un numero socio, o non sta negli ingressi, trova solo i ruoli', async () => {
    // Il Direttivo della prova è il socio 12, che negli ingressi non c'è.
    for (const reserved of [reservedFixture(), await withRoles(['board'])]) {
      const text = visibleText((await io(EMAILS.board, { reserved })).html)
      expect(text).toContain('Direttivo')
      expect(text).not.toContain('Vale fino al')
      expect(text).not.toContain('tesseramento socio')
    }
  })

  it('senza l’elenco degli ingressi i ruoli ci sono lo stesso', async () => {
    const { res, html } = await io(EMAILS.rep, { entry: null })
    expect(res.status).toBe(200)
    expect(visibleText(html)).toContain('Rappresentante del GdL Orti e Suoli')
    expect(visibleText(html)).not.toContain('Vale fino al')
  })

  it('finché i dati della Riservata non arrivano, lo dice a parole', async () => {
    const { res, html } = await io(EMAILS.board, { reserved: null })
    expect(res.status).toBe(200)
    expect(visibleText(html)).toContain('I tuoi ruoli non sono ancora arrivati dal Foglio.')
  })

  it('chi non sta in «Persone della Riservata» non la vede', async () => {
    expect((await io(EMAILS.outsider)).res.status).toBe(403)
  })
})
