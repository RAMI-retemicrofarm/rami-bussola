import { FINGERPRINT_VECTOR, normalizeEmail, RESERVED_KEY, type ReservedSnapshot } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from './identity.ts'
import app from './index.tsx'
import { RiservataPage } from './riservata.tsx'
import { daysAgo, EMAILS, membersFixture, requestPage, reservedFixture, testEnv, visibleText } from './testing.ts'
import { formatDay, formatEuro } from './ui.tsx'

// In locale Access non c'è: chi entra lo dice la mail di prova, che vale solo su localhost.
async function page(path: string, email?: string, snapshot: ReservedSnapshot | null = reservedFixture()) {
  const res = await app.request(
    `http://localhost:8788${path}`,
    { headers: email ? { 'X-Bussola-Prova-Mail': email } : {} },
    testEnv(snapshot ? { [RESERVED_KEY]: snapshot } : {}),
  )
  return { res, html: await res.text() }
}

/** La scheda di un cantiere, dal titolo alla fine dell'articolo. */
const card = (html: string, title: string) => {
  const start = html.indexOf(`>${title}<`)
  return start < 0 ? '' : html.slice(start, html.indexOf('</article>', start))
}

/**
 * Dove comincia il titolo di una sezione, con o senza l'id del salto; -1 se non c'è. Da TSb il titolo di un gruppo
 * della Riservata ha dopo il nome il suo numero («Impegni<span class="conto"> · 7</span>»).
 */
const headingAt = (html: string, title: string) => {
  const at = [`>${title}</h2>`, `>${title}<span class="conto">`].map((end) => html.indexOf(end)).find((i) => i >= 0)
  return at === undefined ? -1 : html.lastIndexOf('<h2', at)
}

/** Una sezione della Riservata, dal suo titolo al titolo dopo; gli spazi che non vanno a capo diventano spazi. */
const section = (html: string, title: string) => {
  const start = headingAt(html, title)
  if (start < 0) return ''
  const end = html.indexOf('<h2', start + 1)
  return html.slice(start, end < 0 ? undefined : end).replace(/\u00a0/g, ' ')
}

const today = () => daysAgo(0)

describe('l’impronta delle mail nella vetrina', () => {
  it('torna col vettore di prova condiviso col motore', async () => {
    expect(await sha256Hex(normalizeEmail(FINGERPRINT_VECTOR.email))).toBe(FINGERPRINT_VECTOR.fingerprint)
  })
})

