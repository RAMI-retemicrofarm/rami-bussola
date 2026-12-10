// I gruppi che si aprono della pagina della segreteria (TSd): trovarli dal nome e aprirli come una persona, toccando il
// titolo. Il nome è quello che la parte aveva prima di TSd; sul titolo, dopo il nome, c'è « · N» quando la parte è un
// elenco, e sotto le parole col triangolo.
import type { Locator, Page } from '@playwright/test'

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Il gruppo col nome dato, anche dentro «Come sta la Bussola». */
export function gruppo(page: Page, nome: string): Locator {
  return page.locator('details.sezione').filter({
    has: page.locator(':scope > summary > .testa', { hasText: new RegExp(`^${literal(nome)}( · \\d+)?$`) }),
  })
}

/** Il titolo del gruppo, tocca per aprire e chiudere. */
export function testata(page: Page, nome: string): Locator {
  return gruppo(page, nome).locator(':scope > summary')
}

const aperto = (details: Locator) => details.evaluate((el) => (el as HTMLDetailsElement).open)

/** Apre il gruppo toccando il titolo, se è chiuso; dentro «Come sta la Bussola», prima quello di fuori. */
export async function apriGruppo(page: Page, nome: string): Promise<Locator> {
  const dentro = gruppo(page, nome)
  const fuori = page.locator('details.sezione').filter({ has: dentro })
  if ((await fuori.count()) && !(await aperto(fuori))) await fuori.locator(':scope > summary').click()
  if (!(await aperto(dentro))) await dentro.locator(':scope > summary').click()
  return dentro
}
