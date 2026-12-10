import { expect, test, type Page } from '@playwright/test'
import { DEMO_BOARD } from '../../motore/scripts/demo-kv.ts'
import { DEMO_EMAILS, DEMO_REFERENTS } from '../../motore/src/demo.ts'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { enterFromLink, enterWithoutScript, membersHost } from './soci-entrati.ts'

// La bacheca degli impegni (T10) nel browser, coi dati del seme (DEMO_BOARD in motore/scripts/demo-kv.ts): la voce
// della barra, i filtri, la scheda senza nomi né numeri, il compenso che si vede e quello che no, «Cerchiamo persone»
// in Home e la ricerca. Qui niente arriva alla porta: «Mi candido» e «Voglio partecipare» stanno in impegni-azioni.
const as = (email: string) => ({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': email } })

const SHEET_TITLES = [
  'Cosa si fa',
  'Per quale cantiere o GdL',
  'Quanto tempo e fino a quando',
  'Cosa consegni e chi controlla',
  'Come vieni pagato o rimborsato',
  'Chi l’ha approvato',
  'Se serve smettere',
]

/** Il link «Apri la scheda» di un impegno, col titolo nel nome che lo distingue dagli altri. */
const openSheet = (page: Page, title: string) =>
  page.getByRole('link', { name: `Apri la scheda: ${title}`, exact: true })

/** Il valore accanto a un'etichetta di una scheda. */
const field = (page: Page, label: string) => page.locator(`main dt:text-is("${label}") + dd`)

/** I titoli delle schede nell'elenco. */
const cardTitles = (page: Page) => page.locator('main article.card h2')

test.describe('il socio', () => {
  test.use(membersHost)

  test('dalla barra arriva agli impegni: di partenza gli aperti, col numero accanto a ogni filtro', async ({
    page,
  }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.locator('nav.barra').getByRole('link', { name: 'Impegni' }).click()
    await expect(page).toHaveURL(/\/impegni$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Impegni')
    await expect(page.locator('nav.barra a[aria-current="page"]')).toHaveText('Impegni')
    await expect(page.getByText('Lavori da prendere per l’associazione, ognuno con la sua scheda.')).toBeVisible()
    const filters = page.getByRole('navigation', { name: 'Filtra gli impegni' }).getByRole('link')
    await expect(filters).toHaveText([`Aperti (${DEMO_BOARD.open.length})`, 'Presi (5)', 'Miei (1)'])
    await expect(cardTitles(page)).toHaveText(['Mappa dei semenzai', 'Archivio delle sementi', 'Grafica del Raduno'])
  })

  test('«Presi» dice «Preso» col ruolo o col GdL, mai un nome né un numero; «Miei» sono i miei', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/impegni')
    await page.getByRole('link', { name: 'Presi' }).click()
    await expect(page).toHaveURL(/\/impegni\?filtro=presi$/)
    await expect(cardTitles(page)).toHaveText([
      'Banco dei semi agli scambi',
      'Verbali del Coordinamento',
      'Semenzaio di quartiere',
      'Mappa dei corsi nelle regioni',
      'Calendario delle semine',
    ])
    const main = page.locator('main')
    await expect(main).toContainText('Preso · una persona di Semi e Biodiversità')
    await expect(main).toContainText('Preso · una persona della segreteria')
    await expect(main).not.toContainText(/\b(101|34|56)\b/)
    await page.getByRole('link', { name: 'Miei' }).click()
    await expect(page).toHaveURL(/\/impegni\?filtro=miei$/)
    await expect(cardTitles(page)).toHaveText(['Semenzaio di quartiere'])
  })

  test('in fondo «Hai un’idea?», col canale concreto e il Primo giorno', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/impegni')
    await expect(page.getByRole('heading', { name: 'Hai un’idea?' })).toBeVisible()
    await expect(
      page.getByText('Parlane col rappresentante del tuo GdL. Se non sei in un GdL, scrivi alla segreteria:'),
    ).toBeVisible()
    // L'indirizzo resta scritto e si tocca.
    await expect(page.getByRole('link', { name: 'segreteria@retemicrofarm.it' })).toHaveAttribute(
      'href',
      'mailto:segreteria@retemicrofarm.it',
    )
    await page.getByRole('link', { name: 'Il primo giorno: come si entra in un gruppo' }).click()
    await expect(page).toHaveURL(/\/primo-giorno$/)
  })

  test('la scheda in sette blocchi: chi controlla e chi propone col ruolo, il compenso senza la cifra', async ({
    page,
  }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/impegni')
    await openSheet(page, 'Archivio delle sementi').click()
    await expect(page).toHaveURL(new RegExp(`/impegni/${DEMO_BOARD.hiddenFee}$`))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Archivio delle sementi')
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(SHEET_TITLES)
    await expect(field(page, 'Chi controlla')).toHaveText('Direttivo')
    await expect(field(page, 'Proposto da')).toHaveText(/^Rappresentante, il \d{1,2} \p{L}+( \d{4})?$/u)
    await expect(field(page, 'Come')).toHaveText('C’è un compenso: la cifra non è pubblicata sulla Bussola.')
    await expect(field(page, 'Compenso')).toHaveCount(0)
    const main = page.locator('main')
    await expect(main).not.toContainText('€')
    // Niente numeri soci, niente mail, niente nomi: né di chi propone e verifica, né dei referenti.
    await expect(main).not.toContainText(/socio|n\. \d|@|Fittizi|Ugo/)
    for (const name of [...DEMO_REFERENTS.withConsent, ...DEMO_REFERENTS.withoutConsent])
      await expect(main).not.toContainText(name)
  })

  test('ogni card dice come si è pagati; il compenso che si vede ai soci ha la cifra, nell’elenco e nella scheda', async ({
    page,
  }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/impegni')
    const pay = (title: string) =>
      page.locator('article.card', { hasText: title }).locator('dt:text-is("Pagamento") + dd')
    await expect(pay('Grafica del Raduno')).toHaveText('Compenso: 250 €')
    await expect(pay('Archivio delle sementi')).toHaveText('C’è un compenso: la cifra non è pubblicata sulla Bussola.')
    await page.goto(`/impegni/${DEMO_BOARD.visibleFee}`)
    await expect(field(page, 'Compenso')).toHaveText('250 €')
  })

  test('«Mi candido» c’è sugli aperti, col link all’informativa accanto; non sui presi', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto(`/impegni/${DEMO_BOARD.hiddenFee}`)
    await expect(page.locator('.tasto-e-link > a.btn + a[href="/privacy"]')).toHaveCount(1)
    await expect(page.locator('.tasto-e-link').getByRole('link', { name: 'Mi candido' })).toBeVisible()
    await expect(page.locator('.tasto-e-link').getByRole('link', { name: 'Come usiamo i tuoi dati' })).toBeVisible()
    await page.goto(`/impegni/${DEMO_BOARD.taken}`)
    await expect(page.locator('main')).toContainText('Preso · una persona di Semi e Biodiversità')
    await expect(page.getByRole('link', { name: 'Mi candido' })).toHaveCount(0)
  })

  test('un impegno che non c’è, o un indirizzo che non è di un impegno, dà «Impegno non trovato»', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    for (const path of ['/impegni/IMP-9999', '/impegni/nonimpegno']) {
      const response = await page.goto(path)
      expect(response?.status()).toBe(404)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Impegno non trovato')
    }
  })

  test('«Cerchiamo persone» in Home dice quanti sono gli aperti, porta a ogni scheda e alla bacheca', async ({
    page,
  }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    const heading = page.getByRole('heading', { name: `Cerchiamo persone: ${DEMO_BOARD.open.length} impegni` })
    await expect(heading).toBeVisible()
    await page.getByRole('heading', { level: 3 }).getByRole('link', { name: 'Archivio delle sementi' }).click()
    await expect(page).toHaveURL(new RegExp(`/impegni/${DEMO_BOARD.hiddenFee}$`))
    await page.goto('/')
    await expect(page.locator('a.btn.sec', { hasText: 'Vedi gli impegni' })).toHaveCount(1)
    await page.getByRole('link', { name: 'Vedi gli impegni' }).click()
    await expect(page).toHaveURL(/\/impegni$/)
  })

  test('la ricerca trova un impegno con una parola del titolo, e porta alla scheda', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.getByLabel('Cerca fra gruppi, cantieri, impegni e link').fill('sementi')
    await page.getByRole('button', { name: 'Cerca' }).click()
    await expect(page.getByRole('heading', { name: 'Impegni', level: 2 })).toBeVisible()
    await page.getByRole('main').getByRole('link', { name: 'Archivio delle sementi' }).click()
    await expect(page).toHaveURL(new RegExp(`/impegni/${DEMO_BOARD.hiddenFee}$`))
  })

  for (const [name, path] of [
    ['la bacheca', '/impegni'],
    ['i presi', '/impegni?filtro=presi'],
    ['la scheda', `/impegni/${DEMO_BOARD.hiddenFee}`],
    ['la rilettura di «Mi candido»', `/impegni/${DEMO_BOARD.hiddenFee}/candidati`],
    ['la pagina del gruppo con «Voglio partecipare»', '/gruppi/GDL-orti'],
    ['la Home con «Cerchiamo persone»', '/'],
  ] as const)
    test(`${name} passa la definizione di fatto`, async ({ page }) => {
      await enterFromLink(page, DEMO_LINKS.member.key)
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expectDefinitionOfDone(page)
    })
})