describe('/cantieri', () => {
  it('elenca i cantieri aperti, ognuno col suo gruppo', async () => {
    const { res, html } = await page('/cantieri', EMAILS.board)
    expect(res.status).toBe(200)
    expect(html).toContain('<h1>Cantieri</h1>')
    for (const title of ['Rete dei mercati contadini', 'Scambio di semi autunnale', 'Sito dei prodotti locali'])
      expect(html).toContain(title)
    expect(card(html, 'Scambio di semi autunnale')).toContain('GdL Semi e Biodiversità')
  })

  it('un cantiere «in corso» si legge «Passo 2 di 4»', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(card(html, 'Rete dei mercati contadini')).toContain('In corso')
    expect(card(html, 'Rete dei mercati contadini')).toContain('passo 2 di 4')
  })

  it('un cantiere «chiuso» esce dall’elenco', async () => {
    const snapshot = reservedFixture()
    const closed = { ...snapshot.projects[0], stage: 'closed', title: 'Orto didattico' }
    const { html } = await page('/cantieri', EMAILS.board, {
      ...snapshot,
      projects: [...snapshot.projects, closed],
    } as never)
    expect(html).not.toContain('Orto didattico')
  })

  it('aggiornato oggi dice «Aggiornato oggi»', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(card(html, 'Rete dei mercati contadini')).toContain('Aggiornato oggi')
  })

  it('fermo o in ritardo dice «Da aggiornare», coi giorni dall’ultimo aggiornamento', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(card(html, 'Sito dei prodotti locali')).toContain('Da aggiornare · 30 giorni fa')
    expect(card(html, 'Scambio di semi autunnale')).toContain('Da aggiornare · 20 giorni fa')
    expect(card(html, 'Orto condiviso')).toContain('Aggiornato 29 giorni fa')
  })

  it('la scadenza passata dice da quanti giorni', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(card(html, 'Scambio di semi autunnale')).toContain('passata da 10 giorni')
  })

  // TSe, scelta del titolare del 2/12: l'ultima novità scritta nel Foglio si leggeva solo in Home, e solo per i tre
  // cantieri aggiornati più di recente. Ora sta sulla scheda di ogni cantiere, intera, dopo lo stato e prima del
  // prossimo passo.
  it('la scheda mostra l’ultima novità intera, dopo lo stato e prima del prossimo passo; senza novità la riga non c’è', async () => {
    const snapshot = reservedFixture()
    const news =
      'Il gruppo ha scelto le tre piazze dei mercati di primavera e ha scritto ai comuni per i permessi di giugno.'
    const projects = snapshot.projects.map((project, i) =>
      i === 0 ? { ...project, lastNews: news } : i === 1 ? { ...project, lastNews: '' } : project,
    )
    const { html } = await page('/cantieri', EMAILS.board, { ...snapshot, projects })
    const withNews = card(html, projects[0]!.title)
    expect(withNews).toContain(`<p class="novita"><span class="etichetta">Ultima novità:</span> ${news}</p>`)
    expect(withNews.indexOf('Ultima novità:')).toBeGreaterThan(withNews.indexOf('class="riga-stato"'))
    expect(withNews.indexOf('Ultima novità:')).toBeLessThan(withNews.indexOf('<dl class="dati">'))
    expect(card(html, projects[1]!.title)).not.toContain('Ultima novità')
    expect(card(html, projects[1]!.title)).not.toContain('class="novita"')
    expect(card(html, projects[2]!.title)).toContain('Ultima novità:</span> Abbiamo sentito sei produttori.')
  })

  // TSb: il rosso c'è solo col triangolo, anche accanto alla scadenza, dove prima era rosso e basta.
  it('il ritardo accanto alla scadenza è rosso col triangolo; senza ritardo niente rosso', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(card(html, 'Scambio di semi autunnale')).toContain(
      '<span class="bad"> · <span class="tri" aria-hidden="true"></span>passata da 10 giorni</span>',
    )
    expect(card(html, 'Rete dei mercati contadini')).not.toContain('class="bad"')
    expect(html.match(/<span class="bad">/g)).toHaveLength(
      html.match(/<span class="bad"> · <span class="tri"/g)!.length,
    )
  })

  describe('il rappresentante', () => {
    it('vede «Aggiorna il tuo gruppo» sui cantieri del suo GdL, col Modulo precompilato', async () => {
      const { html } = await page('/cantieri', EMAILS.rep)
      const project = reservedFixture().projects[0]
      expect(card(html, 'Rete dei mercati contadini')).toContain('Aggiorna il tuo gruppo')
      expect(card(html, 'Rete dei mercati contadini')).toContain(`href="${project?.updateUrl?.replace(/&/g, '&amp;')}"`)
    })

    it('non lo vede sui cantieri degli altri gruppi', async () => {
      const { html } = await page('/cantieri', EMAILS.rep)
      expect(card(html, 'Scambio di semi autunnale')).not.toContain('Aggiorna il tuo gruppo')
    })

    it('vede di che gruppo è referente, e «Aggiungi un cantiere» col Modulo senza cantiere', async () => {
      const { html } = await page('/cantieri', EMAILS.rep)
      expect(html).toContain('Sei referente di: GdL Orti e Suoli')
      const group = reservedFixture().groups.find((candidate) => candidate.id === 'GDL-orti')
      expect(html).toContain(`href="${group?.newProjectUrl?.replace(/&/g, '&amp;')}"`)
      expect(html).toContain('Aggiungi un cantiere')
    })

    it('vede i cantieri del suo gruppo per primi', async () => {
      const { html } = await page('/cantieri', EMAILS.rep)
      expect(html.indexOf('Orto condiviso')).toBeLessThan(html.indexOf('Sito dei prodotti locali'))
    })

    // Scelta del titolare del 30/11, «Pieno solo se è uno»: lo stesso tasto ripetuto su più schede è di carta su
    // ognuna; pieno solo quando nella lista mostrata ce n'è uno.
    describe('«Aggiorna il tuo gruppo», pieno solo se è uno', () => {
      /** I tasti «Aggiorna il tuo gruppo» del <main>, con la loro classe. */
      const updateButtons = (html: string) =>
        [...html.matchAll(/<a class="([^"]+)" href="[^"]*">Aggiorna il tuo gruppo</g)].map((m) => m[1])
      /** I tasti pieni del <main>: «btn» o «btn mini», senza «sec». */
      const filledButtons = (html: string) =>
        html.slice(html.indexOf('<main'), html.indexOf('</main>')).match(/class="btn( mini)?"/g) ?? []
      /** L'istantanea con un solo cantiere aperto nel gruppo del rappresentante. */
      const oneOfMine = () => {
        const snapshot = reservedFixture()
        const mine = snapshot.projects.filter((project) => project.groupId === 'GDL-orti')
        return { ...snapshot, projects: snapshot.projects.filter((project) => project !== mine[1]) }
      }

      it('col gruppo con due cantieri aperti i due tasti sono di carta, e nella pagina non c’è un tasto pieno', async () => {
        const { html } = await page('/cantieri', EMAILS.rep)
        expect(updateButtons(html)).toEqual(['btn sec', 'btn sec'])
        expect(filledButtons(html)).toEqual([])
      })

      it('con un cantiere solo del gruppo il tasto è uno, ed è pieno', async () => {
        const { html } = await page('/cantieri', EMAILS.rep, oneOfMine())
        expect(updateButtons(html)).toEqual(['btn'])
        expect(filledButtons(html)).toEqual(['class="btn"'])
      })

      it('col filtro «Il mio gruppo» lo stesso: due di carta, uno pieno', async () => {
        const two = (await page('/cantieri?filtro=mio', EMAILS.rep)).html
        expect(updateButtons(two)).toEqual(['btn sec', 'btn sec'])
        expect(filledButtons(two)).toEqual([])
        const one = (await page('/cantieri?filtro=mio', EMAILS.rep, oneOfMine())).html
        expect(updateButtons(one)).toEqual(['btn'])
        expect(filledButtons(one)).toEqual(['class="btn"'])
      })

      it('si contano i cantieri mostrati: con «Da aggiornare», se ne resta uno del gruppo, è pieno', async () => {
        const snapshot = reservedFixture()
        const mine = snapshot.projects.filter((project) => project.groupId === 'GDL-orti')
        const stale = { ...mine[0]!, updatedOn: daysAgo(40) }
        const projects = snapshot.projects.map((project) => (project === mine[0] ? stale : project))
        const { html } = await page('/cantieri?filtro=da-aggiornare', EMAILS.rep, { ...snapshot, projects })
        expect(updateButtons(html)).toEqual(['btn'])
      })

      it('la frase sopra resta vera: c’è un tasto su ogni cantiere mostrato del gruppo', async () => {
        const { html } = await page('/cantieri', EMAILS.rep)
        expect(html).toContain('Su ogni cantiere del tuo gruppo c’è «Aggiorna il tuo gruppo»')
        const shown = [...html.matchAll(/<article class="card" id="([^"]+)">/g)].map((m) => m[1])
        const mine = reservedFixture().projects.filter((project) => project.groupId === 'GDL-orti')
        expect(mine.every((project) => shown.includes(project.id) && !!project.updateUrl)).toBe(true)
        expect(updateButtons(html)).toHaveLength(mine.length)
      })
    })

    it('se il gruppo non ha cantieri, lo dice', async () => {
      const snapshot = reservedFixture()
      const projects = snapshot.projects.filter((project) => project.groupId !== 'GDL-orti')
      const { html } = await page('/cantieri', EMAILS.rep, { ...snapshot, projects })
      expect(html).toContain('Questo gruppo non ha ancora cantieri.')
      expect(html).toContain('Aggiungi un cantiere')
    })
  })

  describe('i filtri', () => {
    /** I titoli dei cantieri sulla pagina, nell'ordine. */
    const titles = (html: string) => [...html.matchAll(/<h2 class="scheda-titolo">([^<]+)<\/h2>/g)].map((m) => m[1])
    /** Le voci dei filtri, coi loro indirizzi; quella scelta ha aria-current. */
    const filters = (html: string) =>
      [
        ...(html.match(/<nav class="filtri"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/<a href="([^"]+)"([^>]*)>([^<]+)</g),
      ].map((m) => [m[1]?.replace(/&amp;/g, '&'), m[3], m[2]?.includes('aria-current="page"')])

    it('Tutti e Da aggiornare per tutti; «Tutti» è scelto all’inizio', async () => {
      const { html } = await page('/cantieri', EMAILS.board)
      expect(filters(html)).toEqual([
        ['/cantieri', 'Tutti (4)', true],
        ['/cantieri?filtro=da-aggiornare', 'Da aggiornare (2)', false],
      ])
    })

    it('«Il mio gruppo» c’è per il rappresentante, e mostra solo i cantieri del suo GdL', async () => {
      const { html } = await page('/cantieri?filtro=mio', EMAILS.rep)
      expect(filters(html)).toEqual([
        ['/cantieri', 'Tutti (4)', false],
        ['/cantieri?filtro=mio', 'Il mio gruppo (2)', true],
        ['/cantieri?filtro=da-aggiornare', 'Da aggiornare (2)', false],
      ])
      expect(titles(html)).toEqual(['Orto condiviso', 'Rete dei mercati contadini'])
    })

    it('«Da aggiornare» mostra i cantieri fermi o in ritardo, e solo quelli', async () => {
      const { html } = await page('/cantieri?filtro=da-aggiornare', EMAILS.board)
      // In ritardo di 10 giorni il primo, fermo da 30 il secondo; aggiornati 29 giorni fa e oggi gli altri.
      expect(titles(html)).toEqual(['Sito dei prodotti locali', 'Scambio di semi autunnale'])
      expect(card(html, 'Sito dei prodotti locali')).toContain('Da aggiornare')
      expect(card(html, 'Scambio di semi autunnale')).toContain('Da aggiornare')
    })

    it('senza cantieri da aggiornare lo dice', async () => {
      const snapshot = reservedFixture()
      const projects = snapshot.projects.map((project) => ({ ...project, updatedOn: today(), dueOn: null }))
      const { html } = await page('/cantieri?filtro=da-aggiornare', EMAILS.board, { ...snapshot, projects })
      expect(html).toContain('Nessun cantiere da aggiornare.')
    })

    it('«Il mio gruppo» per chi non è rappresentante, o un filtro che non c’è, vale «Tutti»', async () => {
      for (const path of ['/cantieri?filtro=mio', '/cantieri?filtro=boh'])
        expect(titles((await page(path, EMAILS.board)).html)).toHaveLength(4)
    })

    it('ogni cantiere ha il suo id, per i risultati della ricerca', async () => {
      const { html } = await page('/cantieri', EMAILS.board)
      expect(html).toContain('<article class="card" id="CAN-0001">')
    })
  })

  it('chi ha un ruolo ma non è rappresentante non vede il tasto', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(html).not.toContain('Aggiorna il tuo gruppo')
  })

  it('senza istantanea lo dice a parole', async () => {
    const { res, html } = await page('/cantieri', undefined, null)
    expect(res.status).toBe(200)
    expect(html).toContain('I cantieri non sono ancora arrivati dal Foglio. Riprova fra qualche minuto.')
  })
})

