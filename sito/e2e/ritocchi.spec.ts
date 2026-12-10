// TSe, i ritocchi visti coi contenuti veri (2/12/2026), guardati sulla pagina vera: l'aria dopo le righe di stato, la
// riga sottile sotto i titoli che si aprono, il numero col suo zero tondo accanto ai titoli dei gruppi della Riservata,
// l'ultima novità sulla scheda dei cantieri; dalla revisione, i titoletti delle scadenze come titoli e le tabelline dei
// dati col testo al 200%. Le parole e i conti delle scadenze stanno in `src/pages.test.tsx`.
import { expect, test, type Page } from '@playwright/test'
import { DEMO_BOARD } from '../../motore/scripts/demo-kv.ts'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'

test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': DEMO_EMAILS.board } })

/** Apre ogni gruppo senza toccarlo: ciò che sta dentro un gruppo chiuso non ha misure. */
async function openAll(page: Page) {
  await page.locator('details').evaluateAll((all) => all.forEach((details) => details.setAttribute('open', '')))
}

test('nella Riservata il primo cantiere fermo sta a 16 px da «Obiettivo: almeno l’80%», come sotto un tasto', async ({
  page,
}) => {
  await page.goto('/riservata')
  await openAll(page)
  const status = page.locator('#cantieri > p.stato')
  await expect(status).toHaveText('Obiettivo: almeno l’80%')
  const gap = await status.evaluate((element) => {
    const first = element.nextElementSibling?.querySelector('.riga')
    return first ? first.getBoundingClientRect().top - element.getBoundingClientRect().bottom : null
  })
  // Prima di TSe 0 px: il primo cantiere sembrava parte dell'obiettivo.
  expect(gap).toBeCloseTo(16, 0)
})

// Una riga di stato ha 8 px sopra e niente sotto: prima di TSe «Segue: il tesoriere» stava a 0 px da «In ritardo di 5
// giorni». Un paragrafo dopo una riga, come «Nessuna scadenza nei prossimi 30 giorni.» dopo le passate, sta sotto il filo.
test('in ogni riga ciò che segue una riga di stato ne sta ad almeno 8 px, e così un paragrafo dopo una riga', async ({
  page,
}) => {
  let measured = 0
  for (const path of ['/riservata', '/cantieri', '/', '/impegni', '/io']) {
    await page.goto(path)
    await openAll(page)
    const { count, tight } = await page.evaluate(() => {
      const pairs: [Element, Element][] = []
      for (const status of Array.from(document.querySelectorAll('.riga p.stato')))
        if (status.nextElementSibling) pairs.push([status, status.nextElementSibling])
      for (const row of Array.from(document.querySelectorAll('.riga')))
        if (row.nextElementSibling?.tagName === 'P') pairs.push([row, row.nextElementSibling])
      const gaps = pairs
        .filter(([, next]) => (next as HTMLElement).offsetParent !== null)
        .map(([element, next]) => ({
          gap: next.getBoundingClientRect().top - element.getBoundingClientRect().bottom,
          what: `${element.textContent?.trim().slice(0, 30)} → ${next.textContent?.trim().slice(0, 30)}`,
        }))
      return {
        count: gaps.length,
        tight: gaps.filter(({ gap }) => gap < 7.5).map(({ gap, what }) => `${what}: ${gap}`),
      }
    })
    expect(tight, path).toEqual([])
    measured += count
  }
  expect(measured).toBeGreaterThan(0)
})

/** La riga sotto i titoli che si aprono, visibili nella pagina: spessore, distanza, colore, peso, altezza, contrasto. */
async function underlines(page: Page) {
  return page.locator('h3 > a.voce').evaluateAll((all) => {
    const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number)
    const channel = (value: number) => {
      const s = value / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    const luminance = ([r = 0, g = 0, b = 0]: number[]) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    const backgroundOf = (element: Element | null): number[] => {
      for (let at = element; at; at = at.parentElement) {
        const color = rgb(getComputedStyle(at).backgroundColor)
        if (color.length === 3 || (color[3] ?? 0) > 0) return color
      }
      return [255, 255, 255]
    }
    const probe = document.createElement('span')
    probe.style.color = 'var(--muted-foreground)'
    document.body.append(probe)
    const muted = getComputedStyle(probe).color
    probe.remove()
    return all
      .filter((link) => (link as HTMLElement).offsetParent !== null)
      .map((link) => {
        const style = getComputedStyle(link)
        const [light = 0, dark = 0] = [luminance(rgb(style.textDecorationColor)), luminance(backgroundOf(link))].sort(
          (a, b) => b - a,
        )
        return {
          text: link.textContent?.trim().slice(0, 40),
          thickness: style.textDecorationThickness,
          offset: style.textUnderlineOffset,
          line: style.textDecorationColor,
          muted,
          weight: style.fontWeight,
          height: link.getBoundingClientRect().height,
          contrast: (light + 0.05) / (dark + 0.05),
        }
      })
  })
}

