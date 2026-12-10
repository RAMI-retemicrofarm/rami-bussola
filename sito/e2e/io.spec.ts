import { expect, test } from '@playwright/test'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { DEMO_OFFICE_PAGE_URL } from '../../motore/scripts/demo-kv.ts'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { enterFromLink, enterWithoutScript, membersHost } from './soci-entrati.ts'

// Io (T9), nel browser: per il socio la quota, la causale da copiare ed «Esci»; per chi entra con Access i ruoli.
// Chi è in regola nel seed entra fino al 31/3 dell'anno prossimo.
const untilYear = new Date().getFullYear() + 1
const reason = (memberNumber: string) => `tesseramento socio ${untilYear} n. ${memberNumber}`

test.describe('il socio', () => {
  test.use(membersHost)

  test('dalla barra arriva a Io, e ci trova fino a quando vale la quota, l’IBAN e la causale', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.locator('nav.barra').getByRole('link', { name: 'Io' }).click()
    await expect(page).toHaveURL(/\/io$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Io')
    await expect(page.locator('nav.barra a[aria-current="page"]')).toHaveText('Io')
    await expect(page.getByText(`Vale fino al 31/3/${untilYear}`)).toBeVisible()
    await expect(page.getByText(reason(DEMO_LINKS.member.memberNumber), { exact: true })).toBeVisible()
    await expect(page.getByText('IT60 X054 2811 1010 0000 0123 456')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Esci' })).toBeVisible()
    await expect(page.getByText('I tuoi ruoli')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Segreteria' })).toHaveCount(0)
  })

  test('«Copia» copia la causale, e per un momento dice «Copiato»', async ({ page, context, browserName }) => {
    // Chromium chiede il permesso per scrivere negli appunti; WebKit lo dà al tocco, e non conosce il permesso.
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/io')
    const copy = page.getByRole('button', { name: 'Copia la causale' })
    await copy.click()
    await expect(page.getByRole('button', { name: 'Copiato' })).toBeVisible()
    // L'esito va anche nella riga per chi ascolta la pagina: quella della causale, non quella dell'IBAN.
    await expect(page.getByRole('status').filter({ hasText: 'Copiato.' })).toHaveCount(1)
    if (browserName === 'chromium')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(reason(DEMO_LINKS.member.memberNumber))
    // Dopo 2 secondi il tasto torna com'era.
    await expect(copy).toBeVisible({ timeout: 4000 })
  })

  test('chi è da rinnovare legge il giorno fino a cui entra', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.renewing.key)
    await page.goto('/io')
    await expect(page.getByText(/^Vale fino al \d{1,2}\/\d{1,2}\/\d{4}$/)).toBeVisible()
    await expect(page.getByText(`n. ${DEMO_LINKS.renewing.memberNumber}`)).toBeVisible()
  })

  test('«Esci» toglie il cookie, e la pagina dopo è /entra', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/io')
    await page.getByRole('button', { name: 'Esci' }).click()
    await expect(page).toHaveURL(/\/entra$/)
    await expect(page.getByText('Per entrare tocca il link che hai ricevuto per mail o su WhatsApp.')).toBeVisible()
    expect(await page.context().cookies()).toEqual([])
    await page.goto('/io')
    await expect(page).toHaveURL(/\/entra$/)
  })

  test('Io del socio passa la definizione di fatto', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/io')
    await expect(page.getByRole('button', { name: 'Copia la causale' })).toBeVisible()
    await expectDefinitionOfDone(page)
  })

  test.describe('con JavaScript spento', () => {
    test.use({ javaScriptEnabled: false })

    test('Io funziona: la quota e la causale si leggono, «Copia» non c’è, ed «Esci» porta a /entra', async ({
      page,
    }) => {
      await enterWithoutScript(page, DEMO_LINKS.member.key)
      await page.goto('/io')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Io')
      await expect(page.getByText(`Vale fino al 31/3/${untilYear}`)).toBeVisible()
      await expect(page.getByText(reason(DEMO_LINKS.member.memberNumber), { exact: true })).toBeVisible()
      await expect(page.getByText('IT60 X054 2811 1010 0000 0123 456')).toBeVisible()
      await expect(page.getByRole('button', { name: /Copia/ })).toHaveCount(0)
      await page.getByRole('button', { name: 'Esci' }).click()
      await expect(page).toHaveURL(/\/entra$/)
      await page.goto('/io')
      await expect(page).toHaveURL(/\/entra$/)
    })
  })
})

