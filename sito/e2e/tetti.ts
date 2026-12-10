// I tetti di docs/design/principi.md, contati nel browser sulla pagina com'è adesso: li usano la vetrina
// (stile.spec.ts, da TSb) e la pagina della segreteria (segreteria-stile.spec.ts, da TSc).
import type { Page } from '@playwright/test'

/** Ciò che si tocca: un contorno qui è del campo o del tasto, non di una scheda. */
const TOUCHABLE = 'a, button, input, select, textarea, summary, label'
/** Le righe di un elenco, come le scrivono le pagine della vetrina. */
const ROWS = 'article.riga, li, a.voce, p.riga'
/** I ruoli dei fondi colorati del foglio: tutti i colori di casa che non sono carta né inchiostro. */
const FILL_ROLES = ['--primary', '--secondary', '--success', '--warning', '--info', '--error']

export type Limits = {
  /** I tasti col fondo `--primary`. */
  filled: string[]
  /** Il massimo dei fondi colorati in una finestra alta quanto lo schermo, tolta la barra, e dove sta. */
  colored: { most: number; at: number; seen: string[] }
  /** Le schede dentro un'altra scheda. */
  nested: string[]
  /** Le scatole attorno a due o più righe. */
  boxedLists: string[]
  /** Gli `h2` del contenuto fuori dai gruppi che si aprono, e se c'è un indice di salti. */
  sections: number
  index: boolean
  /** I testi rossi che nel loro contenitore non hanno un triangolo. */
  redAlone: string[]
}

