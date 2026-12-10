// La barra in basso (TSb, docs/design/sistema.md, «La barra in basso») nel browser, su iPhone 15 e su Pixel 7. In una
// fila è alta 66 px (in prova il margine del telefono è zero), con cinque voci per un socio e sei per chi entra nella
// Riservata; la voce scelta ha `aria-current="page"`, il grassetto e il segno d'inchiostro in alto, le altre no. Allo
// zoom vero al 200% (un telefono largo 320 px: la pagina è larga 160 px, a due pixel per punto) sta in due file da
// tre, al più 98 px, con le parole a 13 px e niente che sborda, e la voce scelta è sottolineata, col segno in alto
// spento: la barretta, sulla seconda fila, sembrava della voce di sopra.
import { expect, test, type Page } from '@playwright/test'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { enterFromLink, membersHost } from './soci-entrati.ts'

const as = (email: string) => ({ extraHTTPHeaders: { 'X-Bussola-Prova-Mail': email } })

/** Le voci, nell'ordine della barra, con la pagina che le sceglie. */
const VOICES: [string, string][] = [
  ['/', 'Home'],
  ['/cantieri', 'Cantieri'],
  ['/gruppi', 'Gruppi'],
  ['/impegni', 'Impegni'],
  ['/io', 'Io'],
  ['/riservata', 'Riservata'],
]
const BOARD_VOICES = VOICES.map(([, voice]) => voice)
const MEMBER_VOICES = BOARD_VOICES.filter((voice) => voice !== 'Riservata')
const ZOOM = { viewport: { width: 160, height: 330 }, deviceScaleFactor: 2 }

type Voice = {
  name: string
  current: string | null
  weight: number
  size: string
  underline: boolean
  sign: boolean
  left: number
  right: number
  top: number
  textLeft: number
  textRight: number
  scrollWidth: number
  clientWidth: number
}
type Bar = { height: number; scrollWidth: number; clientWidth: number; pageWidth: number; voices: Voice[] }

/** La barra misurata coi caratteri del sito già arrivati: le larghezze delle parole dipendono da loro. */
async function readBar(page: Page): Promise<Bar> {
  await page.waitForLoadState('networkidle')
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  const bar = page.locator('nav.barra')
  await expect(bar).toBeVisible()
  return bar.evaluate((nav) => {
    // L'inchiostro del foglio (`--foreground` del `:root`), come lo dà il browser per un colore calcolato.
    const probe = document.createElement('i')
    document.body.append(probe)
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--foreground').trim()
    const ink = getComputedStyle(probe).color
    probe.remove()
    const box = nav.getBoundingClientRect()
    const voices = [...nav.querySelectorAll('a')].map((link) => {
      const style = getComputedStyle(link)
      const before = getComputedStyle(link, '::before')
      const own = link.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(link)
      const text = range.getBoundingClientRect()
      return {
        name: link.textContent?.trim() ?? '',
        current: link.getAttribute('aria-current'),
        weight: parseInt(style.fontWeight, 10),
        size: style.fontSize,
        underline: style.textDecorationLine.includes('underline'),
        // Il segno d'inchiostro: la barretta del `::before`, piena, alta almeno 3 px.
        sign:
          before.content !== 'none' &&
          before.display !== 'none' &&
          before.backgroundColor === ink &&
          parseFloat(before.height) >= 3,
        left: own.left,
        right: own.right,
        top: own.top,
        textLeft: text.left,
        textRight: text.right,
        scrollWidth: link.scrollWidth,
        clientWidth: link.clientWidth,
      }
    })
    return {
      height: box.height,
      scrollWidth: nav.scrollWidth,
      clientWidth: nav.clientWidth,
      pageWidth: document.documentElement.clientWidth,
      voices,
    }
  })
}

/** Le file della barra: le voci raggruppate per altezza. */
const rowsOf = (bar: Bar) => {
  const rows = new Map<number, Voice[]>()
  for (const voice of bar.voices) rows.set(Math.round(voice.top), [...(rows.get(Math.round(voice.top)) ?? []), voice])
  return [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row.sort((a, b) => a.left - b.left))
}

/** La voce scelta, e solo lei, con `aria-current`, il grassetto e il suo segno; `chosen` null: nessuna voce scelta. */
function expectChosen(bar: Bar, chosen: string | null, zoomed: boolean) {
  expect(bar.voices.filter((voice) => voice.current !== null).map((voice) => voice.name)).toEqual(
    chosen ? [chosen] : [],
  )
  for (const voice of bar.voices) {
    if (voice.name === chosen) {
      expect(voice.current, `«${voice.name}» è la pagina`).toBe('page')
      expect(voice.weight, `«${voice.name}» in grassetto`).toBeGreaterThanOrEqual(700)
      // In una fila il segno in alto; allo zoom la sottolineatura, e il segno spento.
      expect(voice.sign, `il segno in alto di «${voice.name}»`).toBe(!zoomed)
      expect(voice.underline, `«${voice.name}» sottolineata`).toBe(zoomed)
    } else {
      expect(voice.weight, `«${voice.name}» non in grassetto`).toBeLessThan(700)
      expect(voice.sign, `«${voice.name}» senza il segno in alto`).toBe(false)
      expect(voice.underline, `«${voice.name}» non sottolineata`).toBe(false)
    }
  }
}

