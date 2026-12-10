// Il foglio di stile della vetrina (TSa, ADR 0005): si legge anche sui telefoni di qualche anno fa e non chiede niente
// ad altri siti. Si prova il file com'è: `vite build` copia `public/` così com'è in `dist/`.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

const STATIC = fileURLToPath(new URL('../public/static/', import.meta.url))
const FONTS_DIR = `${STATIC}caratteri/`
const FONTS_URL = '/static/caratteri/'
const source = readFileSync(`${STATIC}style.css`, 'utf8')

/** Il foglio senza i commenti, dove il perché delle scelte può nominare ciò che il foglio non usa. */
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** …e senza il contenuto delle stringhe, perché un `&` o una parola dentro `content: '…'` non sono CSS. */
const withoutStrings = (css: string) => css.replace(/'[^'\n]*'|"[^"\n]*"/g, "''")
const css = withoutComments(source)
const bare = withoutStrings(css)

/**
 * Le scritture che un telefono di qualche anno fa non capisce, con la prima versione che le capisce (MDN
 * browser-compat-data). Un colore che il browser non capisce lascia la pagina senza colori; una regola o un blocco che
 * non capisce li salta interi.
 */
const TOO_NEW: [RegExp, string][] = [
  [/(?<![\w-])(oklch|oklab|lab|lch)\(/, 'colori OKLCH e Lab: Safari 15.4, Chrome 111'],
  [/(?<![\w-])color-mix\(/, 'color-mix(): Safari 16.2, Chrome 111'],
  [/(?<![\w-])linear\(/, 'la curva linear(): Safari 17.2, Chrome 113'],
  [/@property\b/, '@property: Safari 16.4, Firefox 128'],
  [/@starting-style\b/, '@starting-style: Safari 17.5, Chrome 117'],
  [/@layer\b/, '@layer: Safari 15.4, Chrome 99'],
  [/@container\b/, '@container: Safari 16, Chrome 105'],
  [/:has\(/, ':has(): Safari 15.4, Chrome 105'],
  [/&/, 'le regole annidate: Safari 16.5, Chrome 112'],
]

/** Le regole una dentro l'altra, anche senza `&`: dentro una regola di stile c'è un'altra graffa aperta. */
function nestedRules(text: string): string[] {
  const found: string[] = []
  const open: string[] = []
  let prelude = ''
  for (const char of text) {
    if (char === '{') {
      const head = prelude.trim()
      const parent = open.at(-1)
      if (parent !== undefined && !parent.startsWith('@')) found.push(`${parent} { ${head} {`)
      open.push(head)
      prelude = ''
    } else if (char === '}') {
      open.pop()
      prelude = ''
    } else if (char === ';') {
      prelude = ''
    } else {
      prelude += char
    }
  }
  return found
}

type FontFace = { family: string; files: string[]; display: string | null; block: string }

function fontFaces(text: string): FontFace[] {
  return [...text.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, block = '']) => ({
    family: /font-family:\s*['"]?([^'";]+)['"]?\s*;/.exec(block)?.[1]?.trim() ?? '',
    files: [...block.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(([, url = '']) => url),
    display: /font-display:\s*([\w-]+)/.exec(block)?.[1] ?? null,
    block,
  }))
}

describe('il foglio di stile', () => {
  test('fuori dai commenti non usa le scritture che i telefoni di qualche anno fa non capiscono', () => {
    expect(TOO_NEW.filter(([pattern]) => pattern.test(bare)).map(([, why]) => why)).toEqual([])
    expect(nestedRules(bare)).toEqual([])
  })

  test('la prova vede le scritture troppo nuove e le regole annidate, e lascia stare i commenti e le stringhe', () => {
    const sample = (text: string) => withoutStrings(withoutComments(text))
    const caught = (text: string) => TOO_NEW.filter(([pattern]) => pattern.test(sample(text))).map(([, why]) => why)
    expect(caught('a { color: oklch(0.3 0.02 50); }')).toEqual(['colori OKLCH e Lab: Safari 15.4, Chrome 111'])
    expect(caught('a { color: color-mix(in srgb, red 40%, white); }')).toEqual(['color-mix(): Safari 16.2, Chrome 111'])
    expect(caught('a { transition: transform 1s linear(0, 1); }')).toEqual([
      'la curva linear(): Safari 17.2, Chrome 113',
    ])
    expect(caught('.a:has(.b) { color: red; }')).toEqual([':has(): Safari 15.4, Chrome 105'])
    expect(caught('/* niente oklch() né color-mix() */ a { background: linear-gradient(red, blue); }')).toEqual([])
    expect(caught("a::after { content: '& oklch(' }")).toEqual([])
    expect(nestedRules(sample('.a { color: red; .b { color: blue; } }'))).toEqual(['.a { .b {'])
    expect(nestedRules(sample('@media (min-width: 36rem) { .a { color: red; } }'))).toEqual([])
  })

  test('chiede file solo al sito stesso: niente @import e niente indirizzi di altri siti', () => {
    expect(/@import\b/.test(bare)).toBe(false)
    const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(([, url = '']) => url)
    expect(urls.filter((url) => !url.startsWith('/static/'))).toEqual([])
  })
})

type Rule = { selector: string; body: string }

/** Le regole «piatte» del foglio: dentro un `@media` o un `@keyframes` conta il blocco più interno, col suo selettore. */
function rulesOf(text: string): Rule[] {
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
    selector: selector.replace(/\s+/g, ' ').trim(),
    body,
  }))
}