describe('/riservata', () => {
  it('dice dove sei e chi può vederla', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html).toContain('Solo Direttivo, Coordinamento e segreteria')
    expect(html).toContain('<h1>Riservata</h1>')
  })

  it('un cantiere aggiornato 30 giorni fa è «Fermo da 30 giorni»; a 29 giorni non compare', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(card(html, 'Sito dei prodotti locali')).toContain('Fermo da 30 giorni')
    expect(html).not.toContain('Orto condiviso')
  })

  it('un cantiere con la scadenza passata da 10 giorni è «In ritardo di 10 giorni»', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(card(html, 'Scambio di semi autunnale')).toContain('In ritardo di 10 giorni')
  })

  it('in cima, quanti cantieri sono fermi o in ritardo', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html).toMatch(/<b>2<\/b>\s*cantieri fermi o in ritardo/)
  })

  it('un cantiere che chiede aiuto compare, con la richiesta', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const help = html.slice(html.indexOf('Chiedono aiuto'))
    expect(help).toContain('Scambio di semi autunnale')
    expect(help).toContain('Ci serve qualcuno che porti i tavoli.')
  })

  it('senza cantieri fermi né richieste di aiuto, lo dice', async () => {
    const snapshot = reservedFixture()
    const projects = snapshot.projects
      .filter((project) => project.id === 'CAN-0001')
      .map((project) => ({ ...project, helpWanted: '' }))
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, projects })
    expect(html).toContain('Nessun cantiere fermo o in ritardo.')
    expect(html).toContain('Nessun cantiere chiede aiuto.')
  })

  it('in fondo, «Aggiornato il …» con la data dell’istantanea, fuori dai gruppi e attenuato', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html).toContain('<p class="piccolo">Aggiornato il 18 ottobre 2026 alle 21:40.</p>')
    expect(html.indexOf('Aggiornato il 18 ottobre')).toBeGreaterThan(html.lastIndexOf('</details>'))
  })

  // TSb: le righe stanno sotto il loro titolo, senza la scatola; il contorno resta ai riquadri dei numeri.
  it('nessun elenco in una scatola: le righe dei gruppi stanno in «righe», il contorno solo ai riquadri dei numeri', async () => {
    const { html } = await requestPage('/riservata', EMAILS.board)
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
    expect(main).not.toContain('<div class="card"')
    expect(main).not.toContain('<section class="card"')
    // Ogni «card» che resta è un riquadro dei numeri: un <p> dentro «numeri».
    const cards = [...main.matchAll(/<(\w+) class="card[ "]/g)].map((m) => m[1])
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((tag) => tag === 'p')).toBe(true)
    for (const at of [...main.matchAll(/<p class="card[ "]/g)].map((m) => m.index!))
      expect(main.lastIndexOf('<div class="numeri">', at)).toBeGreaterThan(main.lastIndexOf('</div>', at))
    // Cantieri, aiuto, scadenze, da approvare, impegni, delibere, questioni, budget.
    expect(main.match(/<div class="righe">/g)!.length).toBeGreaterThanOrEqual(8)
  })

  it('senza istantanea lo dice a parole', async () => {
    const { html } = await page('/riservata', EMAILS.board, null)
    expect(html).toContain('I dati della Riservata non sono ancora arrivati dal Foglio. Riprova fra qualche minuto.')
  })

  it('l’istantanea che arriva da KV con dati rovinati non rompe la pagina', async () => {
    const res = await app.request('http://localhost:8788/riservata', {}, testEnv({ [RESERVED_KEY]: 'non è json' }))
    expect(res.status).toBe(200)
  })
})

describe('gli euro', () => {
  it('interi senza decimali, col punto delle migliaia anche sotto i 10.000', () => {
    expect(formatEuro(1200)).toBe('1.200\u00a0€')
    expect(formatEuro(27780)).toBe('27.780\u00a0€')
    expect(formatEuro(0)).toBe('0\u00a0€')
  })

  it('con i centesimi, sempre due cifre', () => {
    expect(formatEuro(4771.5)).toBe('4.771,50\u00a0€')
    expect(formatEuro(10271.499999)).toBe('10.271,50\u00a0€')
  })
})

describe('/riservata, i tre numeri in cima', () => {
  it('cantieri fermi o in ritardo, scadenze nei prossimi 30 giorni, scadenze senza nessuno', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const top = html.slice(html.indexOf('class="numeri"'), html.indexOf('<h2'))
    expect(top).toMatch(/<b>2<\/b>\s*cantieri fermi o in ritardo/)
    expect(top).toMatch(/<b>3<\/b>\s*scadenze nei prossimi 30 giorni/)
    expect(top).toMatch(/<b>1<\/b>\s*scadenza senza nessuno/)
  })

  it('al singolare con una scadenza, al plurale con due senza nessuno', async () => {
    const snapshot = reservedFixture()
    const deadlines = snapshot.deadlines
      .filter((item) => item.id === 'SCA-0003')
      .flatMap((item) => [item, { ...item, id: 'SCA-0010', dueOn: daysAgo(2), kind: 'duty' as const }])
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, deadlines })
    expect(html).toMatch(/<b>1<\/b>\s*scadenza nei prossimi 30 giorni/)
    expect(html).toMatch(/<b>2<\/b>\s*scadenze senza nessuno/)
  })

  // TSb: il rosso c'è solo col triangolo, anche nel riquadro.
  it('le scadenze senza nessuno, se ce n’è, sono in rosso col triangolo; a zero il riquadro è d’inchiostro', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html).toContain(
      '<p class="card allerta"><span class="tri" aria-hidden="true"></span><b>1</b> scadenza senza nessuno</p>',
    )
    const owned = reservedFixture()
    owned.deadlines = owned.deadlines.map((item) => ({ ...item, ownerRole: item.ownerRole || 'il segretario' }))
    const none = (await page('/riservata', EMAILS.board, owned)).html
    expect(none).toContain('<p class="card"><b>0</b> scadenze senza nessuno</p>')
    expect(none).not.toContain('allerta')
  })
  it('sotto i numeri, in rosso e a parole, quanti adempimenti sono in ritardo', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const top = html.slice(html.indexOf('class="numeri"'), html.indexOf('<h2'))
    expect(top).toMatch(/class="stato bad"><span class="tri" aria-hidden="true"><\/span>1 adempimento in ritardo</)
  })

  it('con due adempimenti in ritardo è al plurale; senza, la riga non c’è', async () => {
    const snapshot = reservedFixture()
    const [late] = snapshot.deadlines
    const two = [...snapshot.deadlines, { ...late!, id: 'SCA-0011', kind: 'tax' as const, dueOn: daysAgo(2) }]
    expect((await page('/riservata', EMAILS.board, { ...snapshot, deadlines: two })).html).toContain(
      '2 adempimenti in ritardo',
    )
    const none = snapshot.deadlines.filter((item) => item.id !== late!.id)
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, deadlines: none })
    expect(html).not.toMatch(/adempiment[oi] in ritardo</)
  })
})

