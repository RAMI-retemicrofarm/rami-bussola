import { expect, test } from '@playwright/test'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { expectDefinitionOfDone } from './fatto.ts'

// Il dominio dei soci non ha Access: in locale ci si passa con l'host di prova, senza la mail di prova.
const membersHost = { extraHTTPHeaders: { 'X-Bussola-Prova-Host': 'bussola.retemicrofarm.it' } }

/** I titoli delle otto parti, nell'ordine della pagina e dell'indice. */
const PARTS = [
  'Chi tratta i tuoi dati',
  'Quali dati e perché',
  'Su cosa si basa',
  'Dove stanno',
  'Cookie e memoria del telefono',
  'Quanto li teniamo',
  'I tuoi diritti',
  'Da gennaio, per i soci',
]

test.describe('il dominio dei soci', () => {
  test.use(membersHost)

  // Il segretario ha confermato il testo il 25/11/2026; il 29/11 il titolare ha scelto di togliere la scritta «Bozza».
  test('l’informativa si apre senza entrare, confermata, senza la scritta «Bozza»', async ({ page }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Come usiamo i dati')
    await expect(page.getByText('Bozza')).toHaveCount(0)
    for (const title of ['Chi tratta i tuoi dati', 'Dove stanno', 'Quanto li teniamo', 'I tuoi diritti'])
      await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Scrivi a segreteria@retemicrofarm.it' })).toHaveAttribute(
      'href',
      'mailto:segreteria@retemicrofarm.it',
    )
    await expect(page.getByText(/registri degli accessi: mail, indirizzo IP, paese, ora ed esito/)).toBeVisible()
    await expect(page.locator('nav.barra')).toHaveCount(0)
    await expectDefinitionOfDone(page)
  })

  test('l’indice in cima porta a ogni parte, e da ogni parte «Torna all’indice» riporta su', async ({ page }) => {
    await page.goto('/privacy')
    const index = page.getByRole('navigation', { name: 'In questa pagina · 8' })
    await expect(index.getByRole('link')).toHaveText(PARTS)
    await expect(page.getByRole('link', { name: 'Torna all’indice' })).toHaveCount(PARTS.length)
    await index.getByRole('link', { name: 'I tuoi diritti' }).click()
    await expect(page).toHaveURL(/#diritti$/)
    await expect(page.getByRole('heading', { level: 2, name: 'I tuoi diritti' })).toBeInViewport()
    await page.getByRole('link', { name: 'Torna all’indice' }).nth(PARTS.indexOf('I tuoi diritti')).click()
    await expect(page).toHaveURL(/#indice$/)
    await expect(index).toBeInViewport()
  })

  // Da T9 sul dominio dei soci si entra col link personale (entra.spec.ts): a chi non è entrato ogni altra pagina
  // risponde con /entra, senza dati.
  test('ogni altra pagina, a chi non è entrato, porta a /entra e non mostra dati', async ({ page }) => {
    await page.goto('/cantieri')
    await expect(page).toHaveURL(/\/entra$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Entra nella Bussola')
    await expect(page.locator('nav.barra')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('Scambio di semi')
  })
})

test.describe('la Riservata', () => {
  test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': DEMO_EMAILS.board } })

  test('chi entra legge la stessa informativa, con la barra', async ({ page }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Come usiamo i dati')
    await expect(page.locator('nav.barra')).toBeVisible()
    // Con la barra, lo stesso indice e gli stessi «Torna all’indice».
    await expect(page.getByRole('navigation', { name: 'In questa pagina · 8' }).getByRole('link')).toHaveText(PARTS)
    await expect(page.getByRole('link', { name: 'Torna all’indice' })).toHaveCount(PARTS.length)
  })
})
