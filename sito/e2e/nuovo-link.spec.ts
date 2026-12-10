import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { doorRecords, SLOW_DOOR_MS } from './porta-finta.ts'
import { membersHost, personalLink } from './soci-entrati.ts'

// «Mandami un nuovo link» nel browser (T9): il modulo, la risposta uguale per ogni mail, la richiesta firmata che
// arriva alla porta finta (porta-finta.ts) dopo la risposta, e i tempi, che non devono dire se la porta ha cercato.
const DONE =
  'Fatto. Se questa mail è nell’elenco dei soci, tra pochi minuti ti arriva un link. Guarda anche nella posta indesiderata.'
const NOT_ARRIVING =
  'Non arriva? Forse hai usato un’altra mail per iscriverti: scrivi alla segreteria o chiedi il link su WhatsApp.'
const INTRO = 'Scrivi la mail che hai dato a RAMI. Se è nell’elenco dei soci, ti mandiamo un link nuovo.'
const NO_AT = 'Controlla la mail: sembra mancare la @.'
const WAIT = 'Hai già chiesto un link da poco. Aspetta 10 minuti e riprova.'
const OFFLINE = 'Non c’è connessione. Controlla il Wi-Fi o i dati del telefono, poi tocca «Riprova».'
const SLOW = 'Ci mette più del solito. Aspetta ancora un momento.'
const ORIGIN = 'http://localhost:8788'

test.use(membersHost)

/**
 * Una mail inventata che nessun'altra prova usa: le prove girano in parallelo sui due telefoni, e la porta finta le
 * ricorda tutte. Comincia con `prefix`: con `nota` la porta finta aspetta prima di rispondere.
 */
const uniqueEmail = (prefix: string, info: TestInfo) =>
  `${prefix}-${info.project.name}-${info.workerIndex}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.org`

/** Gli esiti della firma alla porta finta, per quella mail: `['ok']` è una richiesta, firmata bene. */
const checksFor = async (email: string) =>
  (await doorRecords()).filter((record) => record.email === email).map((record) => record.check)

const button = (page: Page) => page.getByRole('button', { name: 'Mandami un nuovo link' })

async function askFor(page: Page, email: string) {
  await page.getByLabel('La tua mail').fill(email)
  await button(page).click()
}