/** I gruppi della Riservata, nell'ordine: l'id, se è aperto, e dalla testata il nome, il numero e le righe rosse. */
const groups = (html: string) =>
  [...html.matchAll(/<details class="sezione" id="([^"]+)"([^>]*)><summary>(.*?)<\/summary>/gs)].map(
    ([, id, attributes, summary]) => ({
      id: id!,
      open: /\bopen\b/.test(attributes!),
      summary: summary!,
      title: summary!.match(/<h2 class="testa">([^<]*)/)?.[1],
      count: summary!.match(/<span class="conto"> · (\d+)<\/span><\/h2>/)?.[1] ?? null,
      alerts: [
        ...summary!.matchAll(/<span class="stato bad"><span class="tri" aria-hidden="true"><\/span>([^<]+)<\/span>/g),
      ].map((m) => m[1]),
    }),
  )

/** Un gruppo della Riservata, dal suo «details» al gruppo dopo, o alla riga «Aggiornato il …» in fondo. */
const group = (html: string, id: string) => {
  const start = html.indexOf(`<details class="sezione" id="${id}"`)
  if (start < 0) return ''
  const next = html.indexOf('<details class="sezione"', start + 1)
  return html.slice(start, next < 0 ? html.indexOf('<p class="piccolo">Aggiornato il', start) : next)
}

/** Quante righe del gruppo dicono quello stato rosso, col triangolo. */
const redRows = (html: string, words: string) =>
  [...html.matchAll(/<article[\s\S]*?<\/article>/g)].filter(([row]) =>
    row.includes(`class="stato bad"><span class="tri" aria-hidden="true"></span>${words}`),
  ).length

// Dalla prova in cinque del 26/10 Direttivo e segretario scorrevano troppo, e c'erano i salti in cima. In TSb, scelta
// del titolare del 29/11, la Riservata lunga 13,4 schermi diventa nove gruppi chiusi che fanno da indice: il nome, il
// numero e, in rosso col triangolo, quante righe chiedono di agire. I salti non ci sono più.
describe('/riservata, i gruppi', () => {
  it('nove gruppi chiusi, nell’ordine e coi loro id, ognuno col nome, il numero e ciò che chiede di agire', async () => {
    const { html } = await requestPage('/riservata', EMAILS.board)
    expect(groups(html).map(({ id, title, count, alerts }) => [id, title, count, alerts])).toEqual([
      ['cantieri', 'Cantieri fermi o in ritardo', '2', ['1 in ritardo']],
      ['aiuto', 'Chiedono aiuto', '1', []],
      // TSe: «Scadenze», e non più «Scadenze dei prossimi 30 giorni»; il numero conta anche le passate.
      ['scadenze', 'Scadenze', '5', ['1 in ritardo', '1 senza nessuno']],
      ['approvare', 'Da approvare', '2', []],
      ['impegni', 'Impegni', '7', ['1 compenso senza scheda']],
      ['soci', 'Soci', '150', []],
      ['delibere', 'Ultime delibere', '7', []],
      ['questioni', 'Questioni aperte', '3', ['1 senza nessuno']],
      ['budget', 'Budget per cantiere e impegno', '3', []],
    ])
    expect(groups(html).some(({ open }) => open)).toBe(false)
  })

  it('i salti in cima non ci sono più; sopra i gruppi restano il titolo, i tre numeri e gli adempimenti in ritardo', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html).not.toContain('class="salti"')
    expect(html).not.toContain('Su questa pagina')
    const first = html.indexOf('<details class="sezione"')
    expect(html.indexOf('<h1>Riservata</h1>')).toBeLessThan(html.indexOf('class="numeri"'))
    expect(html.indexOf('class="numeri"')).toBeLessThan(html.indexOf('1 adempimento in ritardo'))
    expect(html.indexOf('1 adempimento in ritardo')).toBeLessThan(first)
    expect(html.indexOf('<h2')).toBeGreaterThan(first)
  })

  it('nella testata solo testo, il titolo e degli span: niente paragrafi, blocchi, link né tasti', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    for (const { id, summary } of groups(html)) {
      expect(summary, id).toMatch(
        /^<h2 class="testa">[^<]+(<span class="conto"> · \d+<\/span>)?<\/h2>(<span class="stato bad"><span class="tri" aria-hidden="true"><\/span>[^<]+<\/span>)*$/,
      )
      expect(summary, id).not.toMatch(/<(p|div|a|button|ul|ol|section|article)[\s>]/)
    }
  })

  it('il numero è quello delle righe del gruppo, e la riga rossa quello delle sue righe rosse', async () => {
    const { html } = await requestPage('/riservata', EMAILS.board)
    for (const { id, count } of groups(html).filter(({ id }) => id !== 'soci'))
      expect(group(html, id).match(/<article/g)?.length ?? 0, id).toBe(Number(count))
    const [cantieri, , scadenze, , impegni, , , questioni] = groups(html)
    expect(cantieri!.alerts).toEqual([`${redRows(group(html, 'cantieri'), 'In ritardo di')} in ritardo`])
    expect(scadenze!.alerts).toEqual([
      `${redRows(group(html, 'scadenze'), 'In ritardo di')} in ritardo`,
      `${redRows(group(html, 'scadenze'), 'Nessuno la segue')} senza nessuno`,
    ])
    expect(impegni!.alerts).toEqual([
      `${redRows(group(html, 'impegni'), 'Compenso senza scheda approvata')} compenso senza scheda`,
    ])
    expect(questioni!.alerts).toEqual([`${redRows(group(html, 'questioni'), 'Nessuno la segue')} senza nessuno`])
  })

  it('a zero il numero si scrive, e la riga rossa non c’è', async () => {
    const snapshot = reservedFixture()
    const { html } = await page('/riservata', EMAILS.board, {
      ...snapshot,
      projects: snapshot.projects.filter((project) => project.id === 'CAN-0001'),
      deadlines: snapshot.deadlines.filter((item) => item.ownerRole && item.dueOn >= daysAgo(0)),
      commitments: [],
      issues: [],
    })
    const byId = Object.fromEntries(groups(html).map((item) => [item.id, item]))
    expect(byId.cantieri).toMatchObject({ count: '0', alerts: [] })
    expect(byId.scadenze).toMatchObject({ alerts: [] })
    expect(byId.impegni).toMatchObject({ count: '0', alerts: [] })
    expect(byId.questioni).toMatchObject({ count: '0', alerts: [] })
    expect(visibleText(byId.questioni!.summary).trim()).toBe('Questioni aperte · 0')
    expect(group(html, 'questioni')).toContain('Nessuna questione aperta.')
    expect(html).not.toContain('<span class="stato bad">')
  })

  it('più righe rosse si dicono al plurale', async () => {
    const snapshot = reservedFixture()
    snapshot.issues = snapshot.issues.map((issue) => ({ ...issue, ownerRole: '' }))
    snapshot.commitments = snapshot.commitments.map((item) => (item.id === 'IMP-0001' ? { ...item, spent: 300 } : item))
    const byId = Object.fromEntries(
      groups((await page('/riservata', EMAILS.board, snapshot)).html).map((g) => [g.id, g]),
    )
    expect(byId.questioni!.alerts).toEqual(['3 senza nessuno'])
    expect(byId.impegni!.alerts).toEqual(['2 compensi senza scheda'])
  })

  it('i soci senza i numeri, o senza l’anagrafica, non hanno un numero sul titolo', async () => {
    const empty = {
      ...membersFixture(),
      counts: { inGoodStanding: 0, paidAhead: 0, dueForRenewal: 0, notInGoodStanding: 0, left: 0, members: 0 },
    }
    for (const members of [null, empty]) {
      const soci = groups((await requestPage('/riservata', EMAILS.board, { members })).html).find(
        ({ id }) => id === 'soci',
      )
      expect(soci).toMatchObject({ title: 'Soci', count: null, alerts: [] })
      expect(soci!.summary).toBe('<h2 class="testa">Soci</h2>')
    }
  })

  // TSb, 30/11: in cima solo il quadro; chi aggiorna cosa si legge in fondo, dopo l'ultimo gruppo.
  const WHO_UPDATES =
    '<p class="piccolo">Cantieri e richieste d’aiuto li aggiornano i rappresentanti dei GdL, gli impegni chi li propone e chi li prende, il resto la segreteria e il tesoriere.</p>'

  it('il sottotitolo è solo «Il quadro dell’associazione.»', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html).toContain('<p class="sub">Il quadro dell’associazione.</p>')
    expect(html.match(/<p class="sub">/g)).toHaveLength(1)
  })

  it('chi aggiorna cosa sta in fondo, dopo l’ultimo gruppo, una volta sola', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(html.split(WHO_UPDATES)).toHaveLength(2)
    expect(html.indexOf(WHO_UPDATES)).toBeGreaterThan(html.lastIndexOf('</details>'))
    expect(html.indexOf(WHO_UPDATES)).toBeGreaterThan(html.indexOf('id="budget"'))
  })

  it('senza i dati, il sottotitolo corto e niente frase in fondo', async () => {
    const { html } = await page('/riservata', EMAILS.board, null)
    expect(html).toContain('<p class="sub">Il quadro dell’associazione.</p>')
    expect(html).not.toContain('li aggiornano i rappresentanti')
  })
})

