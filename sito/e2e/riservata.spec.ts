import { expect, test, type Page } from '@playwright/test'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { DEMO_SOCI_COUNTS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'

test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': DEMO_EMAILS.board } })

/**
 * Un gruppo della Riservata (TSb), aperto toccando la testata come fa chi legge. I gruppi partono chiusi: ciò che sta
 * dentro si vede solo dopo.
 */
async function openGroup(page: Page, id: string) {
  const group = page.locator(`details.sezione#${id}`)
  await group.locator(':scope > summary').click()
  await expect(group).toHaveAttribute('open', '')
  return group
}

test('la Riservata mostra i cantieri fermi o in ritardo e chi chiede aiuto', async ({ page }) => {
  await page.goto('/riservata')
  await expect(page.getByText('Solo Direttivo, Coordinamento e segreteria')).toBeVisible()
  await expect(page.locator('.numeri').first()).toContainText('2 cantieri fermi o in ritardo')
  const projects = await openGroup(page, 'cantieri')
  await expect(projects.locator('article', { hasText: 'Scambio di semi autunnale' })).toContainText(
    'In ritardo di 10 giorni',
  )
  await expect(projects.locator('article', { hasText: 'Sito dei prodotti locali' })).toContainText('Fermo da 41 giorni')
  const help = await openGroup(page, 'aiuto')
  await expect(help.locator('article', { hasText: 'Ci serve qualcuno che porti i tavoli.' })).toBeVisible()
  await expect(page.getByText(/^Aggiornato il \d{1,2} \w+ \d{4} alle \d{2}:\d{2}\.$/)).toBeVisible()
})

test('in cima i tre numeri, e sotto i cantieri la quota degli aggiornati (O4)', async ({ page }) => {
  await page.goto('/riservata')
  // Da T4 i numeri dei soci hanno la loro griglia: i tre di cima sono i primi.
  const numbers = page.locator('.numeri').first()
  await expect(numbers).toContainText('2 cantieri fermi o in ritardo')
  await expect(numbers).toContainText('4 scadenze nei prossimi 30 giorni')
  await expect(numbers).toContainText('1 scadenza senza nessuno')
  // TSb: il riquadro delle scadenze senza nessuno è rosso, e il rosso c'è solo col triangolo.
  await expect(numbers.locator('.card.allerta')).toHaveText('1 scadenza senza nessuno')
  await expect(numbers.locator('.card.allerta > .tri')).toHaveCount(1)
  // Sotto i numeri, in rosso e a parole, l'adempimento in ritardo che il numero delle scadenze non conta.
  await expect(page.locator('.numeri + .stato.bad')).toHaveText('1 adempimento in ritardo')
  await openGroup(page, 'cantieri')
  await expect(page.getByText('Cantieri aggiornati da meno di 30 giorni: 3 su 4 (75%)')).toBeVisible()
})

// TSb, scelta del titolare del 29/11: la Riservata era lunga 13,4 schermi. I nove gruppi chiusi fanno da indice.
test('nove gruppi chiusi, col nome e il numero; sopra, niente salti', async ({ page }) => {
  await page.goto('/riservata')
  const groups = page.locator('details.sezione')
  await expect(groups).toHaveCount(9)
  await expect(page.locator('details.sezione[open]')).toHaveCount(0)
  await expect(groups.locator(':scope > summary > h2.testa')).toHaveText([
    /^Cantieri fermi o in ritardo · \d+$/,
    /^Chiedono aiuto · \d+$/,
    // TSe: «Scadenze», e non più «Scadenze dei prossimi 30 giorni»: il numero conta anche le passate.
    /^Scadenze · \d+$/,
    /^Da approvare · \d+$/,
    /^Impegni · \d+$/,
    /^Soci · \d+$/,
    /^Ultime delibere · \d+$/,
    /^Questioni aperte · \d+$/,
    /^Budget per cantiere e impegno · \d+$/,
  ])
  expect(await groups.evaluateAll((all) => all.map((group) => group.id))).toEqual([
    'cantieri',
    'aiuto',
    'scadenze',
    'approvare',
    'impegni',
    'soci',
    'delibere',
    'questioni',
    'budget',
  ])
  await expect(page.locator('nav.salti')).toHaveCount(0)
  // Il numero è quello delle righe del gruppo (i soci contano quelli in regola, il primo riquadro).
  for (const id of ['cantieri', 'scadenze', 'approvare', 'impegni', 'delibere', 'questioni', 'budget']) {
    const group = page.locator(`#${id}`)
    const rows = await group.locator('article').count()
    await expect(group.locator('.conto')).toHaveText(new RegExp(`^\\s*· ${rows}$`))
  }
  await expect(page.locator('#soci .conto')).toHaveText(new RegExp(`^\\s*· ${DEMO_SOCI_COUNTS.inGoodStanding}$`))
  // Ciò che chiede di agire, in rosso col triangolo sul titolo: le parole degli stati rossi delle righe.
  await expect(page.locator('#cantieri > summary .stato.bad')).toHaveText(['1 in ritardo'])
  await expect(page.locator('#scadenze > summary .stato.bad')).toHaveText(['1 in ritardo', '1 senza nessuno'])
  await expect(page.locator('#impegni > summary .stato.bad')).toHaveText(['1 compenso senza scheda'])
  await expect(page.locator('#questioni > summary .stato.bad')).toHaveText(['1 senza nessuno'])
  for (const id of ['aiuto', 'approvare', 'soci', 'delibere', 'budget'])
    await expect(page.locator(`#${id} > summary .stato.bad`)).toHaveCount(0)
  await expect(page.locator('summary .stato.bad:not(:has(> .tri))')).toHaveCount(0)
})

test('a 360×640, coi gruppi chiusi, la Riservata sta in al più tre schermi, tolta la barra', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto('/riservata')
  await expect(page.locator('details.sezione[open]')).toHaveCount(0)
  const { height, usable } = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    usable: innerHeight - (document.querySelector('nav.barra')?.getBoundingClientRect().height ?? 0),
  }))
  // Prima di TSb, coi salti e le sezioni aperte: 13,4 schermi.
  expect(height / usable).toBeLessThanOrEqual(3)
})

