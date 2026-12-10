import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { DEMO_BOARD } from '../../motore/scripts/demo-kv.ts'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { doorActionsOf, forgetMember } from './porta-finta.ts'
import { enterFromLink, enterWithoutScript, membersHost } from './soci-entrati.ts'

// «Mi candido» e «Voglio partecipare» (T10) nel browser, fino alla porta finta (porta-finta.ts), che risponde coi dati
// del seme. La porta ricorda chi ha chiesto cosa, e la seconda volta risponde «già fatto»: le prove vanno in fila, e
// ogni telefono ha il suo socio, così iPhone e Android, che girano insieme, non si rubano la prima volta. Prima di
// cominciare la porta finta dimentica ciò che quel socio ha chiesto, anche in un giro di prima.
test.describe.configure({ mode: 'serial' })
test.use(membersHost)

const ORIGIN = 'http://localhost:8788'

/** Il socio di questo telefono: il 101 sull'iPhone, il 102 (da rinnovare, ma entra) su Android. */
const memberOf = (info: TestInfo) => (info.project.name === 'android' ? DEMO_LINKS.renewing : DEMO_LINKS.member)

/** Il giorno di oggi a Roma, come lo scrive la pagina: «23 novembre». */
const todayText = () =>
  new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'Europe/Rome' }).format(new Date())

/** Le richieste del socio alla porta finta, come azione, impegno o GdL ed esito. */
const actionsOf = async (memberNumber: string) =>
  (await doorActionsOf(memberNumber)).map(({ action, target, outcome }) => ({ action, target, outcome }))

/** Una POST del modulo, dalla stessa origine e coi cookie del telefono: come la manda il browser. */
const post = (page: Page, path: string, form: Record<string, string>) =>
  page.request.post(path, { form, headers: { Origin: ORIGIN }, maxRedirects: 0 })

const confirm = (page: Page) => page.getByRole('button', { name: 'Conferma la candidatura' })
const wantIn = (page: Page) => page.getByRole('button', { name: 'Voglio partecipare' })

// Playwright vuole i parametri scritti come oggetto: qui non serve nessuno dei suoi, solo `info`.
test.beforeAll(async ({ browserName }, info) => {
  expect(browserName).toBeTruthy()
  await forgetMember(memberOf(info).memberNumber)
})