describe('/riservata, i cantieri aggiornati (O4)', () => {
  it('dati 15 cantieri aperti, 12 aggiornati da meno di 30 giorni: «12 su 15 (80%)»', async () => {
    const snapshot = reservedFixture()
    const base = snapshot.projects[0]!
    const projects = Array.from({ length: 15 }, (_, i) => ({
      ...base,
      id: `CAN-${100 + i}`,
      title: `Cantiere ${i}`,
      updatedOn: daysAgo(i < 12 ? 29 : 30),
    }))
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, projects })
    const projectsSection = section(html, 'Cantieri fermi o in ritardo')
    expect(projectsSection).toContain('Cantieri aggiornati da meno di 30 giorni: 12 su 15 (80%)')
    expect(projectsSection).toMatch(
      /class="stato ok"><span class="dot pieno" aria-hidden="true"><\/span>Obiettivo raggiunto/,
    )
  })

  it('sotto l’80% dice l’obiettivo, col cerchio vuoto e senza rosso', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    expect(section(html, 'Cantieri fermi o in ritardo')).toMatch(
      /class="stato warn"><span class="dot" aria-hidden="true"><\/span>Obiettivo: almeno l’80%/,
    )
  })

  it('sta subito sotto il titolo, prima dell’elenco', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const projects = section(html, 'Cantieri fermi o in ritardo')
    expect(projects).toContain('Cantieri aggiornati da meno di 30 giorni: 3 su 4 (75%)')
    expect(projects.indexOf('Cantieri aggiornati')).toBeLessThan(projects.indexOf('Scambio di semi autunnale'))
  })

  it('senza cantieri aperti lo dice', async () => {
    const { html } = await page('/riservata', EMAILS.board, { ...reservedFixture(), projects: [] })
    expect(section(html, 'Cantieri fermi o in ritardo')).toContain('Nessun cantiere aperto.')
    expect(html).not.toContain('Cantieri aggiornati da meno')
  })
})