/** Ogni pagina guardata deve averne almeno uno: una pagina senza titoli che si aprono non fa passare la prova (dalla
 *  revisione di TSe, che la vedeva passare con le sole delibere della Riservata). */
function expectThinUnderlines(path: string, links: Awaited<ReturnType<typeof underlines>>) {
  expect(links.length, path).toBeGreaterThan(0)
  for (const link of links) {
    expect(link.thickness, `${path}: ${link.text}`).toBe('1px')
    expect(link.offset, `${path}: ${link.text}`).toBe('4px')
    expect(link.line, `${path}: ${link.text}`).toBe(link.muted)
    expect(link.weight, `${path}: ${link.text}`).toBe('700')
    expect(link.height, `${path}: ${link.text}`).toBeGreaterThanOrEqual(44)
    expect(link.contrast, `${path}: ${link.text}`).toBeGreaterThanOrEqual(3)
  }
}

// TSe, scelta del titolare del 2/12: coi titoli veri, lunghi fino a quattro righe, le delibere erano un muro di
// sottolineato. Il titolo resta il link, in grassetto e da toccare (TSb); la riga sotto è di 1 px, staccata 4 px, nel
// colore attenuato, che col fondo deve avere almeno 3:1 perché la riga è ciò che dice che il titolo si apre. Lo stesso
// per gli impegni: nella Riservata, in Home («Cerchiamo persone») e in «Io». La bacheca (/impegni) ha le schede, non
// questi titoli.
test('i titoli che si aprono hanno la riga sotto sottile e attenuata, almeno a 3:1 col fondo, in grassetto e alti 44 px', async ({
  page,
}) => {
  for (const path of ['/riservata', '/']) {
    await page.goto(path)
    await openAll(page)
    expectThinUnderlines(path, await underlines(page))
  }
  // Nella Riservata ci sono sia le delibere sia gli impegni: la prova li guarda tutti e due.
  await page.goto('/riservata')
  await openAll(page)
  await expect(page.locator('#delibere h3 > a.voce').first()).toBeVisible()
  await expect(page.locator('#impegni h3 > a.voce').first()).toBeVisible()
})

test.describe('il rappresentante', () => {
  test.use({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': DEMO_EMAILS.rep } })

  test('in «Io» il titolo dell’impegno che ha preso ha la stessa riga sotto', async ({ page }) => {
    await page.goto('/io')
    await openAll(page)
    expectThinUnderlines('/io', await underlines(page))
  })
})

// TSe, dalla revisione (accessibilità): chi passa da un titolo all'altro col lettore di schermo incontra i titoletti
// delle scadenze, e le righe stanno un livello sotto. Prima i titoletti erano paragrafi, con l'aspetto che hanno ora, e
// «Nei prossimi 30 giorni», uscito dal titolo del gruppo, non si incontrava.
test('nelle scadenze i titoletti sono titoli di terzo livello con l’aspetto delle etichette, e le righe sono di quarto', async ({
  page,
}) => {
  await page.goto('/riservata')
  await openAll(page)
  const deadlines = page.locator('#scadenze')
  await expect(deadlines.getByRole('heading', { level: 3 })).toHaveText(['In ritardo', 'Nei prossimi 30 giorni'])
  const rows = await deadlines.locator('article').count()
  expect(rows).toBeGreaterThan(0)
  await expect(deadlines.getByRole('heading', { level: 4 })).toHaveCount(rows)
  const look = await deadlines
    .locator('h3.gruppo')
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        size: style.fontSize,
        weight: style.fontWeight,
        lineHeight: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
      }
    })
  expect(look).toEqual({ size: '13px', weight: '400', lineHeight: expect.closeTo(1.45, 2) })
})

