import { expect, test } from '@playwright/test'
import { MEMBERS_KEY, romeDate, type CalendarDate } from '@bussola/condiviso'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { DEMO_SOCI_COUNTS, DEMO_SOCI_NOW, demoSociSheets } from '../../motore/src/demo-soci.ts'
import { buildMembersSnapshot, readMembersSheets } from '../../motore/src/members-snapshot.ts'
import { SOCI_SHEETS } from '../../motore/src/members.ts'
import { memoryWorkbook } from '../../motore/src/memory.ts'

// I numeri dei soci nella Riservata a due date diverse: la prova scrive da sé l'istantanea nel KV locale, come fa il
// seed, e per questo gira da sola (progetto «soci» di playwright.config.ts), dopo le prove che leggono gli stessi numeri.
test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': DEMO_EMAILS.board } })
// Le prove di questo file scrivono la stessa chiave del KV locale: una alla volta, nell'ordine.
test.describe.configure({ mode: 'serial' })

/** Il Foglio soci inventato senza soci né pagamenti: com'è quello vero finché il libro soci non è migrato (TB). */
function emptySociSheets() {
  const sheets = demoSociSheets()
  for (const name of [SOCI_SHEETS.members.name, SOCI_SHEETS.payments.name]) sheets[name] = [sheets[name]?.[0] ?? []]
  return sheets
}

/** I numeri dei soci del Foglio inventato al giorno dato, scritti nel KV locale come li scrive il seed. */
function publishMembers(today: CalendarDate, sheets = demoSociSheets()) {
  const soci = readMembersSheets(memoryWorkbook(sheets), romeDate)
  const content = buildMembersSnapshot(soci.members, soci.payments, soci.settings.dues, today)
  const folder = mkdtempSync(join(tmpdir(), 'bussola-soci-'))
  try {
    const file = join(folder, 'soci.json')
    writeFileSync(file, JSON.stringify({ ...content, publishedAt: new Date().toISOString() }))
    execFileSync(
      'npx',
      ['wrangler', 'kv', 'key', 'put', MEMBERS_KEY, '--path', file, '--binding', 'BUSSOLA', '--local'],
      {
        cwd: fileURLToPath(new URL('../', import.meta.url)),
        stdio: 'ignore',
      },
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  return content
}

const DEMO_DAY = romeDate(DEMO_SOCI_NOW)

test('la riga dei rinnovi c’è da gennaio ad aprile, coi numeri del motore, e non negli altri mesi', async ({
  page,
}) => {
  // Da TSb i numeri stanno nel gruppo «Soci», che parte chiuso: per vederli si apre.
  const soci = page.locator('details.sezione#soci .numeri')
  const openSoci = () => page.locator('details.sezione#soci > summary').click()
  const renewals = page.getByText(/^Rinnovi \d{4}: \d+ su \d+ \(\d+%\) · bersaglio: oltre il 92% al 31\/3$/)
  try {
    // Il 5/11/2026, il giorno del Foglio inventato e del seed: i conteggi di sempre, nessuna riga.
    publishMembers(DEMO_DAY)
    await page.goto('/riservata')
    await expect(soci.locator('.card').first()).toHaveText(`${DEMO_SOCI_COUNTS.inGoodStanding} in regola`)
    await expect(renewals).toHaveCount(0)
    // Il 10/2/2027: la riga, coi numeri che il motore conta sullo stesso Foglio.
    const february = publishMembers('2027-02-10')
    expect(february.renewals).toEqual({ year: 2027, renewed: 1, base: 11, percent: 9, until: '03-31' })
    await page.goto('/riservata')
    await expect(renewals).toHaveText('Rinnovi 2027: 1 su 11 (9%) · bersaglio: oltre il 92% al 31/3')
    await expect(soci.locator('.card').first()).toHaveText(`${february.counts.inGoodStanding} in regola`)
    // Il titolo del gruppo ha lo stesso numero del primo riquadro.
    await expect(page.locator('#soci .conto')).toHaveText(new RegExp(`^\\s*· ${february.counts.inGoodStanding}$`))
    await openSoci()
    await expect(page.getByText('Contati il 10 febbraio 2027', { exact: false })).toBeVisible()
  } finally {
    // Il KV locale torna com'era per chi prova dopo.
    publishMembers(DEMO_DAY)
  }
  await page.goto('/riservata')
  await expect(renewals).toHaveCount(0)
})

// TB: finché il libro soci non è migrato, «0 in regola» e «Rinnovi: 0 su 0» sarebbero numeri finti.
test('con un Foglio soci senza soci la Riservata non scrive numeri finti, neanche a febbraio', async ({ page }) => {
  try {
    for (const day of [DEMO_DAY, '2027-02-10'] as const) {
      const empty = publishMembers(day, emptySociSheets())
      expect(empty.counts.members + empty.counts.left).toBe(0)
      await page.goto('/riservata')
      // Subito sotto il titolo «Soci» c'è la frase, e non la griglia dei numeri. Da TSb il titolo è la testata del
      // gruppo, che senza l'anagrafica non ha il numero.
      await page.locator('details.sezione#soci > summary').click()
      await expect(page.locator('details.sezione#soci > summary + p')).toHaveText(
        'L’anagrafica dei soci non è ancora nella Bussola.',
      )
      await expect(page.locator('#soci .numeri')).toHaveCount(0)
      await expect(page.locator('#soci .conto')).toHaveCount(0)
      await expect(page.getByText(/\b0 in regola/)).toHaveCount(0)
      await expect(page.getByText(/0 su 0/)).toHaveCount(0)
      await expect(page.getByText(/^Rinnovi/)).toHaveCount(0)
      // Il resto della Riservata c'è.
      await expect(page.getByRole('heading', { name: 'Ultime delibere' })).toBeVisible()
    }
  } finally {
    publishMembers(DEMO_DAY)
  }
  await page.goto('/riservata')
  await expect(page.locator('details.sezione#soci .numeri .card').first()).toHaveText(
    `${DEMO_SOCI_COUNTS.inGoodStanding} in regola`,
  )
})