describe('/riservata, le scadenze', () => {
  /** Un titoletto delle scadenze: un titolo h3 con l'aspetto delle etichette (TSe, dalla revisione). */
  const label = (text: string) => `<h3 class="gruppo">${text}</h3>`

  // TSe, scelta del titolare del 2/12: «In ritardo» stava anche sopra la misura passata, che la riga chiama «Passata da
  // 4 giorni», col pallino e senza rosso. Ogni titoletto dice ora ciò che dicono le sue righe, e la misura va sotto
  // «Passate». Prima questa prova voleva la misura sotto «In ritardo»; il gruppo si chiama «Scadenze».
  it('con un ritardo e una misura passata l’elenco si divide in «In ritardo», «Passate» e «Nei prossimi 30 giorni», e l’ultima parte torna col numero', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const list = section(html, 'Scadenze')
    const late = list.indexOf(label('In ritardo'))
    const past = list.indexOf(label('Passate'))
    const next = list.indexOf(label('Nei prossimi 30 giorni'))
    expect(late).toBeGreaterThan(-1)
    expect(past).toBeGreaterThan(late)
    expect(next).toBeGreaterThan(past)
    expect(list.slice(late, past).match(/<article/g)).toHaveLength(1)
    expect(list.slice(late, past)).toContain('<h4>Quota annuale all’ente di normazione</h4>')
    expect(list.slice(late, past)).toContain('In ritardo di 5 giorni')
    expect(list.slice(past, next).match(/<article/g)).toHaveLength(1)
    expect(list.slice(past, next)).toContain('Contare i messaggi senza risposta')
    expect(list.slice(past, next)).not.toContain('In ritardo di')
    expect(list.slice(next).match(/<article/g)).toHaveLength(3)
    expect(html).toMatch(/<b>3<\/b>\s*scadenze nei prossimi 30 giorni/)
  })

  // TSe: i 30 giorni li dice il titoletto delle prossime, che c'è anche quando niente è passato, perché il titolo del
  // gruppo è solo «Scadenze». Prima, senza passate, l'elenco era uno solo e senza titoletti.
  it('senza nulla di passato c’è il solo titoletto delle prossime, con tante righe quante ne conta la carta in cima', async () => {
    const snapshot = reservedFixture()
    const deadlines = snapshot.deadlines.filter((item) => item.dueOn >= daysAgo(0))
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, deadlines })
    const list = section(html, 'Scadenze')
    expect(list).not.toContain('>In ritardo<')
    expect(list).not.toContain('>Passate<')
    expect(list.match(/class="gruppo"/g)).toHaveLength(1)
    const next = list.indexOf(label('Nei prossimi 30 giorni'))
    expect(next).toBeGreaterThan(-1)
    expect(next).toBeLessThan(list.indexOf('<article'))
    expect(list.slice(next).match(/<article/g)).toHaveLength(3)
    expect(html).toMatch(/<b>3<\/b>\s*scadenze nei prossimi 30 giorni/)
  })

  it('con le sole misure passate non c’è «In ritardo», né sul titolo né fra le righe', async () => {
    const snapshot = reservedFixture()
    const deadlines = snapshot.deadlines.filter((item) => item.what !== 'Quota annuale all’ente di normazione')
    const list = section((await page('/riservata', EMAILS.board, { ...snapshot, deadlines })).html, 'Scadenze')
    expect(list).not.toContain('In ritardo')
    expect(list).not.toContain('in ritardo</span>')
    const measure = list.indexOf('Contare i messaggi senza risposta')
    expect(list.indexOf(label('Passate'))).toBeGreaterThan(-1)
    expect(list.indexOf(label('Passate'))).toBeLessThan(measure)
    expect(list.indexOf(label('Nei prossimi 30 giorni'))).toBeGreaterThan(measure)
  })

  it('con le passate e niente in arrivo resta la frase, senza il titoletto delle prossime', async () => {
    const snapshot = reservedFixture()
    const deadlines = snapshot.deadlines.filter((item) => item.dueOn < daysAgo(0))
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, deadlines })
    const list = section(html, 'Scadenze')
    expect(list).toContain(label('In ritardo'))
    expect(list).toContain(label('Passate'))
    expect(list).not.toContain('>Nei prossimi 30 giorni<')
    expect(list.indexOf('<p>Nessuna scadenza nei prossimi 30 giorni.</p>')).toBeGreaterThan(
      list.lastIndexOf('</article>'),
    )
    expect(html).toMatch(/<b>0<\/b>\s*scadenze nei prossimi 30 giorni/)
  })

  const deadlines = async () => section((await page('/riservata', EMAILS.board)).html, 'Scadenze')

  // TSe, dalla revisione (accessibilità): i titoletti erano paragrafi, e chi passa da un titolo all'altro col lettore di
  // schermo non incontrava «Nei prossimi 30 giorni», uscito dal titolo del gruppo. Ora sono titoli, un livello sotto
  // quello del gruppo (h2), e le righe stanno un livello sotto i titoletti.
  it('i titoletti sono titoli (h3), e le righe delle scadenze stanno un livello sotto (h4)', async () => {
    const list = await deadlines()
    expect(list.match(/<h3 class="gruppo">/g)).toHaveLength(3)
    expect(list.match(/<h4>/g)?.length).toBeGreaterThan(0)
    expect(list.match(/<h4>/g)).toHaveLength(list.match(/<article/g)?.length ?? 0)
    expect(list).not.toContain('<p class="gruppo">')
    expect(list).not.toContain('<h3>')
  })

  it('una scadenza fra 30 giorni c’è; fra 31, già fatta o un bando scaduto no', async () => {
    const list = await deadlines()
    expect(list).toContain('Bando regionale per la formazione')
    expect(list).toContain('Convocazione dell’Assemblea')
    expect(list).not.toContain('Save the date del Raduno')
    expect(list).not.toContain('Rinnovo dell’assicurazione')
    expect(list).not.toContain('Versamento delle ritenute')
    expect(list).not.toContain('Bando per i mercati contadini')
  })

  it('ogni scadenza dice il tipo e la data', async () => {
    const list = await deadlines()
    expect(card(list, 'Bando regionale per la formazione')).toContain(`Bando · ${formatDay(daysAgo(-30), today())}`)
    expect(card(list, 'Convocazione dell’Assemblea')).toContain(`Assemblea · ${formatDay(daysAgo(-12), today())}`)
  })

  it('mostra il ruolo di chi la segue', async () => {
    const list = await deadlines()
    expect(card(list, 'Convocazione dell’Assemblea')).toContain('Segue: il tesoriere')
    expect(card(list, 'Bando regionale per la formazione')).toContain('Segue: una persona di Struttura')
  })

  it('senza nessuno dice «Nessuno la segue», col triangolo rosso', async () => {
    const row = card(await deadlines(), 'Nomina per la piattaforma della newsletter')
    expect(row).toMatch(/class="stato bad"><span class="tri" aria-hidden="true"><\/span>Nessuno la segue/)
    expect(row).not.toContain('Segue:')
  })

  it('l’adempimento in ritardo sta in cima, in rosso e a parole', async () => {
    const list = await deadlines()
    const first = list.indexOf('<article')
    expect(list.indexOf('Quota annuale all’ente di normazione')).toBeGreaterThan(first)
    expect(list.indexOf('Quota annuale all’ente di normazione')).toBeLessThan(list.indexOf('<article', first + 1))
    const row = card(list, 'Quota annuale all’ente di normazione')
    expect(row).toMatch(/class="stato bad"><span class="tri" aria-hidden="true"><\/span>In ritardo di 5 giorni/)
    expect(row).toContain(`Adempimento · ${formatDay(daysAgo(5), today())}`)
  })

  it('una misura passata dice da quanti giorni, senza rosso', async () => {
    const row = card(await deadlines(), 'Contare i messaggi senza risposta')
    expect(row).toMatch(/class="stato warn"><span class="dot" aria-hidden="true"><\/span>Passata da 4 giorni/)
    expect(row).toContain('Misura · ')
    expect(row).not.toContain('bad')
  })

  it('in fondo, gli adempimenti fatti in ritardo nell’anno (O7)', async () => {
    expect(await deadlines()).toContain(`Adempimenti fatti in ritardo nel ${today().slice(0, 4)}: 1`)
  })

  it('a gennaio c’è anche l’anno appena chiuso, per copiare O7 fino al 31/1', async () => {
    const duty = (id: string, dueOn: string, doneOn: string) =>
      ({ id, what: id, kind: 'duty', dueOn, ownerRole: 'il tesoriere', doneOn }) as const
    const snapshot = {
      ...reservedFixture(),
      deadlines: [duty('SCA-a', '2027-12-20', '2028-01-05'), duty('SCA-b', '2028-01-03', '2028-01-04')],
    }
    const render = async (day: string) => (<RiservataPage snapshot={snapshot} today={day} />).toString()
    const january = await render('2028-01-31')
    expect(january).toContain('Adempimenti fatti in ritardo nel 2028: 1')
    expect(january).toContain('Adempimenti fatti in ritardo nel 2027: 1')
    expect(await render('2028-02-01')).not.toContain('nel 2027')
  })

  // TSe: il gruppo si chiama «Scadenze», e senza righe non ha titoletti.
  it('senza scadenze lo dice, e i numeri in cima sono zero', async () => {
    const { html } = await page('/riservata', EMAILS.board, { ...reservedFixture(), deadlines: [] })
    expect(section(html, 'Scadenze')).toContain('Nessuna scadenza nei prossimi 30 giorni.')
    expect(section(html, 'Scadenze')).not.toContain('class="gruppo"')
    expect(html).toMatch(/<b>0<\/b>\s*scadenze nei prossimi 30 giorni/)
    expect(html).toMatch(/<b>0<\/b>\s*scadenze senza nessuno/)
  })
})