/** Margini, riempimenti e distanze fra gli elementi, anche nelle forme brevi e coi negativi. */
const SPACING_PROPERTY = /(?<![\w-])((?:margin|padding)(?:-[a-z]+)*|(?:row-|column-)?gap)\s*:\s*([^;}]+)/g

/** Le misure in pixel dei margini, dei riempimenti e delle distanze, per proprietà. */
function spacings(text: string): { property: string; value: string; px: number[] }[] {
  return [...text.matchAll(SPACING_PROPERTY)].map(([, property = '', value = '']) => ({
    property,
    value: value.trim(),
    px: [...value.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map(([, n = '0']) => Math.abs(Number(n))),
  }))
}

const RULES = rulesOf(css)
/** Il corpo di tutte le regole che hanno quel selettore, intero (anche in una lista di selettori). */
const bodyOf = (selector: string) =>
  RULES.filter((rule) => rule.selector.split(',').some((part) => part.trim() === selector))
    .map((rule) => rule.body)
    .join('\n')

describe('le misure di casa (TSb)', () => {
  test('margini, riempimenti e distanze non usano 6, 10 né 14 px: stanno su 4, 8, 12 o 16', () => {
    const offScale = spacings(css)
      .filter(({ px }) => px.some((n) => n === 6 || n === 10 || n === 14))
      .map(({ property, value }) => `${property}: ${value}`)
    expect(offScale).toEqual([])
  })

  test('la prova vede 6, 10 e 14 px nelle forme brevi, nei negativi e nelle distanze, e lascia stare il resto', () => {
    const offScale = (text: string) =>
      spacings(withoutComments(text))
        .filter(({ px }) => px.some((n) => n === 6 || n === 10 || n === 14))
        .map(({ property }) => property)
    expect(offScale('a { margin: 24px 0 6px; padding: 10px 14px; gap: 2px 10px; row-gap: 14px }')).toEqual([
      'margin',
      'padding',
      'gap',
      'row-gap',
    ])
    expect(offScale('a { margin: -14px -16px 12px; padding-left: 6px; column-gap: 6px; margin-block: 10px }')).toEqual([
      'margin',
      'padding-left',
      'column-gap',
      'margin-block',
    ])
    expect(
      offScale('a { margin: 8px 0 12px; padding: 4px 16px; gap: 8px 12px; height: 6px; font-size: 14px }'),
    ).toEqual([])
  })

  test('nessun testo sotto i 13 px', () => {
    const sizes = [...css.matchAll(/(?<![\w-])font-size:\s*(\d+(?:\.\d+)?)px/g)].map(([, n = '0']) => Number(n))
    expect(sizes.length).toBeGreaterThan(0)
    expect(sizes.filter((n) => n < 13)).toEqual([])
  })
})

/**
 * Le regole che usano il colore attenuato (`--muted-foreground`, 5,66:1 sulla carta): solo ciò che si può non leggere.
 * Una regola nuova che lo usa fa fallire la prova finché non la si aggiunge qui, con il perché. Ciò che fa decidere
 * (date, gruppi, stati, quantità, etichette dei gruppi di righe) è a inchiostro.
 */
const MUTED_ALLOWED: Record<string, string> = {
  '.sub': 'il sottotitolo sotto il titolo della pagina: una spiegazione che si può non leggere',
  '.piccolo': 'le versioni e «aggiornato il…» in fondo a una sezione o a una pagina',
  'dl.dati dt': 'i nomi dei dati (l’etichetta, che dice cosa c’è scritto sotto o accanto)',
  "button.btn[aria-disabled='true']": 'il tasto spento, «Un attimo…»: non si preme, e lo dice anche il tratteggio',
  'nav.barra a': 'le voci non scelte della barra in basso: la voce scelta è a inchiostro, in grassetto e col segno',
  'h3 > a.voce':
    'la riga sotto il titolo di una riga che si apre (TSe): dice che il titolo è un link, e non si legge; il titolo resta a inchiostro',
}

describe('il colore attenuato (TSb)', () => {
  test('lo usano solo le regole dell’elenco, ognuna col suo perché', () => {
    const using = RULES.filter((rule) => rule.body.includes('var(--muted-foreground)')).map((rule) => rule.selector)
    expect(using.sort()).toEqual(Object.keys(MUTED_ALLOWED).sort())
    for (const [selector, why] of Object.entries(MUTED_ALLOWED)) expect(why.length, selector).toBeGreaterThan(10)
  })

  test('chi decide cosa leggere è a inchiostro: `.small` e `.gruppo` non usano il colore attenuato', () => {
    expect(bodyOf('.small')).toMatch(/color:\s*var\(--foreground\)/)
    expect(bodyOf('.gruppo')).toMatch(/color:\s*var\(--foreground\)/)
    expect(bodyOf('.piccolo')).toMatch(/color:\s*var\(--muted-foreground\)/)
  })

  test('il colore attenuato ha un nome solo e nessuna regola lo scrive a mano', () => {
    expect(css.match(/var\(--terra-chiara\)/g)).toHaveLength(1)
    expect(css.match(/#725c4e/gi)).toHaveLength(1)
  })
})

describe('le regole del contratto fra le pagine e il foglio (TSb)', () => {
  test('ci sono le classi righe, sezione, indice, torna, momento, discreto e sola', () => {
    for (const name of ['righe', 'sezione', 'indice', 'torna', 'momento', 'discreto', 'sola']) {
      expect(
        RULES.some((rule) => new RegExp(`\\.${name}(?![\\w-])`).test(rule.selector)),
        name,
      ).toBe(true)
    }
  })

  test('gli elenchi senza scatola hanno il filo da 1 px fra le righe, e il titolo della sezione quello da 2 px sopra', () => {
    expect(bodyOf('ul.elenco.righe > li + li')).toMatch(/border-top:\s*1px solid var\(--filo\)/)
    expect(bodyOf('main > h2')).toMatch(/border-top:\s*2px solid var\(--border\)/)
    expect(bodyOf('.righe')).not.toMatch(/border|background|box-shadow/)
  })

  test('il filo da 2 px apre anche la `section` senza scatola, e mai quella che è una scheda', () => {
    expect(bodyOf('main > section:not(.card) > h2')).toMatch(/border-top:\s*2px solid var\(--border\)/)
    expect(RULES.some((rule) => /main > section > h2|main section/.test(rule.selector))).toBe(false)
  })

  test('due link di fila negli elenchi senza scatola stanno a 16 px, col filo in mezzo, e le aree da toccare non si sfiorano', () => {
    expect(bodyOf('.righe > a.voce + a.voce')).toMatch(/margin-top:\s*16px/)
    expect(bodyOf('.righe > a.voce + a.voce::before')).toMatch(/border-top:\s*1px solid var\(--filo\)/)
  })

  test('fra due testate vicine e fra la testata e il suo contenuto ci sono almeno 8 px, anche mentre il contenuto scende', () => {
    // Fra due gruppi: 4 + filo da 2 + 4. Dentro un gruppo aperto: 12 meno i 4 px di discesa.
    expect(bodyOf('details.sezione')).toMatch(/padding:\s*4px 0/)
    expect(bodyOf('details.sezione[open] > summary')).toMatch(/margin-bottom:\s*12px/)
  })

  test('«Cerca» è di carta nella Home e pieno nella pagina Cerca', () => {
    expect(bodyOf('.cerca-riga .btn.mini')).not.toMatch(/background/)
    expect(bodyOf('form.cerca.sola .cerca-riga .btn.mini')).toMatch(/background:\s*var\(--primary\)/)
  })

  test('il gruppo che si apre: niente scatola, fili da 2 px, testata da 44 px, freccia che gira in 150 ms', () => {
    expect(bodyOf('details.sezione')).toMatch(/border-top:\s*2px solid/)
    expect(bodyOf('details.sezione')).not.toMatch(/(^|[^-])border:|background|box-shadow|border-radius/)
    expect(bodyOf('details.sezione:last-of-type')).toMatch(/border-bottom:\s*2px solid/)
    expect(bodyOf('details.sezione > summary')).toMatch(/min-height:\s*44px/)
    expect(bodyOf('details.sezione > summary::before')).toMatch(/transition:\s*transform var\(--durata-passaggio\)/)
    expect(bodyOf('details.sezione > summary')).toMatch(/list-style:\s*none/)
    expect(bodyOf('details.sezione > summary::-webkit-details-marker')).toMatch(/display:\s*none/)
    expect(bodyOf('details.sezione > summary .testa')).toMatch(/margin:\s*0\b/)
    // TSe, scelta del titolare del 2/12: il numero accanto al titolo è nel carattere del testo, con lo zero tondo; prima
    // era in DM Mono, che ha lo zero col taglio. Le etichette in maiuscolo e i numeri grandi restano in DM Mono.
    expect(bodyOf('details.sezione > summary .conto')).toMatch(/font-family:\s*var\(--font-sans\)/)
    expect(bodyOf('details.sezione > summary .conto')).toMatch(/font-variant-numeric:\s*tabular-nums/)
    expect(bodyOf('details.sezione > summary .conto')).toMatch(/white-space:\s*nowrap/)
    expect(bodyOf('.gruppo')).toMatch(/font-family:\s*var\(--font-mono\)/)
    expect(bodyOf('.numeri b')).toMatch(/font-family:\s*var\(--font-mono\)/)
    expect(css).toMatch(/--durata-passaggio:\s*150ms/)
  })

  test('TSe: aria dopo le righe di stato, la riga sottile sotto i titoli che si aprono, l’ultima novità a 15 px', () => {
    // Il primo cantiere stava a 0 px da «Obiettivo: almeno l'80%», «Segue:» a 0 px da «Passata da 2 giorni».
    expect(bodyOf('details.sezione > p.stato + .righe')).toMatch(/margin-top:\s*16px/)
    expect(bodyOf('.riga p.stato + p')).toMatch(/margin-top:\s*8px/)
    expect(bodyOf('.riga + p')).toMatch(/margin-top:\s*8px/)
    // Il titolo resta in grassetto (`.voce`, 700) e da toccare; la riga sotto è di 1 px, staccata 4 px, attenuata.
    expect(bodyOf('.voce')).toMatch(/font-weight:\s*700/)
    expect(bodyOf('h3 > a.voce')).toMatch(/text-decoration-thickness:\s*1px/)
    expect(bodyOf('h3 > a.voce')).toMatch(/text-underline-offset:\s*4px/)
    expect(bodyOf('h3 > a.voce')).toMatch(/text-decoration-color:\s*var\(--muted-foreground\)/)
    expect(bodyOf('h3 > a.voce')).not.toMatch(/font-weight|(^|[^-])color:/)
    expect(bodyOf('.card .novita')).toMatch(/font-size:\s*15px/)
  })

  test('TSe, dalla revisione: i titoletti delle scadenze sono titoli con l’aspetto di prima; 8 px sotto l’obiettivo degli impegni; col testo grande il nome sopra il valore', () => {
    // Le righe delle scadenze hanno il titolo h4, sotto un titoletto h3: lo stesso aspetto dei titoli delle altre righe.
    expect(bodyOf('h4')).toBe(bodyOf('h3'))
    expect(bodyOf('.riga h4')).toBe(bodyOf('.riga h3'))
    // Un titoletto che è un h3 non prende l'interlinea dei titoli (1,3), ma quella del testo, come quando era un p.
    expect(bodyOf('.gruppo')).toMatch(/line-height:\s*inherit/)
    // «La scheda di un impegno da scrivere…» stava a 0 px da «Obiettivo: almeno l'80%» (col sì del titolare).
    expect(bodyOf('details.sezione > p.stato + p')).toMatch(/margin-top:\s*8px/)
    // Col testo grande il valore di «Prossimo passo» restava largo pochi pixel, una lettera per riga (col sì del titolare).
    const zoom = /@media \(max-width: 239px\)\s*\{([\s\S]*?)\n\}/g
    const blocks = [...css.matchAll(zoom)].map(([, block = '']) => block).join('\n')
    expect(blocks).toMatch(/dl\.dati,\s*dl\.dati\.fisso\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\);\s*gap:\s*0;/)
    expect(blocks).toMatch(/dl\.dati dd\s*\{\s*overflow-wrap:\s*break-word;/)
    expect(blocks).toMatch(/dl\.dati dd \+ dt\s*\{\s*margin-top:\s*8px;/)
  })

  test('aprendo, il contenuto scende di 4 px e l’altezza non si anima; col movimento ridotto si apre di colpo', () => {
    expect(css).toMatch(/--distanza-apre:\s*4px/)
    expect(bodyOf('details.sezione[open] > :not(summary)')).toMatch(/animation:\s*apre var\(--durata-passaggio\)/)
    // Scende con `top`: con `transform` un'area da 44 px risultava di 43,9999 mentre scendeva.
    expect(bodyOf('details.sezione[open] > :not(summary)')).toMatch(/position:\s*relative/)
    expect(css).toMatch(/@keyframes apre\s*\{\s*from\s*\{\s*top:/)
    expect(/@keyframes apre\s*\{([\s\S]*?)\n\}/.exec(css)?.[1]).not.toContain('transform')
    expect(css).not.toMatch(/transition:[^;]*\b(height|max-height)\b/)
    expect(css).not.toMatch(/animation:[^;]*\b(height|max-height)\b/)
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css.trim())?.[1] ?? ''
    expect(reduced).toMatch(/--distanza-apre:\s*0px/)
    expect(reduced).toMatch(/details\.sezione\[open\] > :not\(summary\)\s*\{\s*animation:\s*none/)
    expect(reduced).toMatch(/details\.sezione > summary::before[^{]*\{\s*transition:\s*none/)
  })

  test('l’indice e «Torna all’indice» hanno aree da 44 px, e si salta anche a un gruppo o a un indice con un po’ d’aria', () => {
    expect(bodyOf('nav.salti a')).toMatch(/min-height:\s*44px/)
    // Due colonne al più, e ognuna larga 7 rem almeno: col testo al 200% l'indice diventa una colonna sola.
    expect(bodyOf('nav.salti.indice ol')).toMatch(/columns:\s*2 7rem/)
    expect(bodyOf('a.torna')).toMatch(/min-height:\s*44px/)
    expect(bodyOf('a.torna > span')).toMatch(/margin-right:\s*4px/)
    const margin = RULES.find((rule) => rule.selector.split(',').some((part) => part.trim() === 'details[id]'))
    expect(margin?.selector.replace(/\s+/g, '')).toBe('h2[id],details[id],nav[id]')
    expect(margin?.body).toMatch(/scroll-margin-top:\s*16px/)
  })

  test('«Esci» è di solo testo: niente contorno, ombra né fondo, la parola sottolineata in un’area da 44 px', () => {
    const body = bodyOf('.btn.discreto')
    expect(body).toMatch(/border:\s*0/)
    expect(body).toMatch(/box-shadow:\s*none/)
    expect(body).toMatch(/background:\s*transparent/)
    expect(body).toMatch(/text-decoration:\s*underline/)
    expect(body).toMatch(/min-height:\s*44px/)
    expect(bodyOf('.btn.discreto:hover')).toMatch(/transform:\s*none/)
  })

  test('il rosso ha il suo triangolo: accanto a un testo, e nel riquadro che chiede di agire', () => {
    expect(bodyOf('.bad:not(.stato) > .tri')).toMatch(/margin-right:\s*8px/)
    const card = bodyOf('.numeri .card.allerta')
    expect(card).toMatch(/color:\s*var\(--destructive\)/)
    expect(card).toMatch(/font-weight:\s*700/)
    expect(bodyOf('.numeri .card.allerta .tri')).toMatch(/display:\s*block/)
  })

  test('«Questa pagina non c’è» sta al centro, senza scatola', () => {
    expect(bodyOf('.momento')).toMatch(/text-align:\s*center/)
    expect(bodyOf('.momento')).not.toMatch(/border|background|box-shadow/)
  })

  test('allo zoom vero la voce scelta della barra è sottolineata (3 px, scostata di 3 px) e la barretta non c’è', () => {
    const zoom = /@media \(max-width: 239px\)\s*\{([\s\S]*?)\n\}/g
    const blocks = [...css.matchAll(zoom)].map(([, block = '']) => block).join('\n')
    expect(blocks).toMatch(/nav\.barra a\.on::before\s*\{\s*display:\s*none/)
    expect(blocks).toMatch(
      /nav\.barra a\.on\s*\{\s*text-decoration:\s*underline;\s*text-decoration-thickness:\s*3px;\s*text-underline-offset:\s*3px/,
    )
  })

  test('«Le altre N delibere» ha la freccia dei gruppi e non il triangolo del browser: gira in 150 ms e, col movimento ridotto, sta ferma', () => {
    const summary = bodyOf('details.altre > summary')
    expect(summary).toMatch(/list-style:\s*none/)
    expect(summary).toMatch(/display:\s*block/)
    expect(summary).toMatch(/position:\s*relative/)
    // Lo spazio per la freccia, a sinistra, nella stessa colonna dei gruppi; restano l'altezza e il filo da 2 px.
    expect(summary).toMatch(/padding:\s*12px 0 12px 32px/)
    expect(summary).toMatch(/min-height:\s*44px/)
    expect(summary).toMatch(/border-top:\s*2px solid/)
    expect(summary).toMatch(/font-size:\s*15px/)
    expect(summary).toMatch(/font-weight:\s*600/)
    expect(bodyOf('details.altre[open] > summary')).toMatch(/border-bottom:\s*1px solid var\(--filo\)/)
    expect(bodyOf('details.altre > summary::-webkit-details-marker')).toMatch(/display:\s*none/)
    const arrow = bodyOf('details.altre > summary::before')
    expect(arrow).toMatch(/content:\s*''/)
    expect(arrow).toMatch(/transform:\s*rotate\(-45deg\)/)
    expect(arrow).toMatch(/transition:\s*transform var\(--durata-passaggio\)/)
    expect(bodyOf('details.altre[open] > summary::before')).toMatch(/transform:\s*rotate\(45deg\)/)
    // L'angolo è lo stesso dei gruppi: stessa misura e stessi bordi.
    for (const property of ['width', 'height', 'border-right', 'border-bottom']) {
      const same = new RegExp(`${property}:\\s*([^;]+);`)
      expect(same.exec(arrow)?.[1], property).toBe(same.exec(bodyOf('details.sezione > summary::before'))?.[1])
    }
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css.trim())?.[1] ?? ''
    expect(reduced).toMatch(/details\.altre > summary::before\s*\{\s*transition:\s*none/)
  })

  test('i quattro numeri dei soci vanno due per riga sotto i 30 rem, e i tre in cima alla Riservata restano tre in fila', () => {
    const narrow = /@media \(max-width: 479px\)\s*\{\s*details\.sezione \.numeri\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(narrow).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/)
    // Sotto i 240 px (zoom al 200%) una colonna sola, come prima; viene dopo, e vince.
    const zoom = /@media \(max-width: 239px\)\s*\{\s*details\.sezione \.numeri\s*\{([^}]*)\}/.exec(css)
    expect(zoom?.[1]).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/)
    expect(css.indexOf('max-width: 239px) {\n  details.sezione .numeri')).toBeGreaterThan(
      css.indexOf('max-width: 479px) {\n  details.sezione .numeri'),
    )
    // Le due regole stanno solo dentro il gruppo: quella fuori dai gruppi resta con le colonne che si adattano (tre).
    expect(bodyOf('.numeri')).toMatch(/grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(100%, 5rem\), 1fr\)\)/)
    expect(
      RULES.filter(
        (rule) => rule.selector.split(',').some((part) => part.trim() === '.numeri') && /repeat\(2/.test(rule.body),
      ),
    ).toEqual([])
  })

  test('il tasto in fondo alla scheda di un impegno sta a 24 px dall’ultima parte; quelli dei moduli restano a 12', () => {
    expect(bodyOf('main > .tasto-e-link')).toMatch(/margin-top:\s*24px/)
    expect(bodyOf('.tasto-e-link')).toMatch(/margin-top:\s*12px/)
  })

  // TSb (30/11): con «Proponi un impegno» in cima al gruppo, fra il tasto (7 px sotto) e il titolo della prima riga
  // (l'elenco comincia senza spazio sopra) c'erano 7 px, e la definizione di fatto ne vuole 8 fra due cose da toccare.
  test('un elenco subito dopo un tasto comincia 16 px più sotto, così il tasto non tocca il titolo della prima riga', () => {
    expect(bodyOf('.btn')).toMatch(/margin:\s*12px 0 7px/)
    expect(bodyOf('.righe')).toMatch(/margin:\s*0 0 12px/)
    expect(bodyOf('.btn + .righe')).toMatch(/margin-top:\s*16px/)
  })

  test('il marchio sta su una riga e, allo zoom al 200%, si fa più piccolo per starci intero', () => {
    expect(bodyOf('.marchio')).toMatch(/white-space:\s*nowrap/)
    expect(bodyOf('.marchio .small')).toMatch(/white-space:\s*nowrap/)
    const zoom = /@media \(max-width: 239px\)\s*\{([\s\S]*?)\n\}/g
    const blocks = [...css.matchAll(zoom)].map(([, block = '']) => block).join('\n')
    expect(blocks).toMatch(/\.marchio\s*\{\s*font-size:\s*17px/)
    expect(blocks).toMatch(/\.marchio \.small\s*\{\s*letter-spacing:\s*0\.04em/)
    // Il marchio è tondo: nessuna regola gli permette di andare a capo.
    expect(RULES.filter((rule) => /\.marchio/.test(rule.selector) && /white-space:\s*normal/.test(rule.body))).toEqual(
      [],
    )
  })

  // TSb (30/11): il designer aveva visto 8 px sotto il titolo delle pagine d'entrata e 12 nelle altre; misurato sulle 28
  // pagine vere, era 8 ovunque (la differenza veniva da ciò che segue il titolo). Lo spazio resta uguale per tutte:
  // nessuna regola lo cambia per una pagina sola.
  test('il titolo ha 8 px sotto su ogni pagina, comprese quelle d’entrata', () => {
    expect(bodyOf('h1')).toMatch(/margin:\s*24px 0 8px/)
    const below = (body: string) => {
      const own = /margin-bottom:\s*([^;]+)/.exec(body)?.[1]
      if (own) return own.trim()
      const all = /(?:^|[;\s])margin:\s*([^;]+)/.exec(body)?.[1]
      if (!all) return null
      const values = all.trim().split(/\s+/)
      return values.length < 3 ? values[0] : values[2]
    }
    const titles = RULES.filter((rule) =>
      rule.selector.split(',').some((part) => /(^|[\s>])h1(\.[\w-]+)?$/.test(part.trim())),
    )
    expect(titles.length).toBeGreaterThan(1)
    for (const rule of titles) {
      const value = below(rule.body)
      if (value !== null) expect(value, rule.selector).toBe('8px')
    }
  })
})

describe('i caratteri', () => {
  const faces = fontFaces(css)
  const shipped = readdirSync(FONTS_DIR)

  test('sono i tre dello stile di casa, ognuno in un file WOFF2 solo, ospitato nel sito', () => {
    expect(faces.map((face) => face.family).sort()).toEqual(['DM Mono', 'Figtree', 'Young Serif'])
    for (const face of faces) {
      expect(face.files, face.family).toHaveLength(1)
      expect(face.files[0], face.family).toMatch(new RegExp(`^${FONTS_URL}[a-z0-9-]+\\.woff2$`))
      expect(face.block, face.family).toMatch(/format\(\s*['"]woff2['"]\s*\)/)
    }
  })

  test('mentre arrivano, il testo si legge già con i caratteri del telefono', () => {
    expect(faces.map((face) => [face.family, face.display])).toEqual(faces.map((face) => [face.family, 'swap']))
  })

  test('ogni file dichiarato c’è, e nella cartella non ci sono caratteri che nessuno usa', () => {
    const declared = faces.flatMap((face) => face.files).map((url) => url.slice(FONTS_URL.length))
    const files = shipped.filter((name) => name.endsWith('.woff2'))
    expect(declared.sort()).toEqual(files.sort())
  })

  test('accanto a ogni carattere c’è il testo della sua licenza, la SIL Open Font License 1.1', () => {
    for (const file of shipped.filter((name) => name.endsWith('.woff2'))) {
      const license = `${file.replace(/-latin-.*$/, '')}-OFL.txt`
      expect(shipped, file).toContain(license)
      const text = readFileSync(`${FONTS_DIR}${license}`, 'utf8')
      expect(text, license).toMatch(/^Copyright \d{4} /)
      expect(text, license).toContain('SIL OPEN FONT LICENSE Version 1.1')
    }
  })
})