test.describe('dal link che non vale', () => {
  test('scrivo la mail, tocco, leggo «Fatto.»; alla porta arriva la richiesta firmata, con la mia mail', async ({
    page,
  }, info) => {
    const email = uniqueEmail('socia', info)
    await page.goto(personalLink(DEMO_LINKS.retired.key))
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questo link non funziona più')
    // Scritta come capita da un telefono: maiuscole e spazi. Alla porta arriva normalizzata.
    await askFor(page, ` ${email.toUpperCase()} `)
    await expect(page).toHaveURL(/\/nuovo-link$/)
    // «Mandami un nuovo link» era l'ordine, già eseguito: la pagina dice cosa è successo.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Richiesta mandata')
    await expect(page).toHaveTitle('Richiesta mandata · Bussola')
    await expect(page.getByText(DONE)).toBeVisible()
    await expect(page.getByText(NOT_ARRIVING)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Riprova con un’altra mail' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Scrivi alla segreteria' })).toBeVisible()
    await expect(page.locator('main')).not.toContainText(email)
    await expect(page.locator('nav.barra')).toHaveCount(0)
    await expect.poll(() => checksFor(email)).toEqual(['ok'])
  })

  test('senza @ l’errore compare, il fuoco torna sul campo, e non parte niente', async ({ page }) => {
    let posts = 0
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/nuovo-link')) posts += 1
    })
    await page.goto('/nuovo-link')
    await askFor(page, 'socia.example.org')
    const field = page.getByLabel('La tua mail')
    await expect(page.getByText(NO_AT)).toBeVisible()
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAccessibleDescription(NO_AT)
    expect(posts).toBe(0)
  })

  test('l’errore della mail ha il triangolo, sulla prima riga, e a 320 px non esce dallo schermo', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/nuovo-link')
    await askFor(page, 'anna')
    const error = page.locator('#nuovo-link-errore')
    await expect(error).toBeVisible()
    // Parola, forma e colore: la forma è il `::before` del CSS, il triangolo degli stati «serve un'azione».
    const shape = await error.evaluate((el) => {
      const before = getComputedStyle(el, '::before')
      return {
        content: before.content,
        base: before.borderBottomWidth,
        side: before.borderLeftWidth,
        color: before.borderBottomColor,
        text: getComputedStyle(el).color,
      }
    })
    expect(shape).toMatchObject({ content: '""', base: '12px', side: '7px' })
    expect(shape.color).toBe(shape.text)
    // Il triangolo non è parte del testo: lo schermo parlato legge solo la frase.
    await expect(error).toHaveText(NO_AT)
    // A 320 px, e con lo zoom al 200%, la riga va a capo ma resta nello schermo.
    for (const zoom of ['1', '2']) {
      const fit = await error.evaluate((el, factor) => {
        document.documentElement.style.setProperty('zoom', factor)
        const box = el.getBoundingClientRect()
        const root = document.documentElement
        const result = { right: box.right, width: window.innerWidth, scroll: root.scrollWidth - root.clientWidth }
        document.documentElement.style.removeProperty('zoom')
        return result
      }, zoom)
      expect(fit.right, `bordo destro con lo zoom ${zoom}`).toBeLessThanOrEqual(fit.width)
      expect(fit.scroll, `scorrimento orizzontale con lo zoom ${zoom}`).toBeLessThanOrEqual(0)
    }
    await expectDefinitionOfDone(page)
  })

  test('scrivendo la @ l’errore sparisce, e con lui aria-invalid e aria-describedby', async ({ page }) => {
    await page.goto('/nuovo-link')
    const field = page.getByLabel('La tua mail')
    await field.fill('anna')
    await button(page).click()
    await expect(page.getByText(NO_AT)).toBeVisible()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAttribute('aria-describedby', 'nuovo-link-errore')
    // Un carattere senza la @ non cambia niente; la @ toglie l'errore, ormai non vero.
    await field.pressSequentially('2')
    await expect(page.getByText(NO_AT)).toBeVisible()
    await field.pressSequentially('@example.org')
    await expect(page.getByText(NO_AT)).toBeHidden()
    await expect(field).not.toHaveAttribute('aria-invalid')
    await expect(field).not.toHaveAttribute('aria-describedby')
    // Cancellando la @ l'errore non torna da solo: ricompare al tocco, come la prima volta.
    await field.fill('anna')
    await expect(page.getByText(NO_AT)).toBeHidden()
    await button(page).click()
    await expect(page.getByText(NO_AT)).toBeVisible()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
  })

  test('l’errore messo dal server sparisce allo stesso modo, e «Hai già chiesto» invece resta', async ({
    page,
  }, info) => {
    // La pagina che torna dal server senza la @ (come con JavaScript spento): l'errore c'è già, scritto dal server.
    const response = await page.request.post('/nuovo-link', { form: { email: 'anna' }, headers: { Origin: ORIGIN } })
    expect(response.status()).toBe(400)
    const body = await response.text()
    await page.route('**/nuovo-link', (route) => route.fulfill({ status: 200, contentType: 'text/html', body }), {
      times: 1,
    })
    await page.goto('/nuovo-link')
    const field = page.getByLabel('La tua mail')
    await expect(page.getByText(NO_AT)).toBeVisible()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await field.pressSequentially('@example.org')
    await expect(page.getByText(NO_AT)).toBeHidden()
    await expect(field).not.toHaveAttribute('aria-invalid')
    // L'attesa non è un errore della mail: scrivere non la toglie.
    for (const n of [1, 2, 3]) {
      await page.goto('/nuovo-link')
      await askFor(page, uniqueEmail(`resta${n}`, info))
      await expect(page.getByText(DONE)).toBeVisible()
    }
    await page.goto('/nuovo-link')
    await askFor(page, uniqueEmail('resta4', info))
    await expect(page.getByText(WAIT)).toBeVisible()
    await page.getByLabel('La tua mail').pressSequentially('x@y')
    await expect(page.getByText(WAIT)).toBeVisible()
  })

  test('la quarta richiesta in 10 minuti dallo stesso telefono dice di aspettare, e non arriva alla porta', async ({
    page,
  }, info) => {
    for (const n of [1, 2, 3]) {
      await page.goto('/nuovo-link')
      await askFor(page, uniqueEmail(`tre${n}`, info))
      await expect(page.getByText(DONE)).toBeVisible()
    }
    const fourth = uniqueEmail('quattro', info)
    await page.goto('/nuovo-link')
    await askFor(page, fourth)
    await expect(page.getByText(WAIT)).toBeVisible()
    await expect(page.getByLabel('La tua mail')).toHaveValue(fourth)
    await page.waitForTimeout(500)
    expect(await checksFor(fourth)).toEqual([])
  })

  test('il link all’informativa sta accanto al tasto, e porta a /privacy', async ({ page }) => {
    await page.goto('/nuovo-link')
    const privacy = page.locator('.tasto-e-link').getByRole('link', { name: 'Come usiamo i tuoi dati' })
    await expect(privacy).toBeVisible()
    await expect(page.locator('.tasto-e-link > button + a[href="/privacy"]')).toHaveCount(1)
    await privacy.click()
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Come usiamo i dati')
  })

  test('da «Richiesta mandata», «Riprova con un’altra mail» torna al modulo vuoto, che dice quale mail scrivere', async ({
    page,
  }, info) => {
    await page.goto('/nuovo-link')
    await expect(page.getByText(INTRO)).toBeVisible()
    await askFor(page, uniqueEmail('altra', info))
    await expect(page.getByText(DONE)).toBeVisible()
    await page.getByRole('link', { name: 'Riprova con un’altra mail' }).click()
    await expect(page).toHaveURL(/\/nuovo-link$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mandami un nuovo link')
    await expect(page.getByText(INTRO)).toBeVisible()
    await expect(page.getByLabel('La tua mail')).toHaveValue('')
  })

  test('la pagina col modulo passa la definizione di fatto', async ({ page }) => {
    await page.goto('/nuovo-link')
    await expect(button(page)).toBeVisible()
    await expectDefinitionOfDone(page)
  })

  test('la pagina di «Fatto» passa la definizione di fatto', async ({ page }, info) => {
    await page.goto('/nuovo-link')
    await askFor(page, uniqueEmail('fatto', info))
    await expect(page.getByText(DONE)).toBeVisible()
    await expectDefinitionOfDone(page)
  })
})