describe('/riservata, le delibere', () => {
  const resolutions = async () => section((await page('/riservata', EMAILS.board)).html, 'Ultime delibere')

  it('quelle degli ultimi 12 mesi, dalla più recente', async () => {
    const list = await resolutions()
    const order = [
      'Calendario dei mercati di primavera',
      'Spesa per il webinar sui suoli',
      'Quote associative',
      'Bilancio preventivo',
      'Adesione alla campagna sui semi',
      'Regolamento dei gruppi di lavoro',
      'Apertura del conto per le donazioni',
    ].map((subject) => list.indexOf(`>${subject}<`))
    expect(order.every((position) => position > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(list).not.toContain('Deleghe bancarie')
  })

  // TSb: la riga si apre dal titolo, che porta al Drive; il tasto «Apri il verbale» non c'è più.
  it('con organo, data, ratifica, e il titolo che porta al verbale nel Drive', async () => {
    const list = await resolutions()
    const row = card(list, 'Calendario dei mercati di primavera')
    expect(row).toContain(
      `Coordinamento · ${formatDay(daysAgo(10), today())} · ratificata il ${formatDay(daysAgo(4), today())}`,
    )
    // Il nome del link è il titolo della delibera, e dice dove porta a chi usa un lettore di schermo.
    expect(list).toContain(
      '<h3><a class="voce" href="https://drive.google.com/file/d/verbale-10/view">Calendario dei mercati di primavera<span class="vh"> · apri il verbale</span></a></h3>',
    )
    expect(list).not.toMatch(/Apri il verbale/)
    expect(list.match(/<a class="voce"/g)).toHaveLength(list.match(/<span class="vh"> · apri il verbale</g)!.length)
  })

  it('senza link dice «Verbale non ancora nel Drive», e il titolo resta semplice', async () => {
    const list = await resolutions()
    const row = card(list, 'Spesa per il webinar sui suoli')
    expect(row).toMatch(/class="stato warn"><span class="dot" aria-hidden="true"><\/span>Verbale non ancora nel Drive/)
    expect(list).toContain('<h3>Spesa per il webinar sui suoli</h3>')
    expect(row).not.toContain('verbale</span>')
    expect(row).not.toContain('ratificata')
  })

  it('se ne vedono cinque, le altre stanno dietro «Le altre 2 delibere degli ultimi 12 mesi», dentro il gruppo', async () => {
    const list = await resolutions()
    // Da TSb anche il gruppo è un «details»: quello delle altre delibere è il suo, «altre».
    const details = list.indexOf('<details class="altre">')
    expect(details).toBeGreaterThan(list.indexOf('</summary>'))
    expect(list).toContain('<summary>Le altre 2 delibere degli ultimi 12 mesi</summary>')
    expect(list.indexOf('Adesione alla campagna sui semi')).toBeLessThan(details)
    expect(list.indexOf('Regolamento dei gruppi di lavoro')).toBeGreaterThan(details)
  })

  it('una sola in più si dice al singolare', async () => {
    const snapshot = reservedFixture()
    const resolutions = snapshot.resolutions.filter((item) => item.subject !== 'Regolamento dei gruppi di lavoro')
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, resolutions })
    expect(html).toContain('<summary>L’altra delibera degli ultimi 12 mesi</summary>')
  })

  it('cinque o meno, niente da aprire', async () => {
    const snapshot = reservedFixture()
    // Da TSb, 30/11, anche «Impegni» oltre cinque ha i suoi «altre»: qui gli impegni sono cinque, perché si contino
    // solo le delibere.
    const { html } = await page('/riservata', EMAILS.board, {
      ...snapshot,
      resolutions: snapshot.resolutions.slice(0, 5),
      commitments: snapshot.commitments.slice(0, 5),
    })
    // Da TSb i nove gruppi sono «details»: non c'è quello delle altre delibere.
    expect(html).not.toContain('<details class="altre"')
    expect(html.match(/<details/g)).toHaveLength(9)
  })

  it('senza delibere lo dice', async () => {
    const { html } = await page('/riservata', EMAILS.board, { ...reservedFixture(), resolutions: [] })
    expect(section(html, 'Ultime delibere')).toContain('Nessuna delibera negli ultimi 12 mesi.')
  })
})

describe('/riservata, le questioni aperte', () => {
  it('ognuna con da quando e chi la segue, o «Nessuno la segue»', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const list = section(html, 'Questioni aperte')
    expect(card(list, 'Diritti dei soci sostenitori')).toContain(`Aperta dal ${formatDay(daysAgo(50), today())}`)
    expect(card(list, 'Diritti dei soci sostenitori')).toContain('Segue: una persona del Direttivo')
    expect(card(list, 'Codice etico per sponsorizzazioni e donazioni')).toMatch(
      /class="stato bad"><span class="tri" aria-hidden="true"><\/span>Nessuno la segue/,
    )
    expect(card(list, 'Doppio tesseramento con altre associazioni')).not.toContain('Aperta dal')
  })

  it('senza questioni lo dice', async () => {
    const { html } = await page('/riservata', EMAILS.board, { ...reservedFixture(), issues: [] })
    expect(section(html, 'Questioni aperte')).toContain('Nessuna questione aperta.')
  })
})

describe('/riservata, il budget', () => {
  it('ogni riga ha previsto, speso e percentuale', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const budget = section(html, 'Budget per cantiere e impegno')
    expect(card(budget, 'Ciclo webinar e corsi')).toContain('Previsto 5.000 € · speso 1.200 € (24%)')
    expect(card(budget, 'Sito web')).toContain('Previsto 500 € · speso 500 € (100%)')
    expect(card(budget, 'Raduno di Cervia')).toContain('Previsto 4.771,50 € · speso 4.210 € (88%)')
  })

  it('il totale è la somma delle righe, e in fondo chi l’ha aggiornato e quando', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const budget = section(html, 'Budget per cantiere e impegno')
    expect(budget).toMatch(/Totale:<\/b> previsto 10\.271,50 € · speso 5\.910 € \(58%\)/)
    // TSb: la riga di quando è stato aggiornato è attenuata, «piccolo»; i testi «small» sono d'inchiostro.
    expect(budget).toContain(`<p class="piccolo">Aggiornato dal tesoriere il ${formatDay(daysAgo(9), today())}.</p>`)
  })

  it('un importo mancante è «—» e la percentuale non c’è; col previsto a zero neanche', async () => {
    const snapshot = reservedFixture()
    const budget = {
      updatedOn: null,
      lines: [
        { label: 'Mercati contadini', planned: 800, spent: null },
        { label: 'Scambio di semi', planned: null, spent: 120 },
        { label: 'Volantini', planned: 0, spent: 30 },
      ],
    }
    const { html } = await page('/riservata', EMAILS.board, { ...snapshot, budget })
    const text = section(html, 'Budget per cantiere e impegno')
    expect(card(text, 'Mercati contadini')).toContain('Previsto 800 € · speso —<')
    expect(card(text, 'Scambio di semi')).toContain('Previsto — · speso 120 €<')
    expect(card(text, 'Volantini')).toContain('Previsto 0 € · speso 30 €<')
    expect(text).toMatch(/Totale:<\/b> previsto 800 € · speso 150 € \(19%\)/)
    expect(text).not.toContain('Aggiornato dal tesoriere')
  })

  it('non ancora arrivato, lo dice e non mostra zeri', async () => {
    const { html } = await page('/riservata', EMAILS.board, {
      ...reservedFixture(),
      budget: { updatedOn: null, lines: [] },
    })
    const budget = section(html, 'Budget per cantiere e impegno')
    expect(budget).toContain('Il tesoriere non ha ancora inserito i numeri.')
    expect(budget).not.toContain('0 €')
    expect(budget).not.toContain('Totale')
  })
})