/** In una fila: alta 66 px, tutte le voci alla stessa altezza. */
function expectOneRow(bar: Bar, voices: string[]) {
  expect(bar.voices.map((voice) => voice.name)).toEqual(voices)
  expect(bar.height).toBeCloseTo(66, 0)
  expect(rowsOf(bar).map((row) => row.length)).toEqual([voices.length])
}

/** Allo zoom al 200%: due file da tre (la seconda, per un socio, da due), al più 98 px, parole a 13 px, niente fuori. */
function expectZoomed(bar: Bar, voices: string[]) {
  expect(bar.voices.map((voice) => voice.name)).toEqual(voices)
  expect(bar.height).toBeLessThanOrEqual(98)
  const rows = rowsOf(bar)
  expect(rows.map((row) => row.map((voice) => voice.name))).toEqual([voices.slice(0, 3), voices.slice(3)])
  expect(bar.voices.map((voice) => voice.size)).toEqual(voices.map(() => '13px'))
  expect(bar.scrollWidth, 'la barra non scorre di lato').toBeLessThanOrEqual(bar.clientWidth)
  for (const row of rows)
    for (const [i, voice] of row.entries()) {
      expect(voice.left, `«${voice.name}» dentro lo schermo`).toBeGreaterThanOrEqual(0)
      expect(voice.right, `«${voice.name}» dentro lo schermo`).toBeLessThanOrEqual(bar.pageWidth + 0.5)
      expect(voice.scrollWidth, `«${voice.name}» non più larga del suo posto`).toBeLessThanOrEqual(voice.clientWidth)
      expect(voice.textLeft, `la parola «${voice.name}» dentro la sua voce`).toBeGreaterThanOrEqual(voice.left - 0.5)
      expect(voice.textRight, `la parola «${voice.name}» dentro la sua voce`).toBeLessThanOrEqual(voice.right + 0.5)
      const next = row[i + 1]
      if (next) expect(voice.right, `«${voice.name}» non copre «${next.name}»`).toBeLessThanOrEqual(next.left + 0.5)
    }
}

test.describe('la barra, per chi entra nella Riservata', () => {
  test.use(as(DEMO_EMAILS.board))

  for (const [path, voice] of VOICES) {
    test(`${path}: sei voci in una fila alta 66 px, «${voice}» scelta`, async ({ page }) => {
      const response = await page.goto(path)
      expect(response?.status()).toBe(200)
      const bar = await readBar(page)
      expectOneRow(bar, BOARD_VOICES)
      expectChosen(bar, voice, false)
    })
  }

  test('/link non è una voce della barra: nessuna voce scelta', async ({ page }) => {
    await page.goto('/link')
    const bar = await readBar(page)
    expectOneRow(bar, BOARD_VOICES)
    expectChosen(bar, null, false)
  })

  test('un indirizzo che non esiste risponde 404, con la barra e nessuna voce scelta', async ({ page }) => {
    const response = await page.goto('/non-esiste')
    expect(response?.status()).toBe(404)
    const bar = await readBar(page)
    expectOneRow(bar, BOARD_VOICES)
    expectChosen(bar, null, false)
  })
})

test.describe('la barra, per un socio', () => {
  test.use(membersHost)

  for (const [path, voice] of VOICES.filter(([, name]) => MEMBER_VOICES.includes(name))) {
    test(`${path}: cinque voci in una fila alta 66 px, «${voice}» scelta`, async ({ page }) => {
      await enterFromLink(page, DEMO_LINKS.member.key)
      const response = await page.goto(path)
      expect(response?.status()).toBe(200)
      const bar = await readBar(page)
      expectOneRow(bar, MEMBER_VOICES)
      expectChosen(bar, voice, false)
    })
  }
})

test.describe('la barra allo zoom vero al 200%, per chi entra nella Riservata', () => {
  test.use({ ...as(DEMO_EMAILS.board), ...ZOOM })

  for (const [path, voice] of VOICES) {
    test(`${path}: due file da tre, al più 98 px, «${voice}» sottolineata`, async ({ page }) => {
      await page.goto(path)
      const bar = await readBar(page)
      expectZoomed(bar, BOARD_VOICES)
      expectChosen(bar, voice, true)
    })
  }

  test('/link: due file da tre, nessuna voce scelta', async ({ page }) => {
    await page.goto('/link')
    const bar = await readBar(page)
    expectZoomed(bar, BOARD_VOICES)
    expectChosen(bar, null, true)
  })
})

test.describe('la barra allo zoom vero al 200%, per un socio', () => {
  test.use({ ...membersHost, ...ZOOM })

  for (const [path, voice] of VOICES.filter(([, name]) => MEMBER_VOICES.includes(name))) {
    test(`${path}: due file, tre voci e due, al più 98 px, «${voice}» sottolineata`, async ({ page }) => {
      await enterFromLink(page, DEMO_LINKS.member.key)
      await page.goto(path)
      const bar = await readBar(page)
      expectZoomed(bar, MEMBER_VOICES)
      expectChosen(bar, voice, true)
    })
  }
})
