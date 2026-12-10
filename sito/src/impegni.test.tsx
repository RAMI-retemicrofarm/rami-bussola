import { RESERVED_KEY, type ReservedSnapshot } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import app from './index.tsx'
import {
  commitment,
  COMMITMENT_FORM_URL,
  commitmentsFixture,
  daysAgo,
  EMAILS,
  reservedFixture,
  testEnv,
  visibleText,
} from './testing.ts'
import { formatDay } from './ui.tsx'

async function page(path: string, snapshot: ReservedSnapshot = reservedFixture(), email: string = EMAILS.board) {
  const res = await app.request(
    `http://localhost:8788${path}`,
    { headers: { 'X-Bussola-Prova-Mail': email } },
    testEnv({ [RESERVED_KEY]: snapshot }),
  )
  return { res, html: await res.text() }
}

/**
 * Una sezione, dal suo titolo al titolo dopo, come testo. Da TSb il titolo di un gruppo della Riservata ha dopo il nome
 * il suo numero («Impegni<span class="conto"> · 7</span>»).
 */
const section = (html: string, title: string) => {
  const at = [`>${title}</h2>`, `>${title}<span class="conto">`].map((end) => html.indexOf(end)).find((i) => i >= 0)
  const start = at === undefined ? -1 : html.lastIndexOf('<h2', at)
  if (start < 0) return ''
  const end = html.indexOf('<h2', start + 1)
  return visibleText(html.slice(start, end < 0 ? undefined : end))
}

const today = () => daysAgo(0)

/** I sette impegni, più uno che il Coordinamento ha approvato e aspetta il Direttivo. */
const withApproved = (): ReservedSnapshot => ({
  ...reservedFixture(),
  commitments: [
    ...commitmentsFixture(),
    commitment({
      id: 'IMP-0008',
      title: 'Corso di potatura',
      status: 'approved',
      forLabel: 'Formazione',
      groupId: null,
      proposedOn: daysAgo(20),
      coordinationOn: daysAgo(5),
    }),
  ],
})