test('«Mi candido»: la rilettura in cinque righe, e senza la spunta non parte niente', async ({ page }, info) => {
  const member = memberOf(info)
  await enterFromLink(page, member.key)
  await page.goto(`/impegni/${DEMO_BOARD.hiddenFee}`)
  await page.getByRole('link', { name: 'Mi candido' }).click()
  await expect(page).toHaveURL(new RegExp(`/impegni/${DEMO_BOARD.hiddenFee}/candidati$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Prima di candidarti')
  await expect(page.locator('main dt')).toHaveText([
    'Cosa si fa',
    'Per quale cantiere o GdL',
    'Quanto tempo e fino a quando',
    'Cosa consegni e chi controlla',
    'Come vieni pagato o rimborsato',
  ])
  await expect(page.locator('.tasto-e-link > button + a[href="/privacy"]')).toHaveCount(1)
  // Il browser ferma il tocco: la spunta è obbligatoria.
  await confirm(page).click()
  await expect(page).toHaveURL(new RegExp(`/candidati$`))
  await expect(page.getByLabel('Ho letto la scheda')).not.toBeChecked()
  expect(await page.getByLabel('Ho letto la scheda').evaluate((box: HTMLInputElement) => box.validity.valid)).toBe(
    false,
  )
  // E se arriva lo stesso, il server lo dice e non chiama la porta.
  const unchecked = await post(page, `/impegni/${DEMO_BOARD.hiddenFee}/candidati`, {})
  expect(unchecked.status()).toBe(400)
  expect(await unchecked.text()).toContain('Spunta «Ho letto la scheda» per candidarti.')
  expect(await actionsOf(member.memberNumber)).toEqual([])
})

test('con la spunta la candidatura arriva alla porta, e la pagina dice chi la riceve', async ({ page }, info) => {
  const member = memberOf(info)
  await enterFromLink(page, member.key)
  await page.goto(`/impegni/${DEMO_BOARD.hiddenFee}/candidati`)
  await page.getByLabel('Ho letto la scheda').check()
  await confirm(page).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Candidatura mandata')
  await expect(
    page.getByText(
      'Candidatura mandata. La riceve la segreteria e, se è indicato, chi ha proposto l’impegno. Chi lo prende lo decide il Coordinamento.',
    ),
  ).toBeVisible()
  await expect
    .poll(() => actionsOf(member.memberNumber))
    .toEqual([{ action: 'apply', target: DEMO_BOARD.hiddenFee, outcome: 'done' }])
  await expectDefinitionOfDone(page)
})

test('la seconda volta: «Hai già mandato la candidatura il …»', async ({ page }, info) => {
  const member = memberOf(info)
  await enterFromLink(page, member.key)
  await page.goto(`/impegni/${DEMO_BOARD.hiddenFee}/candidati`)
  await page.getByLabel('Ho letto la scheda').check()
  await confirm(page).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Candidatura già mandata')
  await expect(
    page.getByText(
      `Hai già mandato la candidatura il ${todayText()}. Non serve rifarla: chi prende l’impegno lo decide il Coordinamento.`,
    ),
  ).toBeVisible()
})

test('su un impegno che non è aperto la porta rifiuta: «Non puoi farlo per questo impegno.»', async ({
  page,
}, info) => {
  const member = memberOf(info)
  await enterFromLink(page, member.key)
  // Sulla scheda il tasto non c'è; la richiesta arriva lo stesso, come da una pagina rimasta aperta.
  await page.goto(`/impegni/${DEMO_BOARD.taken}`)
  await expect(page.getByRole('link', { name: 'Mi candido' })).toHaveCount(0)
  const refused = await post(page, `/impegni/${DEMO_BOARD.taken}/candidati`, { letto: 'si' })
  expect(refused.status()).toBe(403)
  const text = await refused.text()
  expect(text).toContain('Non puoi farlo per questo impegno.')
  expect(text).toContain('Forse è appena stato preso: guarda gli altri impegni aperti.')
  expect(text).toContain('Guarda gli impegni')
  const before = await actionsOf(member.memberNumber)
  expect(before.at(-1)).toEqual({ action: 'apply', target: DEMO_BOARD.taken, outcome: 'refused' })
  // Un impegno che non è sulla bacheca lo rifiuta il sito, senza chiamare la porta.
  const missing = await post(page, '/impegni/IMP-9999/candidati', { letto: 'si' })
  expect(missing.status()).toBe(403)
  expect(await missing.text()).toContain('Non puoi farlo per questo impegno.')
  expect(await actionsOf(member.memberNumber)).toEqual(before)
})

test('«Voglio partecipare»: senza la spunta non parte niente; con la spunta il referente riceve la richiesta', async ({
  page,
}, info) => {
  const member = memberOf(info)
  await enterFromLink(page, member.key)
  await page.goto('/gruppi/GDL-orti')
  await expect(page.locator('.tasto-e-link > button + a[href="/privacy"]')).toHaveCount(1)
  await wantIn(page).click()
  await expect(page).toHaveURL(/\/gruppi\/GDL-orti$/)
  const unchecked = await post(page, '/gruppi/GDL-orti/partecipa', {})
  expect(unchecked.status()).toBe(400)
  expect(await unchecked.text()).toContain('Spunta «Il referente può ricevere la mia mail» per mandare la richiesta.')
  expect((await actionsOf(member.memberNumber)).filter((record) => record.action === 'join')).toEqual([])

  await page.getByLabel('Il referente può ricevere la mia mail').check()
  await wantIn(page).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Richiesta mandata')
  await expect(page.getByText('Fatto: il referente riceve il tuo nome e la tua mail, e ti scriverà.')).toBeVisible()
  await expect
    .poll(async () => (await actionsOf(member.memberNumber)).filter((record) => record.action === 'join'))
    .toEqual([{ action: 'join', target: 'GDL-orti', outcome: 'done' }])

  await page.getByRole('link', { name: 'Torna al gruppo' }).click()
  await page.getByLabel('Il referente può ricevere la mia mail').check()
  await wantIn(page).click()
  await expect(page.getByText(`Hai già chiesto di entrare il ${todayText()}.`)).toBeVisible()
})

test('il gruppo senza referente con la mail manda alla segreteria', async ({ page }, info) => {
  const member = memberOf(info)
  await enterFromLink(page, member.key)
  await page.goto(`/gruppi/${DEMO_BOARD.groupWithoutMail}`)
  await expect(wantIn(page)).toHaveCount(0)
  await expect(page.getByText('Per entrare in questo gruppo scrivi alla segreteria:')).toBeVisible()
  await expect(page.getByRole('link', { name: 'segreteria@retemicrofarm.it' })).toHaveAttribute(
    'href',
    'mailto:segreteria@retemicrofarm.it',
  )
  // Se la richiesta arriva lo stesso, la porta dice che non ha a chi mandarla.
  const answer = await post(page, `/gruppi/${DEMO_BOARD.groupWithoutMail}/partecipa`, { consenso: 'si' })
  expect(await answer.text()).toContain('Questo gruppo non ha un referente a cui mandarla.')
})

test.describe('con JavaScript spento', () => {
  test.use({ javaScriptEnabled: false })

  test('«Mi candido» e «Voglio partecipare» vanno come normali moduli HTML', async ({ page }, info) => {
    const member = memberOf(info)
    await enterWithoutScript(page, member.key)
    await page.goto(`/impegni/${DEMO_BOARD.visibleFee}`)
    await page.getByRole('link', { name: 'Mi candido' }).click()
    await page.getByLabel('Ho letto la scheda').check()
    await confirm(page).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Candidatura mandata')

    await page.goto('/gruppi/GDL-semi')
    await page.getByLabel('Il referente può ricevere la mia mail').check()
    await wantIn(page).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Richiesta mandata')
    await expect
      .poll(async () => (await actionsOf(member.memberNumber)).filter((record) => record.outcome === 'done'))
      .toEqual([
        { action: 'apply', target: DEMO_BOARD.hiddenFee, outcome: 'done' },
        { action: 'join', target: 'GDL-orti', outcome: 'done' },
        { action: 'apply', target: DEMO_BOARD.visibleFee, outcome: 'done' },
        { action: 'join', target: 'GDL-semi', outcome: 'done' },
      ])
  })
})