test('un gruppo si apre e si richiude col dito', async ({ page }) => {
  await page.goto('/riservata')
  const group = page.locator('details.sezione#delibere')
  const summary = group.locator(':scope > summary')
  // La testata è il tasto del gruppo: alta almeno 44 px, come ogni cosa da toccare.
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await summary.tap()
  await expect(group).toHaveAttribute('open', '')
  await expect(group.locator('article').first()).toBeVisible()
  await summary.tap()
  await expect(group).not.toHaveAttribute('open')
  await expect(group.locator('article').first()).toBeHidden()
})

test('un gruppo si apre e si richiude con la tastiera, con Invio e con Spazio', async ({ page }) => {
  await page.goto('/riservata')
  const group = page.locator('details.sezione#questioni')
  const summary = group.locator(':scope > summary')
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(group).toHaveAttribute('open', '')
  await page.keyboard.press('Enter')
  await expect(group).not.toHaveAttribute('open')
  await page.keyboard.press('Space')
  await expect(group).toHaveAttribute('open', '')
  await expect(group.locator('article').first()).toBeVisible()
  await page.keyboard.press('Space')
  await expect(group).not.toHaveAttribute('open')
})

test('le scadenze dei prossimi 30 giorni, con l’adempimento in ritardo in cima e chi le segue', async ({ page }) => {
  await page.goto('/riservata')
  const deadlines = await openGroup(page, 'scadenze')
  const first = deadlines.locator('article').first()
  await expect(first).toContainText(/Quota annuale all.ente di normazione/)
  await expect(first.locator('.stato.bad')).toHaveText('In ritardo di 5 giorni')
  await expect(first).toContainText('Segue: il tesoriere')
  await expect(deadlines.locator('article')).toHaveCount(5)
  // Le due parti: la seconda ha tante righe quante ne conta il numero in cima.
  await expect(deadlines.locator('.gruppo')).toHaveText(['In ritardo', 'Nei prossimi 30 giorni'])
  await expect(deadlines.locator('.gruppo').last().locator('~ article')).toHaveCount(4)
  for (const what of [
    /Convocazione dell.Assemblea/,
    'Bando regionale per la formazione',
    'Contare i messaggi senza risposta da più di 5 giorni',
  ])
    await expect(deadlines).toContainText(what)
  await expect(deadlines).not.toContainText('Save the date del Raduno')
  await expect(deadlines).not.toContainText('Bando per i mercati contadini')
  await expect(
    deadlines.locator('article', { hasText: 'Nomina per la piattaforma della newsletter' }).locator('.stato.bad'),
  ).toHaveText('Nessuno la segue')
  // O7: la scadenza fiscale fatta in ritardo 40 giorni fa conta se cade nell'anno di oggi.
  const sameYear = new Date(Date.now() - 40 * 86_400_000).getFullYear() === new Date().getFullYear()
  // A gennaio c'è anche la riga dell'anno chiuso: si guarda quella dell'anno di oggi.
  const year = new Date().getFullYear()
  await expect(page.getByText(new RegExp(`^Adempimenti fatti in ritardo nel ${year}: \\d+$`))).toHaveText(
    new RegExp(`: ${sameYear ? 1 : 0}$`),
  )
})