describe('la Riservata: gli impegni', () => {
  it('dati sette impegni dell’anno, scrive «Impegni coperti: 2 su 5 (40%)»', async () => {
    const { html } = await page('/riservata')
    expect(section(html, 'Impegni')).toContain('Impegni coperti: 2 su 5 (40%)')
    expect(section(html, 'Impegni')).toContain('Obiettivo: almeno l’80%')
  })

  it('«Da approvare» divide chi aspetta il Coordinamento da chi aspetta il Direttivo, con le date', async () => {
    const { html } = await page('/riservata', withApproved())
    const text = section(html, 'Da approvare')
    const coordination = text.indexOf('Aspettano il Coordinamento')
    const board = text.indexOf('Aspettano il Direttivo')
    expect(coordination).toBeGreaterThanOrEqual(0)
    expect(board).toBeGreaterThan(coordination)
    const waitingCoordination = text.slice(coordination, board)
    expect(waitingCoordination).toContain('Tesseramento online')
    expect(waitingCoordination).toContain(`Proposto il ${formatDay(daysAgo(6), today())}`)
    expect(waitingCoordination).not.toContain('Corso di potatura')
    const waitingBoard = text.slice(board)
    expect(waitingBoard).toContain('Corso di potatura')
    expect(waitingBoard).toContain(`Approvato dal Coordinamento il ${formatDay(daysAgo(5), today())}`)
    expect(waitingBoard).not.toContain('Tesseramento online')
  })

  it('il respinto, con il motivo', async () => {
    const { html } = await page('/riservata')
    const text = section(html, 'Da approvare')
    expect(text).toContain('Respinti')
    expect(text).toContain('Stand alla fiera regionale')
    expect(text).toContain('Motivo: Il Coordinamento preferisce aspettare il bando di primavera.')
  })

  it('senza schede in attesa lo dice', async () => {
    const snapshot = { ...reservedFixture(), commitments: [] }
    const { html } = await page('/riservata', snapshot)
    expect(section(html, 'Da approvare')).toContain('Nessuna scheda aspetta il Coordinamento o il Direttivo.')
    expect(section(html, 'Impegni')).toContain('Nessun impegno quest’anno.')
  })

  it('un impegno retribuito, con dello speso e senza ratifica: «Compenso senza scheda approvata»', async () => {
    const { html } = await page('/riservata')
    const text = section(html, 'Impegni')
    expect(text).toContain('Compenso senza scheda approvata')
    expect(html.match(/Compenso senza scheda approvata/g)).toHaveLength(1)
    // Ratificato, o senza speso, non lo è.
    const fine = reservedFixture()
    fine.commitments = fine.commitments.map((item) =>
      item.id === 'IMP-0002'
        ? { ...item, spent: null }
        : item.id === 'IMP-0005'
          ? { ...item, pay: 'paid', spent: 300 }
          : item,
    )
    expect((await page('/riservata', fine)).html).not.toContain('Compenso senza scheda approvata')
  })

  it('un impegno preso si mostra «Preso», col GdL o il ruolo, mai il nome né il numero', async () => {
    const { html } = await page('/riservata')
    const text = section(html, 'Impegni')
    expect(text).toContain('Preso · una persona di Semi e Biodiversità')
    expect(text).not.toContain('34')
    const byGroup = reservedFixture()
    byGroup.commitments = byGroup.commitments.map((item) =>
      item.id === 'IMP-0005' ? { ...item, assigneeRole: '' } : item,
    )
    expect(section((await page('/riservata', byGroup)).html, 'Impegni')).toContain('Preso · GdL Semi e Biodiversità')
  })

  // TSb: le righe si aprono dal titolo, che è il link alla scheda; il tasto «Apri la scheda» della riga non c'è più.
  it('il tasto «Proponi un impegno» porta al Modulo, e ogni impegno si apre dal titolo verso la sua scheda', async () => {
    const { html } = await page('/riservata', withApproved())
    expect(html).toContain(`href="${COMMITMENT_FORM_URL}"`)
    const link = (id: string, title: string) =>
      `<h3><a class="voce" href="/riservata/impegni/${id}">${title}<span class="vh"> · apri la scheda</span></a></h3>`
    // In «Impegni», e in «Da approvare» chi aspetta il Coordinamento e chi aspetta il Direttivo.
    expect(html.match(new RegExp(link('IMP-0002', 'Tesseramento online'), 'g'))).toHaveLength(2)
    expect(html).toContain(link('IMP-0008', 'Corso di potatura'))
    expect(html).toContain(link('IMP-0005', 'Banco dei semi agli scambi'))
    expect(html).not.toMatch(/Apri la scheda/)
    // Una riga per impegno di «Impegni», più le due che aspettano: tutte col titolo che si apre.
    expect(html.match(/<a class="voce" href="\/riservata\/impegni\//g)).toHaveLength(
      withApproved().commitments.length + 2,
    )
  })

  it('il respinto in «Da approvare» resta col titolo semplice', async () => {
    const text = (await page('/riservata')).html
    const approve = text.slice(text.indexOf('>Respinti<'))
    expect(approve).toContain('<h3>Stand alla fiera regionale</h3>')
  })

  it('il budget è per cantiere e impegno: la voce di un impegno ha previsto e speso', async () => {
    const snapshot = reservedFixture()
    snapshot.budget.lines = [
      ...snapshot.budget.lines,
      { label: 'Tesseramento online (IMP-0002)', planned: 800, spent: 200 },
    ]
    const text = section((await page('/riservata', snapshot)).html, 'Budget per cantiere e impegno')
    expect(text).toContain('Tesseramento online (IMP-0002)')
    expect(text).toContain('Previsto 800 € · speso 200 € (25%)')
  })

  it('gli impegni degli anni prima ancora aperti stanno sotto, a parte', async () => {
    const snapshot = reservedFixture()
    const lastYear = Number(today().slice(0, 4)) - 1
    snapshot.commitments = [
      ...snapshot.commitments,
      commitment({
        id: 'IMP-0009',
        title: 'Archivio dei verbali',
        status: 'taken',
        year: lastYear,
        assigneeRole: 'una persona della segreteria',
      }),
    ]
    const text = section((await page('/riservata', snapshot)).html, 'Impegni')
    const before = text.indexOf('Degli anni prima, ancora aperti')
    expect(before).toBeGreaterThan(text.indexOf('Banco dei semi agli scambi'))
    expect(text.slice(before)).toContain('Archivio dei verbali')
    expect(text.slice(before)).toContain('Preso · una persona della segreteria')
  })

  it('con solo impegni respinti o ritirati non dice «Nessun impegno quest’anno»', async () => {
    const snapshot = {
      ...reservedFixture(),
      commitments: commitmentsFixture().filter((item) => item.status === 'rejected' || item.outcome === 'withdrawn'),
    }
    const text = section((await page('/riservata', snapshot)).html, 'Impegni')
    expect(text).not.toContain('Nessun impegno quest’anno.')
    expect(text).toContain('Nessun impegno da coprire quest’anno.')
    expect(text).toContain('Stand alla fiera regionale')
  })

  it('dello speso senza ratifica si segnala anche senza retribuzione scritta, o su una riga da scrivere', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0001' ? { ...item, spent: 300 } : item.id === 'IMP-0002' ? { ...item, pay: null } : item,
    )
    expect((await page('/riservata', snapshot)).html.match(/Compenso senza scheda approvata/g)).toHaveLength(2)
  })

  it('un impegno preso senza ruolo né GdL riconosciuto dice per chi è, come è scritto', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0005' ? { ...item, assigneeRole: '', groupId: null, forLabel: 'Coordinamento' } : item,
    )
    expect(section((await page('/riservata', snapshot)).html, 'Impegni')).toContain('Preso · Coordinamento')
  })
})