test.describe('l’attesa dopo «Mandami un nuovo link»', () => {
  /** La richiesta qui non parte: si conta quante ne sarebbero partite, dopo ciò che fa lo script. */
  async function holdSubmit(page: Page) {
    await page.evaluate(() => {
      const sent = { count: 0 }
      Object.assign(window, { sent })
      document.getElementById('nuovo-link')?.addEventListener('submit', (event) => {
        if (!event.defaultPrevented) sent.count += 1
        event.preventDefault()
      })
    })
    return () => page.evaluate(() => (window as unknown as { sent: { count: number } }).sent.count)
  }

  test('il secondo tocco non rimanda; dopo 1 secondo «Un attimo…», dopo 8 la riga, dopo 20 «Riprova»', async ({
    page,
  }) => {
    await page.clock.install()
    await page.goto('/nuovo-link')
    const sent = await holdSubmit(page)
    await page.getByLabel('La tua mail').fill('socia@example.org')
    await button(page).dblclick()
    const tap = page.locator('#nuovo-link button')
    await page.clock.fastForward(1100)
    await expect(tap).toHaveText('Un attimo…')
    await expect(tap).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText(SLOW)).toBeHidden()
    await page.clock.fastForward(8000)
    await expect(page.getByText(SLOW)).toBeVisible()
    expect(await sent()).toBe(1)
    await page.clock.fastForward(12_000)
    await expect(tap).toHaveText('Riprova')
    await expect(tap).not.toHaveAttribute('aria-disabled')
    await expect(page.getByText(OFFLINE)).toBeVisible()
  })

  test('senza rete il tocco non parte: il tasto dice «Riprova», e torna com’era quando la rete torna', async ({
    page,
    context,
  }) => {
    await page.goto('/nuovo-link')
    const sent = await holdSubmit(page)
    const tap = page.locator('#nuovo-link button')
    await page.getByLabel('La tua mail').fill('socia@example.org')
    await context.setOffline(true)
    await tap.click()
    await expect(tap).toHaveText('Riprova')
    await expect(page.getByText(OFFLINE)).toBeVisible()
    expect(await sent()).toBe(0)
    await context.setOffline(false)
    await expect(tap).toHaveText('Mandami un nuovo link')
    await expect(page.getByText(OFFLINE)).toBeHidden()
  })
})