test('le delibere degli ultimi 12 mesi, dalla più recente, col verbale', async ({ page }) => {
  await page.goto('/riservata')
  const resolutions = await openGroup(page, 'delibere')
  const first = resolutions.locator('article').first()
  // TSb: la riga si apre dal titolo, che è il link al verbale; il tasto «Apri il verbale» non c'è più.
  await expect(first.getByRole('heading')).toHaveText('Calendario dei mercati di primavera · apri il verbale')
  await expect(first).toContainText(/Coordinamento · \d{1,2} \w+.* · ratificata il \d{1,2} \w+/)
  const title = first
    .getByRole('heading')
    .getByRole('link', { name: 'Calendario dei mercati di primavera · apri il verbale', exact: true })
  await expect(title).toHaveAttribute('href', /^https:\/\/(drive|docs)\.google\.com\//)
  await expect(title).toHaveText('Calendario dei mercati di primavera · apri il verbale')
  expect((await title.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(resolutions.getByRole('link', { name: /Apri il verbale/ })).toHaveCount(0)
  await expect(resolutions.locator('.btn')).toHaveCount(0)
  await expect(resolutions.locator('article', { hasText: 'Spesa per il webinar sui suoli' })).toContainText(
    'Verbale non ancora nel Drive',
  )
  await expect(
    resolutions.locator('article', { hasText: 'Spesa per il webinar sui suoli' }).getByRole('link'),
  ).toHaveCount(0)
  await expect(resolutions).not.toContainText('Deleghe bancarie')
  // Le delibere più vecchie restano nel loro «details», dentro il gruppo.
  const more = resolutions.locator('details.altre > summary')
  await expect(more).toHaveText('Le altre 2 delibere degli ultimi 12 mesi')
  await expect(resolutions.locator('article:visible')).toHaveCount(5)
  await more.click()
  await expect(resolutions.locator('article:visible')).toHaveCount(7)
})

test('le questioni aperte, con chi le segue', async ({ page }) => {
  await page.goto('/riservata')
  const issues = await openGroup(page, 'questioni')
  await expect(issues.locator('article')).toHaveCount(3)
  await expect(issues).toContainText('Diritti dei soci sostenitori')
  await expect(issues).toContainText('Doppio tesseramento con altre associazioni')
  await expect(issues).not.toContainText('Service audio e video del Raduno')
  await expect(
    issues.locator('article', { hasText: 'Codice etico per sponsorizzazioni e donazioni' }).locator('.stato.bad'),
  ).toHaveText('Nessuno la segue')
})

test('il budget per cantiere e impegno: previsto, speso, percentuale, il totale e chi l’ha aggiornato', async ({
  page,
}) => {
  await page.goto('/riservata')
  const budget = await openGroup(page, 'budget')
  await expect(budget.locator('article', { hasText: 'Ciclo webinar e corsi' })).toContainText(
    'Previsto 5.000 € · speso 1.200 € (24%)',
  )
  await expect(budget.locator('article', { hasText: 'Sito web' })).toContainText('Previsto 500 € · speso 500 € (100%)')
  await expect(budget.locator('article', { hasText: 'Raduno di Cervia' })).toContainText(
    'Previsto 4.771,50 € · speso 4.210 € (88%)',
  )
  await expect(budget.locator('article', { hasText: 'Tesseramento online (IMP-0003)' })).toContainText(
    'Previsto 800 € · speso 200 € (25%)',
  )
  await expect(budget).toContainText('Totale: previsto 11.671,50 € · speso 6.410 € (55%)')
  await expect(budget).toContainText(/Aggiornato dal tesoriere il \d{1,2} \w+/)
})

test('i numeri dei soci, dal Foglio soci inventato: solo conteggi, nessun nome', async ({ page }) => {
  await page.goto('/riservata')
  // TSb: i numeri stanno nel gruppo «Soci», che si apre; il titolo ha dopo il nome il numero dei soci in regola.
  const soci = (await openGroup(page, 'soci')).locator('.numeri')
  const c = DEMO_SOCI_COUNTS
  await expect(soci.locator('.card')).toHaveText([
    `${c.inGoodStanding} in regola`,
    `${c.dueForRenewal} da rinnovare`,
    `${c.notInGoodStanding} non in regola`,
    new RegExp(`^${c.paidAhead} già in regola per il \\d{4}$`),
  ])
  await expect(page.getByText(`Soci non receduti: ${c.members} · receduti: ${c.left}`)).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Abate')
  await expect(page.locator('main')).not.toContainText('@example.org')
  // La riga dei rinnovi, che c'è solo da gennaio ad aprile, sta in soci.spec.ts: cambia l'istantanea nel KV.
})

// --- T6: gli impegni. Il Foglio inventato ha dieci impegni dell'anno; la stesura di prova di «La cura della Bussola»
// è passata dal Modulo, ed è in «Da approvare».

test('«Da approvare»: chi aspetta il Coordinamento, chi aspetta il Direttivo, con le date, e il respinto col motivo', async ({
  page,
}) => {
  await page.goto('/riservata')
  const card = await openGroup(page, 'approvare')
  await expect(card.locator('.gruppo')).toHaveText(['Aspettano il Coordinamento', 'Aspettano il Direttivo', 'Respinti'])
  // Nell'ordine: le due proposte, quella approvata dal Coordinamento, il respinto. Da TSb chi aspetta si apre dal
  // titolo, che dice dove porta a chi usa un lettore di schermo; il respinto ha il titolo semplice.
  await expect(card.locator('article h3')).toHaveText([
    'La cura della Bussola · apri la scheda',
    'Tesseramento online · apri la scheda',
    'Corso di potatura · apri la scheda',
    'Stand alla fiera regionale',
  ])
  await expect(card.locator('article h3 a.voce')).toHaveCount(3)
  await expect(card.getByRole('link', { name: /Apri la scheda/ })).toHaveCount(0)
  await expect(card.locator('article', { hasText: 'La cura della Bussola' })).toContainText(/Proposto il \d{1,2} \w+/)
  await expect(card.locator('article', { hasText: 'Tesseramento online' })).toContainText(/Proposto il \d{1,2} \w+/)
  await expect(card.locator('article', { hasText: 'Corso di potatura' })).toContainText(
    /Approvato dal Coordinamento il \d{1,2} \w+/,
  )
  await expect(card.locator('article', { hasText: 'Stand alla fiera regionale' })).toContainText(
    'Motivo: Il Coordinamento preferisce aspettare il bando di primavera.',
  )
})

test('«Impegni»: i coperti dell’anno, il compenso senza scheda approvata e il tasto del Modulo', async ({ page }) => {
  await page.goto('/riservata')
  const card = await openGroup(page, 'impegni')
  await expect(page.getByText('Impegni coperti: 3 su 8 (38%)', { exact: true })).toBeVisible()
  await expect(card.locator('article', { hasText: 'Tesseramento online' }).locator('.stato.bad')).toHaveText(
    'Compenso senza scheda approvata',
  )
  // Da TSb lo stesso compenso si conta anche sul titolo del gruppo: una riga rossa fra le righe, una sul titolo.
  await expect(card.locator('article .stato.bad')).toHaveCount(1)
  await expect(card.locator(':scope > summary .stato.bad')).toHaveText('1 compenso senza scheda')
  await expect(card.getByRole('link', { name: /Apri la scheda/ })).toHaveCount(0)
  await expect(card.locator('article h3 a.voce')).toHaveCount(await card.locator('article').count())
  await expect(card.locator('article', { hasText: 'Banco dei semi agli scambi' })).toContainText(
    'Preso · una persona di Semi e Biodiversità',
  )
  await expect(page.locator('main')).not.toContainText(/fittizi/i)
  await expect(page.getByRole('link', { name: 'Proponi un impegno' })).toHaveAttribute(
    'href',
    'https://docs.google.com/forms/d/e/1FAIpQLSimpegno/viewform',
  )
})

test('la scheda in sette blocchi, dalla Riservata, e si torna', async ({ page }) => {
  await page.goto('/riservata')
  // Da TSb si apre dal titolo della riga, nel gruppo «Da approvare».
  const title = (await openGroup(page, 'approvare')).getByRole('link', {
    name: 'La cura della Bussola · apri la scheda',
    exact: true,
  })
  expect((await title.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await title.click()
  await expect(page).toHaveURL(/\/riservata\/impegni\/IMP-0001$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('La cura della Bussola')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    '1. Cosa si fa',
    '2. Per quale cantiere o GdL',
    '3. Quanto tempo',
    '4. Cosa si consegna e chi verifica',
    '5. Come si è pagati',
    '6. Chi l’ha approvato',
    '7. Se serve smettere',
  ])
  await expect(page.locator('main')).toContainText('Bozza di prova.')
  // Gli a capo scritti nel Modulo restano nei testi liberi della scheda.
  await expect(page.locator('main .testo-libero').first()).toHaveCSS('white-space', 'pre-line')
  await expect(page.locator('main')).toContainText('socio n. 12 · Direttivo')
  await expect(page.locator('main')).not.toContainText('@')
  await page.getByRole('link', { name: 'Torna alla Riservata' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Riservata')
})

test('la scheda di un impegno rispetta la definizione di fatto', async ({ page }) => {
  await page.goto('/riservata/impegni/IMP-0003')
  await expect(page.getByText('Compenso senza scheda approvata')).toBeVisible()
  await expectDefinitionOfDone(page)
})

test('dalla barra si passa ai Cantieri e si torna', async ({ page }) => {
  await page.goto('/riservata')
  // Nella barra: «Cantieri» è anche nel titolo del primo gruppo, «Cantieri fermi o in ritardo».
  await page.getByRole('navigation', { name: 'Sezioni' }).getByRole('link', { name: 'Cantieri' }).click()
  await expect(page).toHaveURL(/\/cantieri$/)
  await page.getByRole('link', { name: 'Riservata' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Riservata')
})

test('/riservata rispetta la definizione di fatto', async ({ page }) => {
  await page.goto('/riservata')
  await expectDefinitionOfDone(page)
})

// Da TSb i gruppi sono «details» anche loro: si aprono tutti, i nove, quello delle delibere più vecchie e (dal 30/11)
// quello degli altri impegni, perché la definizione di fatto guardi ogni riga, ogni link del titolo e ogni tasto.
test('/riservata rispetta la definizione di fatto anche coi gruppi e le delibere più vecchie aperti', async ({
  page,
}) => {
  await page.goto('/riservata')
  // Si aprono senza toccarli: col tocco il focus resterebbe sul summary, e i Tab non partirebbero dall'inizio.
  await page.locator('details').evaluateAll((all) => all.forEach((details) => details.setAttribute('open', '')))
  await expect(page.locator('details:not([open])')).toHaveCount(0)
  await expect(page.locator('details')).toHaveCount(11)
  await expectDefinitionOfDone(page)
})

test('l’impegno che non c’è ha un tasto solo, pieno, per tornare alla Riservata', async ({ page }) => {
  const response = await page.goto('/riservata/impegni/IMP-9999')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Impegno non trovato')
  await expect(page.locator('main a.btn, main button.btn')).toHaveCount(1)
  await expect(page.locator('main .btn')).toHaveClass('btn')
  await page.getByRole('link', { name: 'Torna alla Riservata' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Riservata')
})