/** Il gruppo «Impegni», dal suo «details» al gruppo dopo, diviso fra le righe in vista e quelle dietro «altre». */
const commitmentsGroup = (html: string) => {
  const start = html.indexOf('<details class="sezione" id="impegni"')
  const group = html.slice(start, html.indexOf('<details class="sezione"', start + 1))
  const more = group.indexOf('<details class="altre">')
  return {
    group,
    shown: more < 0 ? group : group.slice(0, more),
    hidden: more < 0 ? '' : group.slice(more),
  }
}

/** I titoli delle righe, nell'ordine in cui stanno. */
const titles = (html: string) =>
  [...html.matchAll(/<h3><a class="voce" href="\/riservata\/impegni\/[^"]+">([^<]+)<span/g)].map((match) => match[1])

const lastYear = () => Number(today().slice(0, 4)) - 1

// TSb, 30/11: il gruppo aperto mostrava tutti gli impegni, quattro righe l'uno; il tetto è uno schermo, come le delibere.
describe('la Riservata: «Impegni» in uno schermo (TSb)', () => {
  it('se ne vedono cinque: prima il compenso senza scheda, poi i non coperti, poi gli altri nell’ordine di prima', async () => {
    const { shown, hidden } = commitmentsGroup((await page('/riservata')).html)
    // IMP-0002 ha il compenso senza scheda; IMP-0001 (da scrivere) e IMP-0004 (aperto) sono da coprire e scoperti.
    expect(titles(shown)).toEqual([
      'Tesseramento online',
      'La cura della Bussola',
      'Mappa dei semenzai',
      'Stand alla fiera regionale',
      'Banco dei semi agli scambi',
    ])
    expect(titles(hidden)).toEqual(['Logistica del Raduno', 'Video dei webinar'])
    expect(hidden).toMatch(/^<details class="altre"><summary>Gli altri 2 impegni<\/summary>/)
  })

  it('i compensi senza scheda restano tutti in vista, anche oltre cinque', async () => {
    const unpaid = Array.from({ length: 6 }, (_, i) =>
      commitment({ id: `IMP-01${i}`, title: `Senza scheda ${i + 1}`, status: 'proposed', pay: 'paid', spent: 100 }),
    )
    const snapshot = {
      ...reservedFixture(),
      commitments: [
        commitment({ id: 'IMP-0090', title: 'Aperto e scoperto', status: 'open', ratifiedOn: daysAgo(10) }),
        commitment({ id: 'IMP-0091', title: 'Preso e coperto', status: 'taken', ratifiedOn: daysAgo(10) }),
        ...unpaid,
      ],
    }
    const { shown, hidden } = commitmentsGroup((await page('/riservata', snapshot)).html)
    expect(titles(shown)).toEqual(unpaid.map((item) => item.title))
    expect(titles(hidden)).toEqual(['Aperto e scoperto', 'Preso e coperto'])
    expect(shown.match(/Compenso senza scheda approvata/g)).toHaveLength(6)
  })

  it('uno solo in più si dice «L’altro impegno»', async () => {
    const snapshot = { ...reservedFixture(), commitments: commitmentsFixture().slice(0, 6) }
    const { hidden } = commitmentsGroup((await page('/riservata', snapshot)).html)
    expect(hidden).toMatch(/^<details class="altre"><summary>L’altro impegno<\/summary>/)
    expect(titles(hidden)).toEqual(['Logistica del Raduno'])
  })

  it('cinque o meno, niente da aprire', async () => {
    for (const count of [5, 1]) {
      const snapshot = { ...reservedFixture(), commitments: commitmentsFixture().slice(0, count) }
      const { group } = commitmentsGroup((await page('/riservata', snapshot)).html)
      expect(group).not.toContain('<details class="altre"')
      expect(titles(group)).toHaveLength(count)
    }
  })

  it('in vista e dietro «altre», prima quelli dell’anno e poi, sotto la loro riga, quelli degli anni prima', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = [
      ...snapshot.commitments,
      // Aperto e scoperto: sale in vista. Preso: resta fra gli altri, in fondo.
      commitment({ id: 'IMP-0009', title: 'Archivio dei verbali', status: 'open', year: lastYear() }),
      commitment({ id: 'IMP-0010', title: 'Rubrica dei soci', status: 'taken', year: lastYear() }),
    ]
    const { shown, hidden } = commitmentsGroup((await page('/riservata', snapshot)).html)
    expect(titles(shown)).toEqual([
      'Tesseramento online',
      'La cura della Bussola',
      'Mappa dei semenzai',
      'Stand alla fiera regionale',
      'Archivio dei verbali',
    ])
    const row = '<p class="gruppo">Degli anni prima, ancora aperti</p>'
    expect(shown.match(new RegExp(row, 'g'))).toHaveLength(1)
    expect(shown.indexOf(row)).toBeGreaterThan(shown.indexOf('Stand alla fiera regionale'))
    expect(shown.indexOf(row)).toBeLessThan(shown.indexOf('Archivio dei verbali'))
    expect(titles(hidden)).toEqual([
      'Banco dei semi agli scambi',
      'Logistica del Raduno',
      'Video dei webinar',
      'Rubrica dei soci',
    ])
    expect(hidden.match(new RegExp(row, 'g'))).toHaveLength(1)
    expect(hidden.indexOf(row)).toBeGreaterThan(hidden.indexOf('Video dei webinar'))
    expect(hidden.indexOf(row)).toBeLessThan(hidden.indexOf('Rubrica dei soci'))
    expect(hidden).toMatch(/<summary>Gli altri 4 impegni<\/summary>/)
  })

  it('la riga degli anni prima sta solo dove ce n’è almeno uno', async () => {
    const row = 'Degli anni prima, ancora aperti'
    const plain = commitmentsGroup((await page('/riservata')).html)
    expect(plain.group).not.toContain(row)
    // Uno solo degli anni prima, preso: sta dietro «altre», e la riga con lui.
    const snapshot = reservedFixture()
    snapshot.commitments = [
      ...snapshot.commitments,
      commitment({ id: 'IMP-0010', title: 'Rubrica dei soci', status: 'taken', year: lastYear() }),
    ]
    const { shown, hidden } = commitmentsGroup((await page('/riservata', snapshot)).html)
    expect(shown).not.toContain(row)
    expect(hidden).toContain(row)
  })

  it('ogni riga ha il titolo e sotto una riga sola, per chi è e lo stato, senza «Stato:»', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0004' ? { ...item, forLabel: '', groupId: null } : item,
    )
    const { group } = commitmentsGroup((await page('/riservata', snapshot)).html)
    expect(group).not.toContain('Stato:')
    expect(group).toContain('<p class="small">GdL Semi e Biodiversità · Preso · una persona di Semi e Biodiversità</p>')
    expect(group).toContain('<p class="small">Cantiere o GdL non scritto · Aperto</p>')
    // Ogni riga: il titolo, la riga piccola e, dove c'è, la riga rossa sotto.
    const rows = [...group.matchAll(/<article class="riga"><div>(.*?)<\/div><\/article>/gs)].map((match) => match[1]!)
    expect(rows).toHaveLength(7)
    // Fuori dalla riga rossa (un «p.stato»), un paragrafo solo: quello piccolo.
    for (const row of rows) expect(row.match(/<p(?! class="stato )/g)).toEqual(['<p'])
    for (const row of rows) expect(row).toContain('<p class="small">')
    const unpaid = rows.find((row) => row.includes('Tesseramento online'))!
    expect(unpaid.indexOf('Compenso senza scheda approvata')).toBeGreaterThan(unpaid.indexOf('<p class="small">'))
  })

  it('«Proponi un impegno» sta in cima, dopo la quota e l’obiettivo e prima delle righe', async () => {
    const { group } = commitmentsGroup((await page('/riservata')).html)
    const form = group.indexOf('La scheda di un impegno da scrivere si completa col Modulo.')
    const button = group.indexOf(`<a class="btn sec" href="${COMMITMENT_FORM_URL}">Proponi un impegno</a>`)
    expect(form).toBeGreaterThan(group.indexOf('Obiettivo: almeno l’80%'))
    expect(form).toBeGreaterThan(group.indexOf('Impegni coperti: 2 su 5 (40%)'))
    expect(button).toBeGreaterThan(form)
    expect(button).toBeLessThan(group.indexOf('<div class="righe">'))
  })
})

describe('/riservata/impegni/:id, la scheda in sette blocchi', () => {
  it('ha i sette blocchi, nell’ordine', async () => {
    const { res, html } = await page('/riservata/impegni/IMP-0002')
    expect(res.status).toBe(200)
    expect(html).toContain('<h1>Tesseramento online</h1>')
    const blocks = [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1])
    expect(blocks).toEqual([
      '1. Cosa si fa',
      '2. Per quale cantiere o GdL',
      '3. Quanto tempo',
      '4. Cosa si consegna e chi verifica',
      '5. Come si è pagati',
      '6. Chi l’ha approvato',
      '7. Se serve smettere',
    ])
  })

  it('scrive la scheda com’è, coi numeri soci e mai un nome', async () => {
    const { html } = await page('/riservata/impegni/IMP-0002')
    const text = visibleText(html)
    expect(text).toContain('Proposto')
    expect(section(html, '1. Cosa si fa')).toContain('Preparare il modulo di iscrizione online')
    expect(section(html, '3. Quanto tempo')).toContain('Giornate 8')
    expect(section(html, '3. Quanto tempo')).toContain('Tipo A progetto')
    expect(section(html, '4. Cosa si consegna e chi verifica')).toContain('Chi verifica socio n. 12 · Direttivo')
    expect(section(html, '5. Come si è pagati')).toContain('Retribuzione Compenso')
    expect(section(html, '5. Come si è pagati')).toContain('Compenso 800 €')
    expect(section(html, '5. Come si è pagati')).toContain('Si vede ai soci No: vedono il tipo e le giornate')
    expect(section(html, '6. Chi l’ha approvato')).toContain(
      `Proposto da socio n. 34 · rappresentante il ${formatDay(daysAgo(6), today())}`,
    )
    expect(section(html, '6. Chi l’ha approvato')).toContain('Delibera del Coordinamento Non ancora')
    expect(section(html, '6. Chi l’ha approvato')).toContain('Ratifica del Direttivo Non ancora')
    expect(section(html, '7. Se serve smettere')).toContain('Come si lascia Con due settimane di preavviso.')
  })

  it('ha previsto e speso, come i cantieri, e l’avviso del compenso senza scheda approvata', async () => {
    const { html } = await page('/riservata/impegni/IMP-0002')
    expect(section(html, '5. Come si è pagati')).toContain('Previsto 800 € · speso 200 € (25%)')
    expect(visibleText(html)).toContain('Compenso senza scheda approvata')
  })

  it('gli a capo scritti nel Modulo restano, senza HTML', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0002'
        ? { ...item, what: 'Primo: il modulo.\nSecondo: <b>la prova</b>.', deliverables: '1) il modulo\n2) la guida' }
        : item,
    )
    const { html } = await page('/riservata/impegni/IMP-0002', snapshot)
    expect(html).toContain('<p class="testo-libero">Primo: il modulo.\nSecondo: &lt;b&gt;la prova&lt;/b&gt;.</p>')
    expect(html).toContain('<dd class="testo-libero">1) il modulo\n2) la guida</dd>')
    expect(html.match(/class="testo-libero"/g)).toHaveLength(4)
  })

  // TSb, 30/11: da solo è un valore come «Orti e Suoli», e comincia maiuscolo; dentro una frase resta minuscolo.
  it('un importo non scritto si legge «Non ancora scritto», non un trattino, e minuscolo dentro la frase', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0002' ? { ...item, fee: null, planned: null, spent: null } : item,
    )
    const text = section((await page('/riservata/impegni/IMP-0002', snapshot)).html, '5. Come si è pagati')
    expect(text).toContain('Compenso Non ancora scritto')
    expect(text).toContain('Budget Previsto non ancora scritto · speso non ancora scritto')
    expect(text).not.toContain('—')
    const half = reservedFixture()
    half.commitments = half.commitments.map((item) => (item.id === 'IMP-0002' ? { ...item, spent: null } : item))
    expect(section((await page('/riservata/impegni/IMP-0002', half)).html, '5. Come si è pagati')).toContain(
      'Budget Previsto 800 € · speso non ancora scritto',
    )
  })

  it('nella scheda vuota ogni valore da solo comincia maiuscolo: «Non ancora scritto»', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0001' ? { ...item, forLabel: '', groupId: null } : item,
    )
    const { html } = await page('/riservata/impegni/IMP-0001', snapshot)
    const block = (title: string) => section(html, title).trim()
    expect(block('1. Cosa si fa')).toBe('1. Cosa si fa Non ancora scritto')
    expect(block('2. Per quale cantiere o GdL')).toBe('2. Per quale cantiere o GdL Non ancora scritto')
    expect(block('3. Quanto tempo')).toBe(
      '3. Quanto tempo Giornate Non ancora scritte Fino a quando Non ancora Tipo Non ancora scritto',
    )
    expect(block('4. Cosa si consegna e chi verifica')).toBe(
      '4. Cosa si consegna e chi verifica Consegne Non ancora scritto Chi verifica Non ancora scritto',
    )
    expect(block('5. Come si è pagati')).toContain('Retribuzione Non ancora scritta')
    expect(block('5. Come si è pagati')).toContain('Budget Previsto non ancora scritto · speso non ancora scritto')
    expect(block('6. Chi l’ha approvato')).toBe(
      '6. Chi l’ha approvato Proposto da Non ancora scritto Delibera del Coordinamento Non ancora Ratifica del Direttivo Non ancora',
    )
    expect(block('7. Se serve smettere')).toContain(
      'Come si lascia Non ancora scritto Come si revoca Non ancora scritto',
    )
    // Nessun valore da solo comincia minuscolo.
    expect(html).not.toMatch(/<(dd|p)[^>]*>non ancora/)
  })

  // TSb, 30/11, dalla revisione dei ritocchi: attaccata a «Non ancora scritto», la data si leggeva «scritto il …».
  it('una proposta senza chi propone dice la data a parte: «Non ancora scritto; proposto il …»', async () => {
    const snapshot = reservedFixture()
    snapshot.commitments = snapshot.commitments.map((item) =>
      item.id === 'IMP-0002' ? { ...item, proposedBy: null } : item,
    )
    const text = section((await page('/riservata/impegni/IMP-0002', snapshot)).html, '6. Chi l’ha approvato')
    expect(text).toContain(`Proposto da Non ancora scritto; proposto il ${formatDay(daysAgo(6), today())}`)
    expect(text).not.toContain('Non ancora scritto il')
  })

  it('una scheda respinta dice il motivo', async () => {
    const { html } = await page('/riservata/impegni/IMP-0003')
    expect(visibleText(html)).toContain(
      'Respinto. Motivo: Il Coordinamento preferisce aspettare il bando di primavera.',
    )
  })

  it('un impegno che non c’è: 404, a parole', async () => {
    const { res, html } = await page('/riservata/impegni/IMP-0099')
    expect(res.status).toBe(404)
    expect(html).toContain('Impegno non trovato')
  })

  // TSb: la pagina ha un'azione sola, e il suo tasto è pieno.
  it('un impegno che non c’è ha un tasto solo, pieno: «Torna alla Riservata»', async () => {
    const { html } = await page('/riservata/impegni/IMP-0099')
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
    expect(main).toContain('<a class="btn" href="/riservata">Torna alla Riservata</a>')
    expect(main.match(/class="btn[ "]/g)).toHaveLength(1)
  })

  it('chi non è nelle Persone della Riservata non la vede', async () => {
    const { res, html } = await page('/riservata/impegni/IMP-0002', reservedFixture(), EMAILS.outsider)
    expect(res.status).toBe(403)
    expect(html).not.toContain('Tesseramento online')
  })
})

