import { expect, test, type Page } from '@playwright/test'
import { ANSWER_BUTTONS, SOCI_SHEETS } from '../../motore/src/members.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { apriSegreteria } from './segreteria-finta.ts'
import { motoreVero, type MotoreVero } from './segreteria-motore.ts'

// «Messaggi» (T5, flusso F) col motore vero: chi segue cosa, i cinque tasti, la risposta pronta da copiare. Le schede
// «Canali» e «Risposte pronte» partono con le righe che scrive setupSoci.

const tasto = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const titolo = (page: Page) => page.getByRole('heading', { level: 1 })
const voce = (page: Page, nome: string) => page.locator(`.voce[data-tasto="${nome}"]`)

// Da TSd la pagina si apre su «Oggi» (scelta del titolare del 2/12/2026): le prove di qui vanno poi in «Messaggi».
async function apri(page: Page, motore: MotoreVero) {
  await apriSegreteria(page, motore.rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
}

async function fatto(page: Page) {
  await page.locator('.marchio').click()
  await expectDefinitionOfDone(page)
}

const BOTTONI = ['Iscrizione', 'Informazioni', 'Collaborazioni', 'Stampa', 'Coordinamento o GdL']

test('«Messaggi» è la quarta voce: in cima chi segue cosa, «Nessuno lo segue» in rosso; i cinque tasti in ordine', async ({
  page,
}) => {
  await apri(page, motoreVero())
  // Da TSd le voci sono Oggi, Soci, Pagamenti, Messaggi: «Messaggi» resta la quarta.
  await expect(page.locator('.sezioni button')).toHaveText([/^Oggi/, 'Soci', 'Pagamenti', 'Messaggi'])
  await tasto(page, 'Messaggi').click()
  await expect(titolo(page)).toHaveText('Messaggi')
  await expect(tasto(page, 'Messaggi')).toHaveAttribute('aria-current', 'page')
  const canali = page.locator('.card .riga')
  await expect(canali.locator('.etichetta')).toHaveText(['Mail della segreteria', 'Instagram', 'PEC'])
  // Al primo giorno nessuno è scritto, ed è vero: in rosso, a parole e col triangolo.
  await expect(canali.locator('.stato')).toHaveText(['Nessuno lo segue', 'Nessuno lo segue', 'Nessuno lo segue'])
  for (const riga of await canali.locator('.stato').all()) {
    await expect(riga).toHaveClass(/\bbad\b/)
    await expect(riga.locator('.tri')).toHaveCount(1)
  }
  await expect(page.getByRole('heading', { name: 'Che messaggio è?' })).toBeVisible()
  await expect(page.locator('.voce .voce-nome')).toHaveText(BOTTONI)
  await expect(voce(page, 'Iscrizione')).toContainText('Vuole iscriversi')
  await expect(voce(page, 'Coordinamento o GdL')).toContainText('Riguarda il Coordinamento o un gruppo')
  // Alte almeno 56 px.
  for (const riga of await page.locator('.voce').all())
    expect((await riga.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(56)
})

test('chi segue un canale e il suo sostituto, scritti nel Foglio', async ({ page }) => {
  const motore = motoreVero()
  const canali = motore.sheets[SOCI_SHEETS.channels.name] ?? []
  canali[1] = ['Mail della segreteria', 'Marco Rossi', 'Anna Neri']
  canali[2] = ['Instagram', '', 'Anna Neri']
  canali[3] = ['PEC', 'Marco Rossi', '']
  await apri(page, motore)
  await tasto(page, 'Messaggi').click()
  const righe = page.locator('.card .riga')
  await expect(righe.nth(0)).toHaveText('Mail della segreteriaLo segue Marco RossiSostituto: Anna Neri')
  await expect(righe.nth(1)).toHaveText('InstagramNessuno lo segueSostituto: Anna Neri')
  await expect(righe.nth(2)).toHaveText('PECLo segue Marco RossiNessun sostituto')
})

test('«Iscrizione» in tre tocchi: Messaggi, il tasto, «Copia», che copia il testo intero e dice «Copiato»', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const motore = motoreVero()
  await apri(page, motore)
  await tasto(page, 'Messaggi').click()
  await voce(page, 'Iscrizione').click()
  await expect(titolo(page)).toHaveText('Iscrizione')
  await expect(page.getByText('Risposta pronta. Copiala e incollala in Gmail o su Instagram.')).toBeVisible()
  const testo = page.getByLabel('Il testo da copiare')
  await expect(testo).toHaveValue(ANSWER_BUTTONS[0].testo)
  await expect(testo).toHaveAttribute('readonly', '')
  // «Copia» sta sopra il testo: si tocca prima di leggere.
  const copia = tasto(page, 'Copia')
  expect((await copia.boundingBox())?.y ?? 0).toBeLessThan((await testo.boundingBox())?.y ?? 0)
  await copia.click()
  await expect(tasto(page, 'Copiato')).toHaveAttribute('data-state', 'copied')
  await expect(page.locator('#esito-risposta')).toHaveText('Copiato. Incollalo in Gmail o su Instagram.')
  if (browserName === 'chromium')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ANSWER_BUTTONS[0].testo)
  await expect(copia).toBeVisible({ timeout: 4000 })
  await expect(
    page.getByText('Per cambiare il testo, modificalo nel Foglio soci, scheda «Risposte pronte».'),
  ).toBeVisible()
  // Indietro torna a Messaggi, sul tasto di prima.
  await tasto(page, '‹ Indietro').click()
  await expect(titolo(page)).toHaveText('Messaggi')
  await expect(voce(page, 'Iscrizione')).toBeFocused()
})

test('«Collaborazioni», «Stampa» e «Coordinamento o GdL» dicono a chi passarlo, come, e cosa rispondere subito', async ({
  page,
}) => {
  await apri(page, motoreVero())
  await tasto(page, 'Messaggi').click()
  for (const riga of ANSWER_BUTTONS.filter((answer) => answer.kind === 'pass')) {
    await voce(page, riga.tasto).click()
    await expect(titolo(page)).toHaveText(riga.tasto)
    await expect(page.getByRole('heading', { level: 2 })).toHaveText([
      'A chi passarlo',
      'Come passarlo',
      'Cosa rispondere subito',
    ])
    await expect(page.locator('main strong')).toHaveText(riga['a chi passare'])
    await expect(page.getByText(riga.come, { exact: true })).toBeVisible()
    await expect(page.getByLabel('Il testo da copiare')).toHaveValue(riga.testo)
    await expect(tasto(page, 'Copia')).toBeVisible()
    await tasto(page, '‹ Indietro').click()
  }
})

test('ciò che manca nel Foglio soci lo dice, e i cinque tasti ci sono lo stesso', async ({ page }) => {
  const motore = motoreVero()
  delete motore.sheets[SOCI_SHEETS.channels.name]
  // «Stampa» senza la sua riga; «Collaborazioni» senza a chi passarlo né il testo.
  const risposte = motore.sheets[SOCI_SHEETS.answers.name] ?? []
  motore.sheets[SOCI_SHEETS.answers.name] = risposte
    .filter((riga) => riga[0] !== 'Stampa')
    .map((riga) => (riga[0] === 'Collaborazioni' ? [riga[0], '', '', riga[3]] : riga))
  await apri(page, motore)
  await tasto(page, 'Messaggi').click()
  await expect(
    page.getByText('Manca la scheda «Canali» nel Foglio soci. Avvisa chi cura la Bussola: deve crearla.'),
  ).toBeVisible()
  await expect(page.locator('.voce')).toHaveCount(5)
  await expect(voce(page, 'Stampa')).toContainText('Manca la riga in «Risposte pronte».')
  await expect(voce(page, 'Iscrizione')).not.toContainText('Manca la riga')
  await voce(page, 'Stampa').click()
  await expect(
    page.getByText(
      "Per «Stampa» non c'è ancora una riga in «Risposte pronte». Aggiungila nel Foglio soci: il nome del tasto, il testo, a chi passare e come.",
    ),
  ).toBeVisible()
  await expect(tasto(page, 'Copia')).toHaveCount(0)
  await tasto(page, '‹ Indietro').click()
  await voce(page, 'Collaborazioni').click()
  await expect(page.getByText('Non è scritto a chi passarlo. Scrivilo nella scheda «Risposte pronte».')).toBeVisible()
  await expect(
    page.getByText("Non c'è il testo della risposta. Scrivilo nella scheda «Risposte pronte»."),
  ).toBeVisible()
  await expect(tasto(page, 'Copia')).toHaveCount(0)
})

test('senza la scheda «Risposte pronte» la riga rossa sta sopra i tasti, e ogni tasto la ripete', async ({ page }) => {
  const motore = motoreVero()
  delete motore.sheets[SOCI_SHEETS.answers.name]
  await apri(page, motore)
  await tasto(page, 'Messaggi').click()
  const manca = 'Manca la scheda «Risposte pronte» nel Foglio soci. Avvisa chi cura la Bussola: deve crearla.'
  await expect(page.getByText(manca)).toBeVisible()
  await expect(page.locator('.voce')).toHaveCount(5)
  await voce(page, 'Informazioni').click()
  await expect(page.getByText(manca)).toBeVisible()
})

test('«Messaggi» e una risposta pronta passano la definizione di fatto, anche a 320 px', async ({ page }) => {
  await apri(page, motoreVero())
  await tasto(page, 'Messaggi').click()
  await fatto(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fatto(page)
  await voce(page, 'Informazioni').click()
  await fatto(page)
  await page.setViewportSize({ width: 393, height: 852 })
  await fatto(page)
  await tasto(page, '‹ Indietro').click()
  await voce(page, 'Coordinamento o GdL').click()
  await fatto(page)
})
