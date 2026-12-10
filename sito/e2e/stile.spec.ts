// Il giro di tutte le pagine della vetrina con lo stile di casa (TSa, ADR 0005). Ogni pagina: la definizione di fatto
// coi caratteri già arrivati; nessuna richiesta ad altri siti; i caratteri presi da /static/caratteri/; Young Serif e
// DM Mono, che hanno un peso solo, mai ingrossati per finta dal browser; e, alla prima visita, meno di 100 KB
// trasferiti (cartamodello, «Il peso»). Ogni prova ha il suo contesto, quindi il browser parte senza niente in cache.
// Poi «riduci movimento» sul tasto principale. In fondo i tetti di docs/design/principi.md su ogni pagina (TSb).
import { gzipSync } from 'node:zlib'
import { expect, test, type Page, type Response } from '@playwright/test'
import { DEMO_BOARD } from '../../motore/scripts/demo-kv.ts'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { enterFromLink, membersHost, personalLink } from './soci-entrati.ts'
import { countLimits } from './tetti.ts'

const SITE = 'http://localhost:8788'
const FIRST_VISIT_LIMIT = 100 * 1024
/** I testi arrivano compressi (Cloudflare li manda così); i caratteri WOFF2 lo sono già, e contano come sono. */
const COMPRESSED = /^(text\/|application\/(javascript|json)|image\/svg\+xml)/
const as = (email: string) => ({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': email } })

type Visit = { requests: string[]; responses: Response[] }

/** Comincia a contare prima che la pagina parta: ogni richiesta e ogni risposta del contesto. */
function watch(page: Page): Visit {
  const visit: Visit = { requests: [], responses: [] }
  page.on('request', (request) => visit.requests.push(request.url()))
  page.on('response', (response) => visit.responses.push(response))
  return visit
}

/** Aspetta che la pagina sia ferma e che i caratteri siano arrivati: le misure si fanno su ciò che si legge. */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

/** Il peso della visita: i testi compressi con gzip, il resto (i caratteri) com'è. */
async function transferred(visit: Visit): Promise<{ total: number; lines: string[] }> {
  const lines: string[] = []
  let total = 0
  for (const response of visit.responses) {
    const body = await response.body().catch(() => Buffer.alloc(0))
    const type = response.headers()['content-type'] ?? ''
    const bytes = COMPRESSED.test(type) ? gzipSync(body, { level: 9 }).length : body.length
    total += bytes
    lines.push(`${new URL(response.url()).pathname} ${bytes}`)
  }
  return { total, lines }
}

/** Ciò che vale per ogni pagina, dopo che è ferma. */
async function expectStyledPage(page: Page, visit: Visit) {
  expect(visit.requests.filter((url) => new URL(url).origin !== SITE)).toEqual([])

  const fonts = visit.responses.filter((response) => /\.woff2$/.test(new URL(response.url()).pathname))
  expect(fonts.map((response) => new URL(response.url()).pathname.replace(/[^/]+$/, ''))).toEqual(
    fonts.map(() => '/static/caratteri/'),
  )
  // 200 la prima volta; 304 quando il browser li ha già e il sito gli dice che non sono cambiati (Pages manda
  // `max-age=0, must-revalidate` con l'ETag).
  expect(fonts.filter((response) => ![200, 304].includes(response.status())).map((response) => response.url())).toEqual(
    [],
  )

  const loaded = await page.evaluate(() => {
    const families: string[] = []
    document.fonts.forEach((face) => {
      if (face.status === 'loaded') families.push(face.family.replace(/^["']|["']$/g, ''))
    })
    return families
  })
  expect(loaded).toContain('Figtree')
  if (await page.locator('h1').count()) expect(loaded).toContain('Young Serif')

  // Un carattere con un peso solo, chiesto più spesso, il browser lo ingrossa per finta: si vede male.
  const fauxBold = await page.evaluate(() => {
    const single = ['Young Serif', 'DM Mono']
    const found: string[] = []
    for (const element of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const ownText = Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.textContent?.trim())
      if (!ownText) continue
      const style = getComputedStyle(element)
      const family =
        style.fontFamily
          .split(',')[0]
          ?.trim()
          .replace(/^["']|["']$/g, '') ?? ''
      if (single.includes(family) && style.fontWeight !== '400') {
        found.push(`${element.tagName.toLowerCase()}.${element.className}: ${family} ${style.fontWeight}`)
      }
    }
    return found
  })
  expect(fauxBold).toEqual([])

  await expectDefinitionOfDone(page)
}

/** La prima visita di una pagina, col browser vuoto: sotto il tetto del peso. */
async function expectLightFirstVisit(visit: Visit) {
  const { total, lines } = await transferred(visit)
  test.info().annotations.push({ type: 'prima visita', description: `${total} byte: ${lines.join(', ')}` })
  expect(total, lines.join('\n')).toBeLessThan(FIRST_VISIT_LIMIT)
}

/** Le pagine che si aprono con un indirizzo, dalla Riservata (Access) o da un socio che è già entrato. */
const PAGES = [
  '/',
  '/cantieri',
  '/gruppi',
  '/gruppi/GDL-orti',
  '/impegni',
  '/impegni/IMP-0006',
  '/impegni/IMP-0006/candidati',
  '/link',
  '/primo-giorno',
  '/cerca?q=semi',
  '/io',
  '/privacy',
]

test.describe('il giro delle pagine, dal Direttivo', () => {
  test.use(as(DEMO_EMAILS.board))

  for (const path of [...PAGES, '/riservata', '/riservata/impegni/IMP-0003']) {
    test(path, async ({ page }) => {
      const visit = watch(page)
      const response = await page.goto(path)
      expect(response?.status()).toBe(200)
      await settle(page)
      await expectLightFirstVisit(visit)
      await expectStyledPage(page, visit)
    })
  }

  for (const path of ['/gruppi/GDL-nessuno', '/impegni/IMP-9999']) {
    test(`${path}, che non c'è`, async ({ page }) => {
      const visit = watch(page)
      const response = await page.goto(path)
      expect(response?.status()).toBe(404)
      await settle(page)
      await expectLightFirstVisit(visit)
      await expectStyledPage(page, visit)
    })
  }
})

test.describe('il giro delle pagine, da chi non sta in «Persone della Riservata»', () => {
  test.use(as('nessuno@example.org'))

  test('«Non puoi entrare»', async ({ page }) => {
    const visit = watch(page)
    const response = await page.goto('/')
    expect(response?.status()).toBe(403)
    await settle(page)
    await expectLightFirstVisit(visit)
    await expectStyledPage(page, visit)
  })
})

test.describe('il giro delle pagine, da un socio', () => {
  test.use(membersHost)

  test('/entra, dal link personale: è la sua prima visita', async ({ page }) => {
    const visit = watch(page)
    await page.goto(personalLink(DEMO_LINKS.member.key))
    await settle(page)
    await expectLightFirstVisit(visit)
    await expectStyledPage(page, visit)
  })

  test('/nuovo-link', async ({ page }) => {
    const visit = watch(page)
    await page.goto('/nuovo-link')
    await settle(page)
    await expectLightFirstVisit(visit)
    await expectStyledPage(page, visit)
  })

  test('«La tua quota non risulta»', async ({ page }) => {
    const visit = watch(page)
    await page.goto(personalLink(DEMO_LINKS.lapsed.key))
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('La tua quota non risulta')
    await settle(page)
    await expectStyledPage(page, visit)
  })

  for (const path of PAGES) {
    test(`${path}, dopo essere entrato`, async ({ page }) => {
      await enterFromLink(page, DEMO_LINKS.member.key)
      const visit = watch(page)
      const response = await page.goto(path)
      expect(response?.status()).toBe(200)
      await settle(page)
      await expectStyledPage(page, visit)
    })
  }
})

/** Il tasto principale, premuto e tenuto: dove sta e quanto dura il suo passaggio. */
async function pressMainButton(page: Page) {
  await page.goto('/impegni/IMP-0006')
  const button = page.locator('main a.btn:not(.sec)').first()
  await expect(button).toBeVisible()
  // Il tasto sta in fondo alla scheda, sotto il primo schermo: il dito ci arriva dopo aver fatto scorrere la pagina.
  await button.scrollIntoViewIfNeeded()
  const before = await button.boundingBox()
  const transition = await button.evaluate((element) => getComputedStyle(element).transitionDuration)
  if (!before) throw new Error('il tasto non ha una posizione')
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(300)
  const pressed = await button.boundingBox()
  await page.mouse.move(1, 1)
  await page.mouse.up()
  if (!pressed) throw new Error('il tasto premuto non ha una posizione')
  return { moved: { x: pressed.x - before.x, y: pressed.y - before.y }, transition }
}

test.describe('il tasto principale', () => {
  test.use(as(DEMO_EMAILS.board))

  test('premuto, scende di 3 px sulla sua ombra', async ({ page }) => {
    const { moved } = await pressMainButton(page)
    expect(moved.x).toBeCloseTo(3, 0)
    expect(moved.y).toBeCloseTo(3, 0)
  })
})

test.describe('il tasto principale, con «riduci movimento»', () => {
  test.use({ ...as(DEMO_EMAILS.board), reducedMotion: 'reduce' })

  test('premuto, resta dov’è, e non ha passaggi', async ({ page }) => {
    const { moved, transition } = await pressMainButton(page)
    expect(moved).toEqual({ x: 0, y: 0 })
    expect(transition.split(',').map((duration) => parseFloat(duration))).toEqual(transition.split(',').map(() => 0))
  })
})

// I tetti di docs/design/principi.md (TSb), contati su ogni pagina a 360×640 e a 1280×800, coi gruppi chiusi e poi
// aperti: al più un tasto pieno; al più tre fondi colorati in vista, a ogni altezza della pagina; nessuna scheda
// dentro una scheda; nessun elenco in una scatola; dalla quinta sezione l'indice o i gruppi; ogni testo rosso col suo
// triangolo. I colori si leggono dal `:root` del foglio, così la prova segue il foglio e non un elenco scritto a mano.

const ORIGIN = 'http://localhost:8788'
const LIMIT_SIZES = [
  { width: 360, height: 640 },
  { width: 1280, height: 800 },
]

type Viewer = 'Direttivo' | 'socio'

// Le eccezioni alla quinta sezione, scelta del titolare del 30/11/2026 («Eccezione scritta»): queste pagine restano
// senza indice anche con cinque sezioni o più. Il perché sta in docs/design/sistema.md, fra i tetti, e in
// docs/tappe.md, TSb. Ognuna ha per tetto le sezioni che ha oggi coi dati di prova (il primo giro del 29/11, uguali a
// 360 e a 1280 px, su iPhone e su Android): se la pagina cresce, la prova torna rossa. Tutti gli altri tetti valgono
// anche qui.
const SECTION_EXCEPTIONS: { page: string; path: RegExp; viewer: Viewer; most: number }[] = [
  { page: 'la Home', path: /^\/$/, viewer: 'Direttivo', most: 6 },
  { page: 'la Home', path: /^\/$/, viewer: 'socio', most: 6 },
  { page: 'la pagina di un gruppo', path: /^\/gruppi\/[^/]+$/, viewer: 'Direttivo', most: 5 },
  { page: 'la pagina di un gruppo', path: /^\/gruppi\/[^/]+$/, viewer: 'socio', most: 5 },
  { page: 'la scheda di un impegno', path: /^\/impegni\/[^/]+$/, viewer: 'Direttivo', most: 7 },
  { page: 'la scheda di un impegno', path: /^\/impegni\/[^/]+$/, viewer: 'socio', most: 7 },
  { page: 'la scheda di un impegno in Riservata', path: /^\/riservata\/impegni\/[^/]+$/, viewer: 'Direttivo', most: 7 },
]

/** `viewer`: chi guarda, per le eccezioni alla quinta sezione; senza, la regola vale intera. */
async function expectHouseLimits(page: Page, state: string, viewer?: Viewer) {
  const limits = await countLimits(page)
  const pathname = new URL(page.url()).pathname
  const exception = SECTION_EXCEPTIONS.find((item) => item.viewer === viewer && item.path.test(pathname))
  expect(limits.filled.length, `${state}, tasti pieni: ${limits.filled.join(' | ')}`).toBeLessThanOrEqual(1)
  expect(
    limits.colored.most,
    `${state}, fondi colorati in vista a ${limits.colored.at} px: ${limits.colored.seen.join(' | ')}`,
  ).toBeLessThanOrEqual(3)
  expect(limits.nested, `${state}, schede dentro una scheda`).toEqual([])
  expect(limits.boxedLists, `${state}, elenchi in una scatola`).toEqual([])
  if (exception)
    expect(
      limits.sections,
      `${state}, ${exception.page} per il ${viewer}: al più ${exception.most} sezioni senza indice (eccezione del 30/11)`,
    ).toBeLessThanOrEqual(exception.most)
  else
    expect(
      limits.sections < 5 || limits.index,
      `${state}, ${limits.sections} sezioni senza un indice di salti né gruppi che si aprono`,
    ).toBe(true)
  expect(limits.redAlone, `${state}, testi rossi senza il triangolo`).toEqual([])
}

/** I tetti con la pagina com'è, poi con ogni gruppo aperto, perché ciò che sta dentro conta quando si apre. */
async function expectLimitsClosedAndOpen(page: Page, viewer?: Viewer) {
  await settle(page)
  await expectHouseLimits(page, 'coi gruppi chiusi', viewer)
  const opened = await page.evaluate(() => {
    const closed = [...document.querySelectorAll('details')].filter((details) => !details.open)
    for (const details of closed) details.open = true
    return closed.length
  })
  if (opened) await expectHouseLimits(page, 'coi gruppi aperti', viewer)
}

/** Le pagine dietro Access, con lo stato che rispondono: quelle del giro, la Riservata, e le pagine che non ci sono. */
const BOARD_LIMIT_PAGES: [string, number][] = [
  ...PAGES.map((path): [string, number] => [path, 200]),
  ['/riservata', 200],
  ['/riservata/impegni/IMP-0003', 200],
  ['/gruppi/GDL-nessuno', 404],
  ['/impegni/IMP-9999', 404],
  ['/riservata/impegni/IMP-9999', 404],
  ['/non-esiste', 404],
]

for (const size of LIMIT_SIZES) {
  test.describe(`i tetti dello stile a ${size.width}×${size.height}`, () => {
    test.use({ viewport: size })

    test.describe('dal Direttivo', () => {
      test.use(as(DEMO_EMAILS.board))

      for (const [path, status] of BOARD_LIMIT_PAGES) {
        test(path, async ({ page }) => {
          const response = await page.goto(path)
          expect(response?.status()).toBe(status)
          await expectLimitsClosedAndOpen(page, 'Direttivo')
        })
      }
    })

    test.describe('da chi non sta in «Persone della Riservata»', () => {
      test.use(as('nessuno@example.org'))

      test('«Non puoi entrare»', async ({ page }) => {
        const response = await page.goto('/')
        expect(response?.status()).toBe(403)
        await expectLimitsClosedAndOpen(page)
      })
    })

    test.describe('da un socio', () => {
      test.use(membersHost)

      test('/entra, dal link personale', async ({ page }) => {
        await page.goto(personalLink(DEMO_LINKS.member.key))
        await expectLimitsClosedAndOpen(page)
      })

      test('/nuovo-link', async ({ page }) => {
        await page.goto('/nuovo-link')
        await expectLimitsClosedAndOpen(page)
      })

      // L'errore del campo, scritto dalla pagina senza mandare niente: il suo triangolo è il `::before` di `.errore`.
      test('/nuovo-link, con l’errore della mail', async ({ page }) => {
        await page.goto('/nuovo-link')
        await page.getByLabel('La tua mail').fill('socia.example.org')
        await page.getByRole('button', { name: 'Mandami un nuovo link' }).click()
        await expect(page.locator('#nuovo-link-errore')).toBeVisible()
        await expectLimitsClosedAndOpen(page)
      })

      test('«La tua quota non risulta»', async ({ page }) => {
        await page.goto(personalLink(DEMO_LINKS.lapsed.key))
        await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('La tua quota non risulta')
        await expectLimitsClosedAndOpen(page)
      })

      for (const path of PAGES) {
        test(`${path}, dopo essere entrato`, async ({ page }) => {
          await enterFromLink(page, DEMO_LINKS.member.key)
          const response = await page.goto(path)
          expect(response?.status()).toBe(200)
          await expectLimitsClosedAndOpen(page, 'socio')
        })
      }

      test('un indirizzo che non esiste, dopo essere entrato', async ({ page }) => {
        await enterFromLink(page, DEMO_LINKS.member.key)
        const response = await page.goto('/non-esiste')
        expect(response?.status()).toBe(404)
        await expectLimitsClosedAndOpen(page)
      })

      // L'errore che scrive il server: la candidatura senza la spunta torna con la riga rossa. Si manda la POST come
      // il browser (la porta non si chiama: manca la spunta), poi la stessa pagina si apre nel telefono.
      test('«Prima di candidarti», tornata dal server con l’errore della spunta', async ({ page }) => {
        await enterFromLink(page, DEMO_LINKS.member.key)
        const path = `/impegni/${DEMO_BOARD.hiddenFee}/candidati`
        const response = await page.request.post(path, { form: {}, headers: { Origin: ORIGIN }, maxRedirects: 0 })
        expect(response.status()).toBe(400)
        const body = await response.text()
        await page.route(`**${path}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body }), {
          times: 1,
        })
        await page.goto(path)
        await expect(page.locator('.errore')).toBeVisible()
        await expectLimitsClosedAndOpen(page)
      })
    })
  })
}
