import { expect, test } from '@playwright/test'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { BETA_FEEDBACK_URL } from './riscontri.ts'

// La fascia «Versione di prova · Dicci com'è andata» (TB), in testa a ogni pagina. L'indirizzo del Modulo dei
// riscontri lo dà playwright.config.ts al server di prova: in wrangler.jsonc la variabile può anche essere vuota.
const PAGES = ['/', '/cantieri', '/gruppi', '/gruppi/GDL-orti', '/link', '/primo-giorno', '/cerca', '/riservata']

test.describe('chi prova, da dentro', () => {
  test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': DEMO_EMAILS.board } })

  for (const path of PAGES)
    test(`${path} ha la fascia: una riga a 320 px, con un tasto di almeno 44 × 44 px`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await page.goto(path)
      const band = page.locator('header .prova')
      await expect(band).toHaveText(/^Versione di prova\s*·\s*Dicci com’è andata$/)

      const link = band.getByRole('link', { name: 'Dicci com’è andata' })
      await expect(link).toHaveAttribute('href', BETA_FEEDBACK_URL)
      const box = await link.boundingBox()
      expect(box?.width, 'larghezza del tasto').toBeGreaterThanOrEqual(44)
      expect(box?.height, 'altezza del tasto').toBeGreaterThanOrEqual(44)

      // Una riga: ogni pezzo di testo della fascia comincia alla stessa altezza. A capo, la differenza è una riga.
      const tops = await band.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const found: number[] = []
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          for (const rect of range.getClientRects()) found.push(rect.top)
        }
        return found
      })
      expect(tops.length).toBeGreaterThanOrEqual(2)
      expect(Math.max(...tops) - Math.min(...tops), 'la fascia sta su una riga').toBeLessThan(4)

      // La fascia non copre il titolo: sta sopra, e la pagina comincia dopo.
      const bandBox = await band.boundingBox()
      const headingBox = await page.locator('main h1').first().boundingBox()
      expect(headingBox?.y ?? 0).toBeGreaterThanOrEqual((bandBox?.y ?? 0) + (bandBox?.height ?? 0))
    })

  test('la Riservata con le due fasce passa la definizione di fatto', async ({ page }) => {
    await page.goto('/riservata')
    await expect(page.locator('header .prova')).toBeVisible()
    await expect(page.locator('header .stanza')).toBeVisible()
    await expectDefinitionOfDone(page)
  })

  test('una pagina senza la fascia della Riservata passa la definizione di fatto', async ({ page }) => {
    await page.goto('/gruppi')
    await expect(page.locator('header .prova')).toBeVisible()
    await expectDefinitionOfDone(page)
  })
})

// Da T9 la fascia c'è anche per il socio entrato (entra.spec.ts); per chi non è entrato no.
test.describe('sull’indirizzo dei soci, per chi non è entrato', () => {
  test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Host': 'bussola.retemicrofarm.it' } })

  for (const path of ['/', '/entra', '/privacy'])
    test(`${path} non ha la fascia`, async ({ page }) => {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.locator('.prova')).toHaveCount(0)
      await expect(page.getByText('Versione di prova')).toHaveCount(0)
    })
})