describe('/riservata, l’ordine e le istantanee di T1', () => {
  it('le sezioni vengono nell’ordine del cartamodello', async () => {
    const { html } = await page('/riservata', EMAILS.board)
    const order = [
      'Cantieri fermi o in ritardo',
      'Chiedono aiuto',
      // TSe: il gruppo delle scadenze si chiama «Scadenze».
      'Scadenze',
      'Da approvare',
      'Impegni',
      'Ultime delibere',
      'Questioni aperte',
      'Budget per cantiere e impegno',
    ].map((title) => headingAt(html, title))
    expect(order.every((position) => position > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html.indexOf('Aggiornato il 18 ottobre 2026')).toBeGreaterThan(order.at(-1)!)
  })

  it('un’istantanea senza le sezioni di T2 non rompe la pagina', async () => {
    const { deadlines, resolutions, issues, budget, ...t1 } = reservedFixture()
    void [deadlines, resolutions, issues, budget]
    const { res, html } = await page('/riservata', EMAILS.board, t1 as ReservedSnapshot)
    expect(res.status).toBe(200)
    expect(html).toContain('Nessuna scadenza nei prossimi 30 giorni.')
    expect(html).toContain('Nessuna delibera negli ultimi 12 mesi.')
    expect(html).toContain('Nessuna questione aperta.')
    expect(html).toContain('Il tesoriere non ha ancora inserito i numeri.')
  })
})

// Access ferma chi non è nella sua lista, che chi cura la Bussola tiene a mano da «Persone della Riservata»: se le due
// liste si separano, la Function non apre i dati a chi non sta più nel Foglio.
describe('chi non sta in «Persone della Riservata»', () => {
  const REFUSAL = 'Questa parte della Bussola è per Direttivo, Coordinamento e segreteria.'

  for (const path of ['/cantieri', '/riservata']) {
    it(`su ${path} trova un rifiuto a parole, senza i dati`, async () => {
      const { res, html } = await page(path, EMAILS.outsider)
      expect(res.status).toBe(403)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      expect(html).toContain(REFUSAL)
      for (const project of reservedFixture().projects) expect(html).not.toContain(project.title)
      expect(html).not.toContain('href="/riservata"')
    })
  }

  // Access ricorda la mail per un mese: il 14/11/2026 un telefono era ancora dentro con quella di una prova di
  // ottobre, e la pagina non diceva né quale fosse né come cambiarla.
  it('il rifiuto dice con che mail si è entrati, e dà «Entra con un’altra mail»', async () => {
    const { html } = await page('/cantieri?filtro=fermi', EMAILS.outsider)
    // TSb, 30/11: con lo zoom al 200% la mail andava a capo a metà parola; ora va a capo dopo la chiocciola.
    expect(html).toContain('<p>Stai usando la mail <strong>nessuno@<wbr/>example.org</strong>.</p>')
    expect(html.replaceAll('<wbr/>', '')).toContain(`<strong>${EMAILS.outsider}</strong>`)
    // L'uscita di Access cancella la sessione e riporta alla stessa pagina, dove Access chiede di nuovo la mail. La
    // domanda dell'indirizzo non si porta dietro.
    const back = encodeURIComponent('http://localhost:8788/cantieri')
    expect(html).toContain(`<a class="btn" href="/cdn-cgi/access/logout?returnTo=${back}">Entra con un’altra mail</a>`)
  })

  it('la mail si scrive com’è, senza diventare codice della pagina', async () => {
    const { html } = await page('/riservata', '<b>x</b>@example.org')
    expect(html).not.toContain('<b>x</b>')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;@<wbr/>example.org')
  })

  it('lo stesso se Access non dà la mail: il rifiuto non la nomina, e il tasto c’è', async () => {
    const { res, html } = await page('/riservata')
    expect(res.status).toBe(403)
    expect(html).not.toContain('Stai usando la mail')
    expect(html).toContain('Entra con un’altra mail</a>')
  })

  it('lo stesso se la sua riga non ha nessun ruolo', async () => {
    const snapshot = reservedFixture()
    const people = snapshot.people.map((person) => ({ ...person, roles: [] }))
    const { res } = await page('/cantieri', EMAILS.board, { ...snapshot, people })
    expect(res.status).toBe(403)
  })

  it('un rappresentante, che è del Coordinamento, entra anche nella Riservata', async () => {
    const { res } = await page('/riservata', EMAILS.rep)
    expect(res.status).toBe(200)
  })
})

describe('la barra', () => {
  it('ha «Riservata» per chi ha un ruolo, e la voce della pagina è segnata', async () => {
    const { html } = await page('/cantieri', EMAILS.board)
    expect(html).toContain('href="/riservata"')
    expect(html).toMatch(/<a[^>]*href="\/cantieri"[^>]*aria-current="page"/)
  })

  it('fra i giorni si conta oggi da Roma', () => {
    expect(daysAgo(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('/riservata, i numeri dei soci (T4)', () => {
  it('i conteggi per stato, il totale e la riga dei rinnovi, senza nomi né mail', async () => {
    const { html } = await requestPage('/riservata', EMAILS.board)
    const soci = section(html, 'Soci')
    expect(soci).toMatch(/<b>150<\/b>\s*in regola/)
    expect(soci).toMatch(/<b>110<\/b>\s*da rinnovare/)
    expect(soci).toMatch(/<b>7<\/b>\s*non in regola/)
    expect(soci).toMatch(new RegExp(`<b>3<\\/b>\\s*già in regola per il ${Number(daysAgo(0).slice(0, 4)) + 1}`))
    expect(visibleText(soci)).toContain('Soci non receduti: 270 · receduti: 12')
    expect(visibleText(soci)).toContain('Rinnovi 2027: 150 su 260 (58%) · bersaglio: oltre il 92% al 31/3')
    expect(visibleText(soci)).toContain('Obiettivo: oltre il 92% al 31/3')
    expect(soci).toMatch(
      /<p class="piccolo">Contati il [^<]+: chi è in regola si calcola dai pagamenti registrati\.<\/p>/,
    )
    expect(soci).not.toContain('@')
  })

  it('oltre il bersaglio, «Obiettivo raggiunto»; senza la riga dei rinnovi, solo i numeri', async () => {
    const members = membersFixture()
    const reached = { ...members, renewals: { year: 2027, renewed: 242, base: 260, percent: 93, until: '03-31' } }
    const { html } = await requestPage('/riservata', EMAILS.board, { members: reached })
    expect(visibleText(section(html, 'Soci'))).toContain('Obiettivo raggiunto')
    const plain = await requestPage('/riservata', EMAILS.board, { members: { ...members, renewals: null } })
    expect(visibleText(section(plain.html, 'Soci'))).not.toContain('Rinnovi')
    expect(visibleText(section(plain.html, 'Soci'))).toContain('Soci non receduti: 270')
  })

  it('senza l’istantanea dei soci lo dice, e il resto della Riservata c’è', async () => {
    const { html } = await requestPage('/riservata', EMAILS.board, { members: null })
    expect(html).toContain('I numeri dei soci non sono ancora arrivati dalla segreteria.')
    expect(headingAt(html, 'Ultime delibere')).toBeGreaterThan(0)
  })

  // TB: finché il libro soci non è migrato il Foglio soci è vuoto, e i numeri sarebbero finti («0 in regola», e da
  // gennaio «Rinnovi 2027: 0 su 0»).
  it('con un Foglio soci senza soci dice che l’anagrafica non c’è ancora, e non scrive nessun numero', async () => {
    const empty = {
      ...membersFixture(),
      counts: { inGoodStanding: 0, paidAhead: 0, dueForRenewal: 0, notInGoodStanding: 0, left: 0, members: 0 },
      renewals: { year: 2027, renewed: 0, base: 0, percent: 0, until: '03-31' },
    }
    const { html } = await requestPage('/riservata', EMAILS.board, { members: empty })
    const soci = visibleText(section(html, 'Soci')).trim()
    expect(soci).toBe('Soci L’anagrafica dei soci non è ancora nella Bussola.')
    expect(soci).not.toContain('in regola')
    expect(soci).not.toContain('0 su 0')
    expect(headingAt(html, 'Ultime delibere')).toBeGreaterThan(0)
  })

  it.each([
    ['un socio', { members: 1, left: 0 }],
    ['un solo receduto', { members: 0, left: 1 }],
  ])('con %s nel Foglio soci i numeri ci sono, come prima', async (_, { members, left }) => {
    const counts = { inGoodStanding: members, paidAhead: 0, dueForRenewal: 0, notInGoodStanding: 0, left, members }
    const { html } = await requestPage('/riservata', EMAILS.board, {
      members: { ...membersFixture(), counts, renewals: null },
    })
    const soci = section(html, 'Soci')
    expect(soci).toMatch(new RegExp(`<b>${members}</b>\\s*in regola`))
    expect(visibleText(soci)).toContain(`Soci non receduti: ${members} · receduti: ${left}`)
    expect(soci).not.toContain('anagrafica')
  })

  it('un’istantanea dei soci con un campo in più, come dei nomi, si legge senza', async () => {
    const members = { ...membersFixture(), names: ['Anna Esempio'] }
    const { html } = await requestPage('/riservata', EMAILS.board, { members: members as never })
    expect(html).not.toContain('Anna Esempio')
    expect(visibleText(section(html, 'Soci'))).toContain('Soci non receduti: 270')
  })
})