describe('/riservata/impegni/:id, «A che punto sono» e «Confermo la consegna» (T10)', () => {
  /** La Riservata con un impegno consegnato, che verifica il 12 (la persona di EMAILS.board), con due note. */
  const withDelivered = (fields: Partial<ReservedSnapshot['commitments'][number]> = {}): ReservedSnapshot => ({
    ...reservedFixture(),
    commitments: [
      ...commitmentsFixture(),
      commitment({
        id: 'IMP-0015',
        title: 'Calendario delle semine',
        status: 'delivered',
        verifierNumber: '12',
        assigneeNumber: '101',
        assigneeRole: 'una persona di Orti e Suoli',
        progress: [
          { on: daysAgo(1), text: 'Calendario pronto, manca la copertina.' },
          { on: daysAgo(6), text: 'Raccolte le date di semina.' },
        ],
        deliveredOn: daysAgo(1),
        ...fields,
      }),
    ],
  })
  const numeric = (date: string) => date.split('-').reverse().join('/')
  const confirmForm = '<form method="post" action="/riservata/impegni/IMP-0015/conferma">'

  it('ha le note, la più nuova in cima, col giorno in cifre, e il giorno della consegna', async () => {
    const { html } = await page('/riservata/impegni/IMP-0015', withDelivered())
    const notes = section(html, 'A che punto sono')
    expect(notes).toContain(`Consegnato il ${formatDay(daysAgo(1), today())}`)
    expect(notes).toContain(
      `${numeric(daysAgo(1))} Calendario pronto, manca la copertina. ${numeric(daysAgo(6))} Raccolte le date di semina.`,
    )
    expect(html).toContain(`<time datetime="${daysAgo(1)}">${numeric(daysAgo(1))}</time>`)
  })

  it('chi verifica trova «Confermo la consegna», con la riga che dice cosa succede', async () => {
    const { html } = await page('/riservata/impegni/IMP-0015', withDelivered())
    expect(html).toContain(confirmForm)
    expect(html).toContain('<button type="submit" class="btn">Confermo la consegna</button>')
    expect(visibleText(html)).toContain('L’impegno si chiude come completato, e l’incaricato riceve una mail.')
  })

  it('un’altra persona della Riservata non ha il tasto', async () => {
    const { res, html } = await page('/riservata/impegni/IMP-0015', withDelivered(), EMAILS.rep)
    expect(res.status).toBe(200)
    expect(html).not.toContain(confirmForm)
    expect(html).not.toContain('Confermo la consegna')
  })

  it('chi verifica non ha il tasto se l’impegno non è consegnato', async () => {
    for (const status of ['taken', 'ongoing', 'closed'] as const) {
      const { html } = await page('/riservata/impegni/IMP-0015', withDelivered({ status, deliveredOn: null }))
      expect(html, status).not.toContain('Confermo la consegna')
    }
  })

  it('chi non ha un numero socio non ha il tasto, anche se manca chi verifica', async () => {
    const snapshot = withDelivered({ verifierNumber: null })
    const people = snapshot.people.map((person) =>
      person.memberNumber === '12' ? { ...person, memberNumber: null } : person,
    )
    const { html } = await page('/riservata/impegni/IMP-0015', { ...snapshot, people })
    expect(html).not.toContain('Confermo la consegna')
  })

  it('un impegno chiuso dice il giorno e l’esito', async () => {
    const closed = withDelivered({ status: 'closed', outcome: 'completed', closedOn: daysAgo(0) })
    const { html } = await page('/riservata/impegni/IMP-0015', closed)
    expect(visibleText(html)).toContain(`Chiuso il ${formatDay(daysAgo(0), today())} · completato`)
  })

  it('senza note né consegna il blocco non c’è', async () => {
    const { html } = await page('/riservata/impegni/IMP-0002')
    expect(html).not.toContain('A che punto sono')
  })
})