test.describe('chi entra con Access', () => {
  const as = (email: string) => ({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': email } })

  test.describe('il Direttivo', () => {
    test.use(as(DEMO_EMAILS.board))

    test('trova in Io i suoi ruoli e da dove si entra nella Riservata, senza «Esci» né «Segreteria»', async ({
      page,
    }) => {
      await page.goto('/')
      await expect(page.locator('nav.barra a')).toHaveText(['Home', 'Cantieri', 'Gruppi', 'Impegni', 'Io', 'Riservata'])
      await page.locator('nav.barra').getByRole('link', { name: 'Io' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Io')
      await expect(page.getByRole('heading', { level: 2, name: 'I tuoi ruoli' })).toBeVisible()
      await expect(page.locator('ul.ruoli li')).toHaveText(['Direttivo'])
      await expect(
        page.getByText('Per la Riservata entra sempre da rami-bussola.pages.dev: dal link dei soci non si vede.'),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Esci' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Segreteria' })).toHaveCount(0)
    })

    test('Io passa la definizione di fatto', async ({ page }) => {
      await page.goto('/io')
      await expect(page.locator('ul.ruoli li')).toHaveText(['Direttivo'])
      await expectDefinitionOfDone(page)
    })
  })

  test.describe('il rappresentante, che è anche socio', () => {
    test.use(as(DEMO_EMAILS.rep))

    test('trova il suo ruolo col gruppo, e la sua quota con la causale', async ({ page }) => {
      await page.goto('/io')
      await expect(page.locator('ul.ruoli li')).toHaveText(['Rappresentante del GdL Orti e Suoli'])
      await expect(page.getByText(`Vale fino al 31/3/${untilYear}`)).toBeVisible()
      await expect(page.getByText(reason(DEMO_LINKS.rep.memberNumber), { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Esci' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Segreteria' })).toHaveCount(0)
      await expectDefinitionOfDone(page)
    })
  })

  test.describe('la segreteria', () => {
    test.use(as(DEMO_EMAILS.office))

    test('trova il suo ruolo; «Segreteria» non sta nella barra', async ({ page }) => {
      await page.goto('/io')
      await expect(page.locator('ul.ruoli li')).toHaveText(['Segreteria'])
      await expect(page.locator('nav.barra a')).toHaveText(['Home', 'Cantieri', 'Gruppi', 'Impegni', 'Io', 'Riservata'])
    })

    test('ha «Segreteria» come primo tasto di Io, che porta alla pagina della segreteria', async ({ page }) => {
      await page.goto('/io')
      // Il tasto non si segue: l'indirizzo del seed è finto, e la pagina vera chiede l'accesso a Google.
      const office = page.getByRole('main').getByRole('link', { name: 'Segreteria', exact: true })
      await expect(office).toHaveAttribute('href', DEMO_OFFICE_PAGE_URL)
      await expect(page.getByRole('main').locator('a.btn, button').first()).toHaveText('Segreteria')
      await expect(page.locator('h1 + a.btn')).toHaveText('Segreteria')
      await expect(page.getByRole('link', { name: 'Segreteria', exact: true })).toHaveCount(1)
    })

    test('Io con «Segreteria» passa la definizione di fatto', async ({ page }) => {
      await page.goto('/io')
      await expect(page.getByRole('link', { name: 'Segreteria', exact: true })).toBeVisible()
      await expectDefinitionOfDone(page)
    })
  })
})