test.describe('con JavaScript spento', () => {
  test.use({ ...membersHost, javaScriptEnabled: false })

  test('i filtri e la scheda sono link come gli altri', async ({ page }) => {
    await enterWithoutScript(page, DEMO_LINKS.member.key)
    await page.goto('/impegni')
    await page.getByRole('link', { name: 'Presi' }).click()
    await expect(page).toHaveURL(/\/impegni\?filtro=presi$/)
    await expect(cardTitles(page)).toHaveCount(5)
    await openSheet(page, 'Semenzaio di quartiere').click()
    // Da T10, seconda parte, il seme dà a questo impegno una nota: la scheda ha anche il blocco «A che punto sono».
    await expect(page.getByRole('heading', { level: 2 })).toHaveText([...SHEET_TITLES, 'A che punto sono'])
  })
})

test.describe('chi entra con Access', () => {
  test('con un numero socio ha «Mi candido»', async ({ browser }) => {
    const context = await browser.newContext(as(DEMO_EMAILS.board))
    const page = await context.newPage()
    await page.goto(`/impegni/${DEMO_BOARD.hiddenFee}`)
    await expect(page.getByRole('link', { name: 'Mi candido' })).toBeVisible()
    await context.close()
  })

  test('senza numero socio niente tasto, e una riga dice da dove ci si candida; «Miei» non c’è', async ({
    browser,
  }) => {
    const context = await browser.newContext(as(DEMO_EMAILS.office))
    const page = await context.newPage()
    await page.goto(`/impegni/${DEMO_BOARD.hiddenFee}`)
    await expect(page.getByRole('link', { name: 'Mi candido' })).toHaveCount(0)
    await expect(page.getByText('Ci si candida dal proprio link personale di socio')).toBeVisible()
    await page.goto('/impegni')
    await expect(page.getByRole('link', { name: 'Miei' })).toHaveCount(0)
    await context.close()
  })

  test('a 320 px le sei voci della barra stanno tutte, senza tagliarsi né accavallarsi', async ({ browser }) => {
    const context = await browser.newContext({ ...as(DEMO_EMAILS.board), viewport: { width: 320, height: 640 } })
    const page = await context.newPage()
    // La voce segnata è in grassetto, la più larga: si prova con «Riservata» segnata e con «Impegni» segnata.
    for (const path of ['/riservata', '/impegni']) {
      await page.goto(path)
      await expect(page.locator('nav.barra a')).toHaveText(['Home', 'Cantieri', 'Gruppi', 'Impegni', 'Io', 'Riservata'])
      const boxes = await page.locator('nav.barra a').evaluateAll((links) =>
        links.map((link) => {
          const box = link.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(link)
          const text = range.getBoundingClientRect()
          return {
            name: link.textContent?.trim(),
            left: box.left,
            right: box.right,
            textLeft: text.left,
            textRight: text.right,
          }
        }),
      )
      for (const [i, box] of boxes.entries()) {
        expect(box.left, `${box.name} dentro lo schermo`).toBeGreaterThanOrEqual(0)
        expect(box.right, `${box.name} dentro lo schermo`).toBeLessThanOrEqual(320)
        expect(box.textLeft, `il testo di ${box.name} dentro la sua voce`).toBeGreaterThanOrEqual(box.left)
        expect(box.textRight, `il testo di ${box.name} dentro la sua voce`).toBeLessThanOrEqual(box.right)
        const next = boxes[i + 1]
        if (next) expect(box.right, `${box.name} non copre ${next.name}`).toBeLessThanOrEqual(next.left + 0.5)
      }
    }
    await context.close()
  })
})