test.describe('i tempi', () => {
  test('20 richieste, metà con la porta che aspetta: stesso codice, stesso testo, e la risposta non la aspetta', async ({
    playwright,
  }, info) => {
    // Ogni richiesta da un contesto nuovo, senza il cookie del conto: il limite non scatta.
    const post = async (email: string) => {
      const api = await playwright.request.newContext({
        baseURL: ORIGIN,
        extraHTTPHeaders: membersHost.extraHTTPHeaders,
      })
      const start = performance.now()
      const res = await api.post('/nuovo-link', { form: { email }, headers: { Origin: ORIGIN }, maxRedirects: 0 })
      const ms = performance.now() - start
      const answer = { status: res.status(), body: await res.text(), ms }
      await api.dispose()
      return answer
    }
    // Una prima richiesta, non contata: la vetrina locale può essere appena partita.
    await post(uniqueEmail('prima', info))

    const slow: number[] = []
    const fast: number[] = []
    const bodies = new Set<string>()
    const emails: string[] = []
    for (let i = 0; i < 20; i++) {
      const email = uniqueEmail(i % 2 === 0 ? 'nota' : 'altra', info)
      emails.push(email)
      const { status, body, ms } = await post(email)
      expect(status).toBe(200)
      bodies.add(body)
      ;(i % 2 === 0 ? slow : fast).push(ms)
    }
    expect(bodies.size).toBe(1)
    expect([...bodies][0]).toContain('Fatto. Se questa mail è nell’elenco dei soci')
    const median = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b)
      return (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2
    }
    expect(Math.abs(median(slow) - median(fast)), 'differenza fra le mediane, in ms').toBeLessThan(200)
    for (const ms of [...slow, ...fast]) expect(ms, 'una risposta, in ms').toBeLessThan(1000)
    // La porta finta le ha ricevute tutte, firmate bene: anche quelle a cui ha risposto dopo 1,5 secondi.
    expect(SLOW_DOOR_MS).toBe(1500)
    await expect
      .poll(async () => (await Promise.all(emails.map(checksFor))).flat(), { timeout: 10_000 })
      .toEqual(emails.map(() => 'ok'))
  })
})

test.describe('con JavaScript spento', () => {
  test.use({ javaScriptEnabled: false })

  test('da /entra il modulo va come un normale modulo HTML, e la richiesta arriva alla porta', async ({
    page,
  }, info) => {
    const email = uniqueEmail('senza-js', info)
    await page.goto('/entra')
    await expect(
      page.getByText('Questo browser non riesce ad aprire il link. Aprilo con Chrome o Safari.'),
    ).toBeVisible()
    // Il modulo c'è davvero, e la riga sotto «Questo browser…» lo indica.
    await expect(page.getByText('Se non ci riesci, chiedi qui sotto un link nuovo.')).toBeVisible()
    await askFor(page, email)
    await expect(page).toHaveURL(/\/nuovo-link$/)
    await expect(page.getByText(DONE)).toBeVisible()
    await expect.poll(() => checksFor(email)).toEqual(['ok'])
  })

  test('senza @ risponde la pagina con l’errore, e la mail scritta resta nel campo', async ({ page }) => {
    await page.goto('/entra')
    await askFor(page, 'socia.example.org')
    await expect(page).toHaveURL(/\/nuovo-link$/)
    await expect(page.getByText(NO_AT)).toBeVisible()
    await expect(page.getByLabel('La tua mail')).toHaveValue('socia.example.org')
    await expect(page.getByLabel('La tua mail')).toHaveAttribute('aria-invalid', 'true')
  })
})