/** Conta i tetti sulla pagina com'è adesso, nel browser; `rows` dice come la pagina scrive le righe di un elenco. */
export async function countLimits(page: Page, rows = ROWS): Promise<Limits> {
  return page.evaluate(
    ({ touchable, rows, fillRoles }) => {
      // Un colore del `:root`, scritto come lo dà il browser per un colore calcolato: «rgb(191, 216, 165)».
      const root = getComputedStyle(document.documentElement)
      const probe = document.createElement('i')
      document.body.append(probe)
      const color = (name: string) => {
        const value = root.getPropertyValue(name).trim()
        if (!value) throw new Error(`${name} manca nel :root del foglio`)
        probe.style.color = value
        return getComputedStyle(probe).color
      }
      const primary = color('--primary')
      const red = color('--destructive')
      const fills = new Map<string, string>()
      for (const role of fillRoles) {
        const rgb = color(role)
        fills.set(rgb, [fills.get(rgb), role.slice(2)].filter(Boolean).join('/'))
      }
      probe.remove()

      const shown = (el: Element) => {
        const box = el.getBoundingClientRect()
        return box.width > 0 && box.height > 0 && el.checkVisibility({ visibilityProperty: true }) && !el.closest('.vh')
      }
      const name = (el: Element) => {
        const classes = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : []
        const words = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)
        return `${[el.tagName.toLowerCase(), ...classes].join('.')} «${words}»`
      }
      const ownText = (el: Element) =>
        [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim())
      const full = (style: CSSStyleDeclaration) =>
        ['top', 'right', 'bottom', 'left'].every(
          (side) =>
            parseFloat(style.getPropertyValue(`border-${side}-width`)) >= 2 &&
            style.getPropertyValue(`border-${side}-style`) === 'solid',
        )

      // La barra in basso ha le sue regole e le sue prove (barra.spec.ts).
      const bar = document.querySelector('nav.barra')
      const visible = [...document.querySelectorAll('body *')].filter((el) => shown(el) && !bar?.contains(el))

      // Al più un tasto pieno.
      const filled = visible
        .filter((el) => el.matches('a, button') && getComputedStyle(el).backgroundColor === primary)
        .map(name)

      // Al più tre fondi colorati in vista: la finestra scorre sulla pagina a passi di un quarto di schermo, e
      // l'ultima finestra tocca il fondo della pagina.
      const usable = innerHeight - (bar?.getBoundingClientRect().height ?? 0)
      const height = document.documentElement.scrollHeight
      const fillsShown = visible.flatMap((el) => {
        const role = fills.get(getComputedStyle(el).backgroundColor)
        if (!role) return []
        const box = el.getBoundingClientRect()
        return [{ what: `${role} ${name(el)}`, top: box.top + scrollY, bottom: box.bottom + scrollY }]
      })
      const step = Math.max(40, Math.floor(usable / 4))
      const starts: number[] = []
      for (let y = 0; y < height; y += step) starts.push(y)
      starts.push(Math.max(0, height - usable))
      const inWindow = (y: number) => fillsShown.filter((fill) => fill.bottom > y + 1 && fill.top < y + usable - 1)
      const colored = { most: 0, at: 0, seen: [] as string[] }
      for (const y of starts) {
        const seen = inWindow(y)
        if (seen.length > colored.most)
          Object.assign(colored, { most: seen.length, at: y, seen: seen.map((f) => f.what) })
      }

      // Le schede: i quattro lati da 2 px pieni, su ciò che non si tocca. Le forme degli stati (`span.dot`) hanno lo
      // stesso contorno, ma non hanno testo: non sono schede.
      const cards = visible.filter(
        (el) => !el.matches(touchable) && (el.textContent ?? '').trim() && full(getComputedStyle(el)),
      )
      const nested = cards.filter((card) => cards.some((other) => other !== card && other.contains(card))).map(name)

      // Nessun elenco in una scatola: una scheda attorno a due o più righe, fuori dalla fascia della prova. Una riga
      // dentro un'altra riga (il link della voce dentro il suo `li`) è la stessa riga.
      const boxedLists = cards
        .filter((card) => !card.closest('.prova'))
        .filter((card) => {
          const inside = [...card.querySelectorAll(rows)].filter(shown)
          return inside.filter((row) => !inside.some((other) => other !== row && other.contains(row))).length >= 2
        })
        .map(name)

      // Dalla quinta sezione l'indice o i gruppi: gli `h2` dentro un `details` stanno già in un gruppo che si apre.
      const main = document.querySelector('main') ?? document.body
      const sections = [...main.querySelectorAll('h2')].filter((h2) => !h2.closest('details')).length
      const index = !!document.querySelector('nav:not(.barra) a[href^="#"]')

      // Ogni testo rosso col suo triangolo. Il contenitore di un testo è la prima scatola che non sta nella riga
      // (display diverso da inline): «in ritardo di 3 giorni» dentro la riga della scadenza, lo stato su una riga sua,
      // il riquadro della Riservata. Dentro, tanti triangoli quanti sono i pezzi rossi: lo `span.tri`, oppure il
      // triangolo disegnato da un `::before`, che hanno gli errori dei campi (`p.errore`, in entra.tsx, gruppi.tsx e
      // bacheca.tsx, e nella segreteria) e, nella segreteria, il numero dei «Non in regola» (`.numeri b.bad`, TSc).
      const isRed = (el: Element | null) => !!el && getComputedStyle(el).color === red
      const container = (el: Element) => {
        let at: Element = el
        // Un numero in grassetto su una riga sua (`.numeri b`, a blocco) fa parte del riquadro che lo contiene.
        const inRow = (node: Element) =>
          ['inline', 'contents'].includes(getComputedStyle(node).display) || node.matches('b, strong')
        while (at.parentElement && inRow(at)) at = at.parentElement
        return at
      }
      // Il triangolo del `::before` è largo e alto 0, coi lati trasparenti e la base piena, come lo `span.tri`: la
      // freccia dei gruppi e la spunta dei filtri hanno misure vere, e non contano.
      const transparent = 'rgba(0, 0, 0, 0)'
      const drawnTriangle = (el: Element) => {
        const before = getComputedStyle(el, '::before')
        return (
          before.content !== 'none' &&
          before.display !== 'none' &&
          parseFloat(before.width) === 0 &&
          parseFloat(before.height) === 0 &&
          before.borderLeftColor === transparent &&
          before.borderRightColor === transparent &&
          before.borderBottomStyle === 'solid' &&
          parseFloat(before.borderBottomWidth) > 0
        )
      }
      const runs = new Map<Element, Set<Element>>()
      for (const el of visible.filter((candidate) => ownText(candidate) && isRed(candidate))) {
        const box = container(el)
        // Il pezzo rosso è il più largo che resta rosso dentro il contenitore: «<span class="bad"> · <b>3</b>…» è uno.
        let top = el
        while (top !== box && top.parentElement && isRed(top.parentElement)) top = top.parentElement
        runs.set(box, (runs.get(box) ?? new Set()).add(top))
      }
      const redAlone: string[] = []
      for (const [box, pieces] of runs) {
        const signs =
          [...box.querySelectorAll('.tri')].filter(shown).length +
          [box, ...box.querySelectorAll('*')].filter((el) => shown(el) && drawnTriangle(el)).length
        if (signs < pieces.size) redAlone.push(`${name(box)}: ${pieces.size} rossi, ${signs} triangoli`)
      }

      return { filled, colored, nested, boxedLists, sections, index, redAlone }
    },
    { touchable: TOUCHABLE, rows, fillRoles: FILL_ROLES },
  )
}
