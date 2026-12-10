// Gli attrezzi delle prove nel browser sugli indirizzi dei soci (T9). In locale ci si passa con l'host di prova; i
// link personali sono quelli inventati di DEMO_LINKS, che il seed mette nel KV locale.
import { expect, type Page } from '@playwright/test'

/** L'indirizzo di prova dei soci: lì si entra col link personale, senza la mail di prova di Access. */
export const membersHost = { extraHTTPHeaders: { 'X-Bussola-Prova-Host': 'bussola-soci.pages.dev' } }

/** Il link personale, com'è nella mail e nel messaggio WhatsApp: la chiave sta dopo il `#`. */
export const personalLink = (key: string) => `/entra#t=${key}`

/** I due tocchi di un socio: il link, poi «Entra nella Bussola». Finisce sulla Home. */
export async function enterFromLink(page: Page, key: string) {
  await page.goto(personalLink(key))
  await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
  await expect(page).toHaveURL(/:8788\/$/)
}

/**
 * L'entrata senza passare dalla pagina, per le prove con JavaScript spento: la stessa POST del modulo di `/entra`,
 * dalla stessa origine. Il cookie resta nel contesto del browser.
 */
export async function enterWithoutScript(page: Page, key: string) {
  const response = await page.request.post('/entra', {
    form: { t: key },
    headers: { Origin: 'http://localhost:8788' },
    maxRedirects: 0,
  })
  expect(response.status()).toBe(303)
}
