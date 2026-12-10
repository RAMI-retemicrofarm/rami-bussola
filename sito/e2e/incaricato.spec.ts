import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { DEMO_BOARD } from '../../motore/scripts/demo-kv.ts'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { doorConfirmsOf, doorWorkOf, forgetWork } from './porta-finta.ts'
import { enterFromLink, enterWithoutScript, membersHost } from './soci-entrati.ts'

// L'incaricato (T10, seconda parte) nel browser, fino alla porta finta (porta-finta.ts), che risponde coi dati del
// seme: in Io «A che punto sono» e «Ho consegnato», e nella Riservata «Confermo la consegna» di chi verifica. Ogni
// telefono ha il suo socio: il 101 sull'iPhone, con IMP-0013 preso, e il 102 su Android, con IMP-0014 in corso e
// IMP-0015 consegnato. Le prove di «Mi candido» girano insieme con lo stesso 101: qui si leggono e si dimenticano
// solo «A che punto sono» e «Ho consegnato» (doorWorkOf, forgetWork). Le conferme di IMP-0015 le mandano i due
// telefoni con la stessa mail di chi verifica: la seconda che arriva è «già confermata».
test.describe.configure({ mode: 'serial' })

const ORIGIN = 'http://localhost:8788'
const as = (email: string) => ({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': email } })

/** Il socio di questo telefono, e l'impegno preso o in corso che ha. */
const memberOf = (info: TestInfo) => (info.project.name === 'android' ? DEMO_LINKS.renewing : DEMO_LINKS.member)
const workOf = (info: TestInfo) => (info.project.name === 'android' ? DEMO_BOARD.ongoing : DEMO_BOARD.mine)
/** L'impegno dell'altro telefono: di questo socio non è. */
const otherWorkOf = (info: TestInfo) => (info.project.name === 'android' ? DEMO_BOARD.mine : DEMO_BOARD.ongoing)

/** Un testo di sole lettere, diverso a ogni giro: le cifre potrebbero sembrare un telefono. */
const freshText = (info: TestInfo) =>
  `Piantine in serra, controllo ogni mattina (${info.project.name} ${Array.from({ length: 8 }, () =>
    String.fromCharCode(97 + Math.floor(Math.random() * 26)),
  ).join('')})`

/** Le richieste dell'incaricato alla porta finta, come azione, impegno ed esito. */
const workOfMember = async (memberNumber: string) =>
  (await doorWorkOf(memberNumber)).map(({ action, target, outcome }) => ({ action, target, outcome }))

/** Una POST del modulo, dalla stessa origine e coi cookie del telefono: come la manda il browser. */
const post = (page: Page, path: string, form: Record<string, string>) =>
  page.request.post(path, { form, headers: { Origin: ORIGIN }, maxRedirects: 0 })

const card = (page: Page, id: string) => page.locator(`#impegno-${id}`)

test.describe('l’incaricato, in Io', () => {
  test.use(membersHost)

  test.beforeEach(async ({ browserName }, info) => {
    expect(browserName).toBeTruthy()
    await forgetWork(memberOf(info).memberNumber)
  })

  test('trova i suoi impegni, coi due moduli, e la pagina passa la definizione di fatto', async ({ page }, info) => {
    await enterFromLink(page, memberOf(info).key)
    await page.locator('nav.barra').getByRole('link', { name: 'Io' }).click()
    await expect(page.getByRole('heading', { name: 'I tuoi impegni' })).toBeVisible()
    const mine = card(page, workOf(info))
    await expect(mine.getByRole('link').first()).toHaveAttribute('href', `/impegni/${workOf(info)}`)
    const box = mine.getByLabel('A che punto sono')
    await expect(box).toHaveAttribute('maxlength', '500')
    await expect(mine.getByText('Niente indirizzi mail né numeri di telefono.')).toBeVisible()
    await expect(mine.locator('.tasto-e-link > button + a[href="/privacy"]')).toHaveCount(1)
    await expect(mine.getByLabel('Ho finito e consegnato ciò che la scheda chiede')).not.toBeChecked()
    await expect(mine.getByRole('button', { name: 'Ho consegnato' })).toBeVisible()
    // La casella si tocca bene col dito e prende la colonna: il controllo dei 44 px della definizione di fatto guarda
    // solo link e tasti.
    const [boxSize, formSize] = await Promise.all([box.boundingBox(), mine.locator('form').first().boundingBox()])
    expect(boxSize?.height).toBeGreaterThanOrEqual(44)
    expect(Math.abs((boxSize?.width ?? 0) - (formSize?.width ?? 0))).toBeLessThanOrEqual(1)
    // L'impegno dell'altro socio non c'è.
    await expect(card(page, otherWorkOf(info))).toHaveCount(0)
    if (info.project.name === 'android') {
      const delivered = card(page, DEMO_BOARD.delivered)
      await expect(delivered).toContainText('ora lo controlla chi verifica.')
      await expect(delivered.locator('form')).toHaveCount(0)
    }
    await expectDefinitionOfDone(page)
  })

  test('«A che punto sono»: la riga parte, e la seconda volta, con lo stesso testo, è già aggiunta', async ({
    page,
  }, info) => {
    const member = memberOf(info)
    const text = freshText(info)
    await enterFromLink(page, member.key)
    for (const heading of ['Riga aggiunta', 'Riga già aggiunta']) {
      await page.goto('/io')
      await card(page, workOf(info)).getByLabel('A che punto sono').fill(text)
      await card(page, workOf(info)).getByRole('button', { name: 'Aggiungi' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading)
      if (heading === 'Riga aggiunta')
        await expect(page.getByText('La riga entra nella scheda entro 10 minuti.')).toBeVisible()
    }
    await expect(page.getByRole('link', { name: 'Torna a Io' })).toHaveAttribute('href', '/io')
    await expectDefinitionOfDone(page)
    expect(await workOfMember(member.memberNumber)).toEqual([
      { action: 'progress', target: workOf(info), outcome: 'done' },
      { action: 'progress', target: workOf(info), outcome: 'already' },
    ])
  })

  test('con una mail nel testo la pagina lo dice, tiene ciò che era scritto, e non parte niente', async ({
    page,
  }, info) => {
    const member = memberOf(info)
    await enterFromLink(page, member.key)
    await page.goto('/io')
    const text = 'Per le piantine scrivetemi a orto@example.org'
    await card(page, workOf(info)).getByLabel('A che punto sono').fill(text)
    await card(page, workOf(info)).getByRole('button', { name: 'Aggiungi' }).click()
    await expect(page.getByRole('alert')).toHaveText('Togli gli indirizzi mail: la riga si vede a tutti i soci.')
    await expect(page.getByLabel('A che punto sono')).toHaveValue(text)
    // Qui niente definizione di fatto: il fuoco parte dalla casella, apposta, e il giro dei Tab partirebbe da metà.
    await expect(page.getByLabel('A che punto sono')).toBeFocused()
    expect(await workOfMember(member.memberNumber)).toEqual([])
  })

  test('«Ho consegnato»: senza la spunta il browser ferma il tocco; con la spunta parte', async ({ page }, info) => {
    const member = memberOf(info)
    await enterFromLink(page, member.key)
    await page.goto('/io')
    const mine = card(page, workOf(info))
    await mine.getByRole('button', { name: 'Ho consegnato' }).click()
    await expect(page).toHaveURL(/\/io$/)
    await mine.getByLabel('Ho finito e consegnato ciò che la scheda chiede').check()
    await mine.getByRole('button', { name: 'Ho consegnato' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Consegna segnata')
    await expect(
      page.getByText('Consegna segnata: chi verifica riceve una mail, la segreteria in copia.'),
    ).toBeVisible()
    await expectDefinitionOfDone(page)
    // Se la richiesta arriva di nuovo, la porta dice che è già segnata.
    const again = await post(page, `/io/impegni/${workOf(info)}/consegnato`, { consegnato: 'si' })
    expect(await again.text()).toContain('Consegna già segnata')
    expect(await workOfMember(member.memberNumber)).toEqual([
      { action: 'deliver', target: workOf(info), outcome: 'done' },
      { action: 'deliver', target: workOf(info), outcome: 'already' },
    ])
  })

  test('chi non è l’incaricato non ha i moduli; se la richiesta arriva lo stesso, la porta rifiuta', async ({
    page,
  }, info) => {
    const member = memberOf(info)
    const other = otherWorkOf(info)
    await enterFromLink(page, member.key)
    await page.goto(`/impegni/${other}`)
    await expect(page.locator('main form')).toHaveCount(0)
    await expect(page.getByRole('link', { name: /a che punto sei/ })).toHaveCount(0)
    for (const [end, form] of [
      ['a-che-punto', { testo: 'Non è mio, ma ci provo' }],
      ['consegnato', { consegnato: 'si' }],
    ] as const) {
      const refused = await post(page, `/io/impegni/${other}/${end}`, form)
      expect(refused.status()).toBe(403)
      expect(await refused.text()).toContain('Non puoi farlo per questo impegno.')
    }
    expect(await workOfMember(member.memberNumber)).toEqual([
      { action: 'progress', target: other, outcome: 'refused' },
      { action: 'deliver', target: other, outcome: 'refused' },
    ])
  })
})

test.describe('chi verifica, nella Riservata', () => {
  test('vede «Confermo la consegna» sull’impegno consegnato, e lo manda', async ({ browser }) => {
    const context = await browser.newContext(as(DEMO_EMAILS.board))
    const page = await context.newPage()
    await page.goto(`/riservata/impegni/${DEMO_BOARD.delivered}`)
    await expect(page.getByRole('heading', { name: 'A che punto sono' })).toBeVisible()
    await expect(page.getByText('L’impegno si chiude come completato, e l’incaricato riceve una mail.')).toBeVisible()
    await expectDefinitionOfDone(page)
    await page.getByRole('button', { name: 'Confermo la consegna' }).click()
    // I due telefoni confermano lo stesso impegno con la stessa mail: chi arriva secondo lo trova già confermato.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Consegna (già )?confermata$/)
    await expect(page.getByRole('link', { name: 'Torna alla scheda' })).toHaveAttribute(
      'href',
      `/riservata/impegni/${DEMO_BOARD.delivered}`,
    )
    await expectDefinitionOfDone(page)
    // Le conferme di chi verifica non si dimenticano mai: la prima è «fatto», le altre «già».
    const outcomes = (await doorConfirmsOf(DEMO_EMAILS.board)).map((record) => record.outcome)
    expect(outcomes[0]).toBe('done')
    expect(outcomes.slice(1).every((outcome) => outcome === 'already')).toBe(true)
    await context.close()
  })

  test('chi verifica non ha il tasto su un impegno che non è consegnato', async ({ browser }) => {
    const context = await browser.newContext(as(DEMO_EMAILS.board))
    const page = await context.newPage()
    await page.goto(`/riservata/impegni/${DEMO_BOARD.mine}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Semenzaio di quartiere')
    await expect(page.getByRole('button', { name: 'Confermo la consegna' })).toHaveCount(0)
    await context.close()
  })

  test('un’altra persona della Riservata non ha il tasto, e la porta rifiuta la sua conferma', async ({ browser }) => {
    const context = await browser.newContext(as(DEMO_EMAILS.rep))
    const page = await context.newPage()
    await page.goto(`/riservata/impegni/${DEMO_BOARD.delivered}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Calendario delle semine')
    await expect(page.getByRole('button', { name: 'Confermo la consegna' })).toHaveCount(0)
    const refused = await post(page, `/riservata/impegni/${DEMO_BOARD.delivered}/conferma`, {})
    expect(refused.status()).toBe(403)
    expect(await refused.text()).toContain('Non puoi farlo per questo impegno.')
    // Anche l'altro telefono la manda: tutte rifiutate.
    const outcomes = (await doorConfirmsOf(DEMO_EMAILS.rep)).map((record) => record.outcome)
    expect(outcomes.length).toBeGreaterThan(0)
    expect(new Set(outcomes)).toEqual(new Set(['refused']))
    await context.close()
  })
})

test.describe('con JavaScript spento', () => {
  test.use({ javaScriptEnabled: false })

  test('«A che punto sono» e «Ho consegnato» vanno come normali moduli HTML', async ({ browser }, info) => {
    const member = memberOf(info)
    await forgetWork(member.memberNumber)
    const context = await browser.newContext({ ...membersHost, javaScriptEnabled: false })
    const page = await context.newPage()
    await enterWithoutScript(page, member.key)
    await page.goto('/io')
    await card(page, workOf(info)).getByLabel('A che punto sono').fill(freshText(info))
    await card(page, workOf(info)).getByRole('button', { name: 'Aggiungi' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Riga aggiunta')
    await page.goto('/io')
    await card(page, workOf(info)).getByLabel('Ho finito e consegnato ciò che la scheda chiede').check()
    await card(page, workOf(info)).getByRole('button', { name: 'Ho consegnato' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Consegna segnata')
    expect(await workOfMember(member.memberNumber)).toEqual([
      { action: 'progress', target: workOf(info), outcome: 'done' },
      { action: 'deliver', target: workOf(info), outcome: 'done' },
    ])
    await context.close()
  })

  test('«Confermo la consegna» va come un normale modulo HTML', async ({ browser }) => {
    const context = await browser.newContext({ ...as(DEMO_EMAILS.board), javaScriptEnabled: false })
    const page = await context.newPage()
    await page.goto(`/riservata/impegni/${DEMO_BOARD.delivered}`)
    await page.getByRole('button', { name: 'Confermo la consegna' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Consegna (già )?confermata$/)
    await context.close()
  })
})