// Col sì del titolare alla revisione di TSe: col testo grande (il 200% su un telefono: 160 px a due pixel per punto) il
// valore di «Prossimo passo» restava largo pochi pixel, una lettera per riga. Ora il nome sta sopra il valore, nelle
// schede dei Cantieri e nelle altre tabelline di dati: la bacheca degli impegni e la scheda di un impegno, quella di
// tutti e quella della Riservata.
test.describe('col testo al 200%', () => {
  test.use({ viewport: { width: 160, height: 330 }, deviceScaleFactor: 2 })

  test('il nome di un dato sta sopra il valore, e il valore è largo quanto la sua tabellina', async ({ page }) => {
    for (const path of [
      '/cantieri',
      '/impegni',
      `/impegni/${DEMO_BOARD.visibleFee}`,
      `/riservata/impegni/${DEMO_BOARD.visibleFee}`,
    ]) {
      await page.goto(path)
      await openAll(page)
      const values = await page.locator('dl.dati').evaluateAll((all) =>
        all
          .filter((dl) => (dl as HTMLElement).offsetParent !== null)
          .flatMap((dl) => {
            const box = dl.getBoundingClientRect()
            return Array.from(dl.querySelectorAll('dd')).map((dd) => {
              const value = dd.getBoundingClientRect()
              const name = dd.previousElementSibling?.getBoundingClientRect()
              return {
                text: dd.textContent?.trim().slice(0, 30),
                width: value.width,
                full: box.width,
                below: name ? value.top >= name.bottom - 0.5 : false,
              }
            })
          }),
      )
      expect(values.length, path).toBeGreaterThan(0)
      for (const value of values) {
        expect(value.width, `${path}: ${value.text}`).toBeCloseTo(value.full, 0)
        expect(value.below, `${path}: ${value.text}`).toBe(true)
      }
    }
  })
})

// TSe, scelta del titolare del 2/12: il numero accanto al titolo di un gruppo era in DM Mono, che ha lo zero col
// taglio; ora è nel carattere del testo, con lo zero tondo e le cifre larghe uguali, come erano.
test('i numeri accanto ai titoli dei gruppi sono in Figtree con le cifre larghe uguali; etichette e numeri grandi restano in DM Mono', async ({
  page,
}) => {
  await page.goto('/riservata')
  await openAll(page)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  const fonts = await page.evaluate(() => {
    const first = (family: string) =>
      family
        .split(',')[0]
        ?.trim()
        .replace(/^["']|["']$/g, '') ?? ''
    const families = (selector: string) =>
      Array.from(document.querySelectorAll(selector)).map((element) => first(getComputedStyle(element).fontFamily))
    const count = document.querySelector('.conto')
    const widths = Array.from('0123456789').map((digit) => {
      const span = document.createElement('span')
      span.textContent = digit
      count?.append(span)
      const width = span.getBoundingClientRect().width
      span.remove()
      return width
    })
    return {
      counts: families('.conto'),
      big: families('.numeri b'),
      labels: families('.gruppo'),
      widths,
      loaded: document.fonts.check('16px Figtree'),
    }
  })
  expect(fonts.counts).toHaveLength(9)
  expect(new Set(fonts.counts)).toEqual(new Set(['Figtree']))
  expect(new Set(fonts.big)).toEqual(new Set(['DM Mono']))
  expect(new Set(fonts.labels)).toEqual(new Set(['DM Mono']))
  expect(fonts.loaded).toBe(true)
  expect(Math.max(...fonts.widths) - Math.min(...fonts.widths)).toBeLessThan(0.5)
})

// TSe, scelta del titolare del 2/12: l'ultima novità scritta nel Foglio si leggeva solo in Home, per i tre cantieri
// aggiornati più di recente.
test('nei Cantieri l’ultima novità sta sulla scheda, intera, dopo lo stato e prima del prossimo passo', async ({
  page,
}) => {
  await page.goto('/cantieri')
  const news = page.locator('article.card p.novita')
  await expect(news.first()).toBeVisible()
  expect(await news.count()).toBeGreaterThan(1)
  for (const item of await news.all()) {
    await expect(item.locator('.etichetta')).toHaveText('Ultima novità:')
    await expect(item).toHaveCSS('font-size', '15px')
    await expect(item).toHaveCSS('overflow', 'visible')
    const order = await item.evaluate((element) =>
      Array.from(element.parentElement?.children ?? []).map((child) => child.getAttribute('class') ?? child.tagName),
    )
    expect(order).toEqual(expect.arrayContaining(['riga-stato', 'novita', 'dati']))
    expect(order.indexOf('novita')).toBeGreaterThan(order.indexOf('riga-stato'))
    expect(order.indexOf('novita')).toBeLessThan(order.indexOf('dati'))
  }
})
