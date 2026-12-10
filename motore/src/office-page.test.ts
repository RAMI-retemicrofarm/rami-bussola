import { MEMBER_STATUSES, statusLabel } from '@bussola/condiviso'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { UNKNOWN_BEFORE } from './access-log.ts'
import { OFFICE_CALLS } from './office-api.ts'
import { OFFICE_PAGE_WORDS, officePageHtml } from './office-page.ts'

const html = officePageHtml()
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '')
const script = scripts[0] ?? ''
const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? ''
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '')

/** Le proprietà del primo blocco `:root` di un foglio, coi loro valori. */
const rootTokens = (sheet: string): Map<string, string> => {
  const block = /:root\s*\{([^}]*)\}/.exec(withoutComments(sheet))?.[1] ?? ''
  return new Map(
    [...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]),
  )
}

describe('officePageHtml', () => {
  it('è un documento intero, in italiano', () => {
    expect(html.startsWith('<!doctype html>\n<html lang="it">')).toBe(true)
    expect(html.trimEnd().endsWith('</html>')).toBe(true)
  })

  it('la fascia «Solo segretario…» sta nell’header con la testata: niente testo fuori dai landmark', () => {
    // Fra <body> e <main> c'è solo l'header: chi si muove fra i landmark incontra anche la fascia (regola «region»).
    const top = /<body>\n([\s\S]*?)\n<main id="main">/.exec(html)?.[1] ?? ''
    expect(top).toMatch(/^<header>[\s\S]*<\/header>$/)
    expect(top.match(/<header\b/g)).toHaveLength(1)
    expect(top).toContain('Solo segretario, segreteria part-time e tesoriere</div></header>')
    // Il marchio resta il primo elemento: il Tab delle prove riparte da lì.
    expect(top).toMatch(/^<header><div class="testata"><p class="marchio">/)
  })

  it('arriva con lo scheletro, prima dei dati', () => {
    expect(html).toContain('Sto aprendo la segreteria…')
  })

  it('la freccia degli elenchi chiusi è decorativa: il lettore di schermo legge solo «Iscrizioni al Raduno: 3»', () => {
    expect(html).toContain('details.altre summary::before { content: "›" / "";')
  })

  it('ha un solo script, scritto per il browser, che si legge senza errori', () => {
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(scripts).toHaveLength(1)
    // Solo la sintassi: `new Function` lo legge senza eseguirlo.
    expect(() => new Function(script)).not.toThrow()
  })

  it('non carica niente da fuori: niente link, src o indirizzi http', () => {
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/<link\b|\bsrc=|@import|url\(/)
  })

  it('ha i colori, le forme e il movimento della vetrina: i nomi e i valori del suo :root (TSc)', () => {
    const page = rootTokens(css)
    const site = rootTokens(readFileSync(new URL('../../sito/public/static/style.css', import.meta.url), 'utf8'))
    expect(page.size).toBeGreaterThan(30)
    // Il carattere no: la vetrina mette davanti Figtree, che vive nel sito, e la pagina gira dentro Google.
    expect(page.get('--font-sans')).toBe(site.get('--font-sans')?.replace("'Figtree', ", ''))
    for (const [name, value] of page) if (name !== '--font-sans') expect([name, value]).toEqual([name, site.get(name)])
    // Della vetrina mancano solo i suoi due caratteri e l'altezza della barra in basso; l'ordine in cui la vetrina le
    // scrive non conta. Da TSd la pagina ha anche l'apertura dei gruppi (`--distanza-apre`).
    expect([...site.keys()].filter((name) => !page.has(name)).sort()).toEqual(
      ['--bar', '--font-display', '--font-mono'].sort(),
    )
  })

  it('non ha i colori di prima, né colori scritti fuori dal :root, né oklch() o color-mix() (TSc)', () => {
    const rules = withoutComments(css).replace(/:root\s*\{[^}]*\}/, '')
    expect(rules.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([])
    // Né colori scritti con le funzioni o a parole: restano currentColor, transparent e, coi colori forzati, i colori di
    // sistema (Canvas, CanvasText).
    expect(rules.match(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|color)\(/gi) ?? []).toEqual([])
    expect(
      rules.match(
        /(?<![\w-])(?:white|black|red|green|blue|gray|grey|yellow|orange|purple|brown|pink|silver|gold|navy|teal|maroon|olive|lime|aqua|fuchsia|beige|tan|wheat)(?![\w-])/gi,
      ) ?? [],
    ).toEqual([])
    expect(css).not.toMatch(
      /#(fbf7ee|fffdf8|2a2620|5e564a|2d4a36|e2eee1|2d6a3e|85550a|f6ebd3|a3321f|f7e3dd|d9cfba|8a7f6a|1d5fa8|6b4408)\b/i,
    )
    // Nemmeno nei commenti: il criterio vuole che nel foglio non restino (dal collaudo di TSc).
    expect(css).not.toMatch(/oklch\(|color-mix\(/i)
  })

  it('chiama solo le funzioni del contratto, tutte, e ogni chiamata ha il suo failure handler', () => {
    const called = new Set([...script.matchAll(/\bcall\("(\w+)"/g)].map((match) => match[1]))
    expect([...called].sort()).toEqual([...OFFICE_CALLS].sort())
    expect(script.match(/google\.script\.run/g)).toHaveLength(1)
    expect(script).toContain('.withFailureHandler(')
  })

  it('non usa alert, confirm né prompt', () => {
    expect(script).not.toMatch(/\b(alert|confirm|prompt)\(/)
  })

  it('scrive gli stati con le stesse parole delle regole delle quote', () => {
    for (const status of MEMBER_STATUSES) {
      const label = statusLabel(status, 2026).replace('2027', '')
      expect(script).toContain(`"${label}`)
    }
  })

  it('ricorda il «Chi sei?» sul dispositivo con la sua chiave, sempre dentro un try', () => {
    expect(script).toContain('"bussola.segreteria.chiSei"')
    const uses = script.match(/localStorage\./g) ?? []
    const guarded = script.match(/try \{ (return )?localStorage\./g) ?? []
    expect(uses.length).toBeGreaterThan(0)
    expect(guarded).toHaveLength(uses.length)
  })
})

// Le parole della pagina sono funzioni pure, senza DOM: si leggono dal loro blocco e si provano una per una.
type Words = {
  accessChangeText: (change: { when: string; who: string; cells: string; before: string; after: string }) => string
  sharingWarning: (checkedOn: string, today: string) => string
  revokeAdvice: (finding: { where: string; account: string }) => string
  emptySearchText: (query: string, filterLabel: string) => string
  outcomeLine: (result: {
    payment: { memberNumber: string; validYear: number }
    memberName: string
    pending: boolean
    status: string | null
  }) => [string, string, string]
  noAccessText: (email: string) => string
  EMPTY: Record<'toMatch' | 'toCheck' | 'pending' | 'cash' | 'deadlines' | 'health', string>
  lastRecordingLine: (last: { id: string; on: string; daysAgo: number } | null) => [string, string, string]
  renewalsLine: (r: { percent: number } | null, label: string) => [string, string, string]
  deadlineLine: (d: {
    lateByDays?: number | null
    overdueByDays?: number | null
    daysLeft: number
  }) => [string, string, string]
  lateDeadlines: (
    deadlines: { id: string; lateByDays?: number | null; overdueByDays?: number | null; daysLeft: number }[],
  ) => unknown[]
  toMatchText: (item: unknown) => string
  cashTotalText: (cash: { payments: unknown[]; total: number }) => string
  pendingCountText: (n: number) => string
  toMatchCountText: (n: number) => string
  registerText: (r: { savedOn: string }) => string
  registerWarning: (r: { savedOn: string; failedOn: string; error: string }) => string
  cleanupWarning: (c: { problems: string[] }) => string
  publicationWarning: (p: { pendingSince: string; error: string }) => string
  healthMark: (status: string) => [string, string]
  importedText: (r: { added: number; matched: number; ignored: number; alreadyPasted: number }) => string
  commitmentsToWriteText: (n?: number | null) => string
  setAsideCountText: (kind: 'raduno' | 'notDues', n: number) => string
  setAsideText: (item: { line: unknown; why: string }, withWhy: boolean) => string
  notDuesDoneText: (line: unknown, reason: string) => string
  setAsideNoteText: (kind: 'raduno' | 'notDues') => string
  bankSummaryText: (
    bank: { lines: number; outflows: number; lastDate: string; raduno: unknown[]; notDues: unknown[] },
    matched: number,
  ) => string
  linkSentText: (email: string) => string
  noEmailLinkText: (firstName: string) => string
  linksRetiredText: (name: string) => string
  RETIRE_WARNING: string
  LINK_UNSURE: string
  COPY_BY_HAND: string
  bouncedCountText: (n: number, stale: boolean) => string
  bounceReasonText: (status: string) => string
  bounceAction: (status: string) => [string, string, string, boolean]
  bouncedDayText: (day: string, today: string) => string
  bouncedDetailsText: (mail: { day: string; status: string }, today: string) => string
  atText: (stamp: string, today: string) => string
  bouncedToFix: (b: Bounced | null | undefined) => unknown[]
  bouncedOrder: (mails: Bounced['mails']) => Bounced['mails']
  bouncedHintText: (b: Bounced) => string
  bouncedFixedText: (mail: Bounced['mails'][number]) => [string, string, string]
  bouncedNoMemberText: (mail: Bounced['mails'][number]) => [string, string, string, string]
  bouncedCheckedText: (b: Bounced, today: string) => string
  bouncedWarning: (b: Bounced, today: string) => [string, string, string] | null
  takenTitleText: (c: Taken) => string
  takenPersonLine: (role: string, p: TakenPerson | null, required: boolean) => [string, string, string] | null
  takenLines: (c: Taken) => [string, string, string][]
}
/** Un impegno preso come lo dà il motore (office-api.ts, TakenCommitment). */
type TakenPerson = { number: string; name: string; leftOn: string }
type Taken = { id: string; title: string; assignee: TakenPerson | null; substitute: TakenPerson | null }
/** Le mail tornate indietro come le dà il motore (office-api.ts, OfficeBounces). */
type Bounced = {
  checkedAt: string
  failedAt: string
  stale: boolean
  capped: boolean
  mails: {
    day: string
    status: string
    members: { number: string; corrected: boolean; noEmail?: boolean }[]
    noAddress?: boolean
  }[]
}
const words = new Function(
  `"use strict"\n${OFFICE_PAGE_WORDS}\nreturn { accessChangeText, sharingWarning, revokeAdvice, emptySearchText, outcomeLine, noAccessText, EMPTY, lastRecordingLine, renewalsLine, deadlineLine, lateDeadlines, toMatchText, cashTotalText, pendingCountText, toMatchCountText, registerText, registerWarning, cleanupWarning, publicationWarning, healthMark, importedText, commitmentsToWriteText, setAsideCountText, setAsideText, notDuesDoneText, setAsideNoteText, bankSummaryText, linkSentText, noEmailLinkText, linksRetiredText, RETIRE_WARNING, LINK_UNSURE, COPY_BY_HAND, bouncedCountText, bounceReasonText, bounceAction, bouncedDayText, bouncedDetailsText, atText, bouncedToFix, bouncedOrder, bouncedHintText, bouncedFixedText, bouncedNoMemberText, bouncedCheckedText, bouncedWarning, takenTitleText, takenPersonLine, takenLines }`,
)() as Words

describe('le parole della pagina', () => {
  it('sono dentro lo script della pagina', () => {
    expect(script).toContain(OFFICE_PAGE_WORDS)
  })

  const change = {
    when: '26/10/2026 16:40',
    who: 'segreteria@example.org',
    cells: 'A4:F4',
    before: '',
    after: 'Ugo Bassi · condiviso@example.org',
  }

  it('un cambio di «Accessi» è una frase sola, con la riga e chi l’ha fatto', () => {
    expect(words.accessChangeText(change)).toBe(
      "26/10 alle 16:40 la riga 4 di «Accessi» è cambiata: ora «Ugo Bassi · condiviso@example.org». L'ha fatto segreteria@example.org.",
    )
  })

  it('più righe insieme: «le righe 4–5»; svuotate: «ora vuote»', () => {
    expect(words.accessChangeText({ ...change, cells: 'A4:F5', after: '' })).toBe(
      "26/10 alle 16:40 le righe 4–5 di «Accessi» sono cambiate: ora vuote. L'ha fatto segreteria@example.org.",
    )
  })

  it('più celle svuotate insieme: dice chi c’era, quando il registro lo sa', () => {
    const before = 'Ugo Bassi · ugo@example.org · tesoriere · sì · sì · sì'
    expect(words.accessChangeText({ ...change, before, after: '' })).toBe(
      "26/10 alle 16:40 la riga 4 di «Accessi» è cambiata: prima «Ugo Bassi · ugo@example.org · tesoriere · sì · sì · sì», ora vuota. L'ha fatto segreteria@example.org.",
    )
    expect(words.accessChangeText({ ...change, cells: 'A4:F5', before, after: '' })).toContain(
      'le righe 4–5 di «Accessi» sono cambiate: prima «Ugo Bassi · ugo@example.org · tesoriere · sì · sì · sì», ora vuote.',
    )
  })

  it('una cella sola ha anche il valore di prima, e vuota si dice', () => {
    expect(words.accessChangeText({ ...change, cells: 'D5', before: 'sì', after: 'no' })).toBe(
      "26/10 alle 16:40 la riga 5 di «Accessi» è cambiata: prima «sì», ora «no». L'ha fatto segreteria@example.org.",
    )
    expect(words.accessChangeText({ ...change, cells: 'B7', before: '', after: 'x@example.org' })).toContain(
      'prima vuota, ora «x@example.org»',
    )
  })

  // Una mail incollata sopra un'altra, quando il motore non ricordava «Accessi» com'era: «prima vuota» sarebbe falso.
  it('il prima che il registro non sa non si dice: né «prima vuota» né «prima «non si sa»»', () => {
    const pasted = { ...change, cells: 'B7', before: UNKNOWN_BEFORE, after: 'x@example.org' }
    expect(words.accessChangeText(pasted)).toBe(
      "26/10 alle 16:40 la riga 7 di «Accessi» è cambiata: ora «x@example.org». L'ha fatto segreteria@example.org.",
    )
    expect(words.accessChangeText({ ...change, cells: 'A4:F5', before: UNKNOWN_BEFORE, after: '' })).toContain(
      'le righe 4–5 di «Accessi» sono cambiate: ora vuote.',
    )
  })

  it('celle che non si leggono e chi non è noto restano dette come sono', () => {
    expect(words.accessChangeText({ ...change, when: 'ieri', cells: 'A:A', who: 'non noto' })).toBe(
      "ieri le celle A:A di «Accessi» sono cambiate: ora «Ugo Bassi · condiviso@example.org». Non si sa chi l'ha fatto.",
    )
  })

  it('il controllo delle condivisioni: avviso oltre due giorni, o se non ha mai girato', () => {
    expect(words.sharingWarning('2026-11-03', '2026-11-05')).toBe('')
    expect(words.sharingWarning('2026-11-02', '2026-11-05')).toBe(
      'Il controllo delle condivisioni non gira dal 02/11/2026: avvisa chi cura la Bussola.',
    )
    expect(words.sharingWarning('2026-10-30', '2026-11-02')).toContain('dal 30/10/2026')
    expect(words.sharingWarning('', '2026-11-05')).toBe(
      'Il controllo delle condivisioni non ha ancora girato: avvisa chi cura la Bussola.',
    )
  })

  it('cosa fare di una condivisione fuori dall’elenco, col posto giusto', () => {
    expect(words.revokeAdvice({ where: 'il Foglio soci', account: 'qualcuno@example.org' })).toBe(
      "Togli l'accesso dal Foglio soci, oppure aggiungi la persona in «Accessi».",
    )
    expect(words.revokeAdvice({ where: 'la cartella «Bussola»', account: 'q@example.org' })).toContain(
      'dalla cartella «Bussola»,',
    )
    expect(words.revokeAdvice({ where: 'il Foglio soci', account: 'chiunque abbia il link' })).toBe(
      "Togli l'accesso dal Foglio soci.",
    )
  })

  it('la ricerca vuota dice il filtro acceso, e come uscirne', () => {
    expect(words.emptySearchText('Zanetti', '')).toBe('Nessun socio con «Zanetti».')
    expect(words.emptySearchText(' neri ', 'Da rinnovare')).toBe(
      'Nessun socio con «neri» fra quelli «Da rinnovare». Tocca «Tutti» per cercare fra tutti.',
    )
    expect(words.emptySearchText('', 'In regola')).toBe('Nessun socio in questo elenco.')
  })

  it('la conferma dice «in regola» solo se il socio lo è', () => {
    const recorded = (status: string | null, validYear = 2026) => ({
      payment: { memberNumber: '5', validYear },
      memberName: 'Anna Esposito',
      pending: false,
      status,
    })
    expect(words.outcomeLine(recorded('inGoodStanding'))).toEqual([
      'Registrato. Anna Esposito è in regola per il 2026.',
      'ok',
      'dot pieno',
    ])
    expect(words.outcomeLine(recorded('paidAhead', 2027))[0]).toBe('Registrato. Anna Esposito è in regola per il 2027.')
    expect(words.outcomeLine(recorded('left'))[0]).toBe(
      'Registrato per il 2026. Lo stato di Anna Esposito è «Receduto».',
    )
    expect(words.outcomeLine(recorded('dueForRenewal'))[0]).toBe(
      'Registrato per il 2026. Lo stato di Anna Esposito è «Da rinnovare».',
    )
    expect(words.outcomeLine(recorded('notInGoodStanding'))[0]).toBe(
      'Registrato per il 2026. Lo stato di Anna Esposito è «Non in regola».',
    )
    expect(words.outcomeLine({ ...recorded('left'), pending: true })[0]).toBe(
      'Registrato. Il pagamento è in attesa del tesoriere: conta quando lo conferma.',
    )
    expect(words.outcomeLine({ ...recorded(null), payment: { memberNumber: '', validYear: 2026 } })[0]).toBe(
      'Registrato senza socio: va in «Da abbinare».',
    )
  })

  it('«Non hai accesso» dice l’account in uso, se c’è', () => {
    expect(words.noAccessText('curioso@example.org')).toBe(
      "Stai usando l'account curioso@example.org. Entra con quello della segreteria: se il telefono ne ha più di uno, esci da Google e rientra con quello giusto. Se è già quello giusto, scrivi a chi cura la Bussola.",
    )
    expect(words.noAccessText('')).toBe(
      "Entra con l'account della segreteria: se il telefono ne ha più di uno, esci da Google e rientra con quello giusto. Se è già quello giusto, scrivi a chi cura la Bussola.",
    )
  })
})

describe('le parole delle mail tornate indietro (T11a)', () => {
  const today = '2026-11-23'
  const bounced = (changes: Partial<Bounced> = {}): Bounced => ({
    checkedAt: '23/11/2026 10:10',
    failedAt: '',
    stale: false,
    capped: false,
    mails: [],
    ...changes,
  })

  it('«Mail tornate indietro: 3», e a zero una frase, che a controllo fermo non promette niente', () => {
    expect(words.bouncedCountText(3, false)).toBe('Mail tornate indietro: 3')
    expect(words.bouncedCountText(0, false)).toBe('Nessuna mail tornata indietro negli ultimi 7 giorni.')
    expect(words.bouncedCountText(0, true)).toBe("Nessuna mail tornata indietro all'ultimo controllo.")
  })

  it('cosa fare per ogni motivo: si corregge solo l’indirizzo che non esiste, con la casella che non riceve si scrive al socio', () => {
    const correct = ["Correggi l'indirizzo in «Soci».", 'bad', 'tri', true]
    const write = ["L'indirizzo esiste: scrivi al socio su WhatsApp.", 'warn', 'tri', false]
    const check = ["Controlla l'indirizzo in «Soci»; se è giusto, scrivi al socio su WhatsApp.", 'warn', 'tri', false]
    expect(['5.1.1', '5.1.10', '5.2.2', '5.2.1', '5.4.4', '5.7.1', ''].map(words.bounceAction)).toEqual([
      correct,
      correct,
      write,
      write,
      check,
      check,
      check,
    ])
  })

  it('il codice del rimbalzo a parole; senza codice, o con un codice che non comincia per 5, niente', () => {
    expect(
      ['5.1.1', '5.1.10', '5.2.2', '5.2.1', '5.4.4', '5.7.1', '5.3.0', '', '4.2.2', '5.1'].map(words.bounceReasonText),
    ).toEqual([
      "l'indirizzo non esiste",
      "l'indirizzo non esiste",
      'la casella è piena',
      'la casella non riceve',
      'il dominio non risponde',
      'rifiutata da chi riceve',
      'non consegnata',
      '',
      '',
      '',
    ])
  })

  it('il giorno e l’ora a parole: oggi, ieri, il 20/11', () => {
    expect(['2026-11-23', '2026-11-22', '2026-11-20'].map((day) => words.bouncedDayText(day, today))).toEqual([
      'oggi',
      'ieri',
      'il 20/11',
    ])
    expect(words.bouncedDetailsText({ day: '2026-11-22', status: '5.2.2' }, today)).toBe(
      'Tornata ieri · la casella è piena',
    )
    expect(words.bouncedDetailsText({ day: '2026-11-20', status: '' }, today)).toBe('Tornata il 20/11')
    expect(words.atText('23/11/2026 10:40', today)).toBe('oggi alle 10:40')
    expect(words.atText('22/11/2026 23:40', today)).toBe('il 22/11 alle 23:40')
  })

  const toFix = { day: '2026-11-21', status: '5.1.1', members: [{ number: '2', corrected: false }] }
  const toWrite = { day: '2026-11-22', status: '5.2.2', members: [{ number: '16', corrected: false }] }
  const stranger = { day: today, status: '5.1.1', members: [] }
  const fixed = { day: today, status: '5.1.1', members: [{ number: '9', corrected: true }] }

  it('da correggere solo le mail tornate di un socio che non ha l’indirizzo giusto e in «Soci» ha ancora quello', () => {
    expect(words.bouncedToFix(bounced({ mails: [stranger, fixed, toWrite, toFix] }))).toEqual([toFix])
    expect(words.bouncedToFix(undefined)).toEqual([])
  })

  const unknown = { day: today, status: '', members: [], noAddress: true }

  it('in cima quelle da correggere, poi quelle da guardare, poi di nessun socio, in fondo le corrette', () => {
    expect(words.bouncedOrder([stranger, unknown, fixed, toWrite, toFix])).toEqual([
      toFix,
      unknown,
      toWrite,
      stranger,
      fixed,
    ])
  })

  it('corretta: con un indirizzo nuovo «Indirizzo già corretto»; con la cella svuotata, niente da fare', () => {
    expect(words.bouncedFixedText(fixed)).toEqual(['Indirizzo già corretto', 'ok', 'dot pieno'])
    const emptied = { ...fixed, members: [{ number: '9', corrected: true, noEmail: true }] }
    expect(words.bouncedFixedText(emptied)).toEqual(['Indirizzo tolto da «Soci»', 'muto', 'linea'])
  })

  it('di nessun socio: l’indirizzo che non è in «Soci» non chiede niente, quello che non si riconosce sì', () => {
    expect(words.bouncedNoMemberText(stranger)).toEqual([
      'Indirizzo che non è in «Soci»',
      'Non serve fare niente.',
      '',
      '',
    ])
    expect(words.bouncedNoMemberText(unknown)).toEqual([
      'Indirizzo non riconosciuto',
      "Guardala nella posta della segreteria: se era di un socio, correggi l'indirizzo in «Soci».",
      'warn',
      'tri',
    ])
  })

  it('l’aiuto sotto l’elenco: il nome si tocca, e che la riga cambia da sola solo se c’è un indirizzo da guardare', () => {
    expect(words.bouncedHintText(bounced({ mails: [toWrite, toFix] }))).toBe(
      "Tocca il nome per aprire la scheda. Quando l'indirizzo è corretto, la riga lo segnala da sola.",
    )
    expect(words.bouncedHintText(bounced({ mails: [toWrite, fixed] }))).toBe('Tocca il nome per aprire la scheda.')
    expect(words.bouncedHintText(bounced({ mails: [stranger, fixed] }))).toBe('')
  })

  it('sotto l’elenco l’ultimo controllo riuscito, e se l’elenco può non essere intero', () => {
    expect(words.bouncedCheckedText(bounced(), today)).toBe('Ultimo controllo: oggi alle 10:10.')
    expect(words.bouncedCheckedText(bounced({ capped: true }), today)).toBe(
      "Ultimo controllo: oggi alle 10:10. Le mail tornate sono così tante che l'elenco può non essere intero.",
    )
    expect(words.bouncedCheckedText(bounced({ failedAt: '23/11/2026 10:25' }), today)).toBe(
      'Ultimo controllo riuscito: oggi alle 10:10.',
    )
    expect(words.bouncedCheckedText(bounced({ checkedAt: '' }), today)).toBe('')
  })

  it('l’avviso: il controllo non riuscito, il controllo fermo; niente se va', () => {
    expect(words.bouncedWarning(bounced(), today)).toBeNull()
    expect(words.bouncedWarning(bounced({ failedAt: '23/11/2026 10:25' }), today)).toEqual([
      "Il controllo di oggi alle 10:25 non è riuscito: riprova da solo fra un'ora.",
      'warn',
      'tri',
    ])
    expect(words.bouncedWarning(bounced({ failedAt: '23/11/2026 10:25', checkedAt: '' }), today)?.[0]).toBe(
      "Il controllo non è ancora riuscito: riprova da solo fra un'ora.",
    )
    expect(words.bouncedWarning(bounced({ stale: true, checkedAt: '22/11/2026 23:40' }), today)?.[0]).toBe(
      'Il controllo delle mail tornate indietro è fermo da più di tre ore. Avvisa chi cura la Bussola.',
    )
  })
})

describe('le parole degli impegni presi (T10)', () => {
  const sara = { number: '34', name: 'Sara Carli', leftOn: '' }
  const taken = (changes: Partial<Taken> = {}): Taken => ({
    id: 'IMP-0007',
    title: 'Banco dei semi agli scambi',
    assignee: sara,
    substitute: null,
    ...changes,
  })

  it('il titolo e l’id; senza titolo l’id', () => {
    expect(words.takenTitleText(taken())).toBe('Banco dei semi agli scambi · IMP-0007')
    expect(words.takenTitleText(taken({ title: '' }))).toBe('IMP-0007')
  })

  it('l’incaricato col nome da «Soci» e il numero; il sostituto solo se c’è', () => {
    expect(words.takenLines(taken())).toEqual([['Incaricato: Sara Carli (n. 34)', '', '']])
    expect(words.takenLines(taken({ substitute: { number: '56', name: 'Marco Bellini', leftOn: '' } }))).toEqual([
      ['Incaricato: Sara Carli (n. 34)', '', ''],
      ['Sostituto: Marco Bellini (n. 56)', '', ''],
    ])
  })

  it('il numero che non è in «Soci», la cella vuota e il nome al posto del numero, col segno da guardare', () => {
    expect(words.takenPersonLine('Incaricato', { number: '34', name: '', leftOn: '' }, true)).toEqual([
      'Incaricato: n. 34, che non è in «Soci»',
      'warn',
      'tri',
    ])
    expect(words.takenPersonLine('Incaricato', null, true)).toEqual([
      'Incaricato: non ancora scritto in «Impegni»',
      'warn',
      'tri',
    ])
    expect(words.takenPersonLine('Sostituto', null, false)).toBeNull()
    expect(words.takenPersonLine('Sostituto', { number: '', name: '', leftOn: '' }, false)).toEqual([
      'Sostituto: in «Impegni» va il numero socio, non il nome',
      'warn',
      'tri',
    ])
  })

  it('il socio receduto: il nome e, accanto, quando', () => {
    expect(
      words.takenPersonLine('Incaricato', { number: '5', name: 'Anna Esposito', leftOn: '2026-06-30' }, true),
    ).toEqual(['Incaricato: Anna Esposito (n. 5), receduto il 30/06/2026', '', ''])
  })
})

describe('le parole di «Oggi» e di Pagamenti', () => {
  it('gli impegni da scrivere, in una riga; senza la scheda «Impegni» niente', () => {
    expect(words.commitmentsToWriteText(2)).toBe('Impegni da scrivere: 2')
    expect(words.commitmentsToWriteText(0)).toBe('Impegni da scrivere: 0')
    expect(words.commitmentsToWriteText(null)).toBe('')
  })

  it('le pagine vuote dicono le frasi del criterio', () => {
    expect(words.EMPTY.toMatch).toBe('Niente da abbinare: banca e registro tornano.')
    expect(words.EMPTY.toCheck).toBe('Niente da controllare.')
    expect(words.EMPTY.pending).toBe('Nessun pagamento in attesa del tesoriere.')
    expect(words.toMatchCountText(0)).toBe('Niente da abbinare: banca e registro tornano.')
    expect(words.pendingCountText(0)).toBe('Nessun pagamento in attesa del tesoriere.')
    expect(words.cashTotalText({ payments: [], total: 0 })).toBe('Nessun contante da consegnare.')
  })

  it('l’ultima registrazione: verde entro 7 giorni, rossa e a parole oltre', () => {
    expect(words.lastRecordingLine({ id: 'P-2026-0007', on: '2026-10-30', daysAgo: 6 })).toEqual([
      'Ultima registrazione: P-2026-0007 del 30/10/2026, 6 giorni fa.',
      'ok',
      'dot pieno',
    ])
    expect(words.lastRecordingLine({ id: 'P-2026-0007', on: '2026-11-05', daysAgo: 0 })[0]).toContain(', oggi.')
    expect(words.lastRecordingLine({ id: 'P-2026-0007', on: '2026-11-04', daysAgo: 1 })[0]).toContain(', ieri.')
    expect(words.lastRecordingLine({ id: 'P-2026-0007', on: '2026-10-29', daysAgo: 7 })[1]).toBe('ok')
    expect(words.lastRecordingLine({ id: 'P-2026-0007', on: '2026-10-28', daysAgo: 8 })).toEqual([
      "Nessuna registrazione da 8 giorni: l'ultima è P-2026-0007 del 28/10/2026.",
      'bad',
      'tri',
    ])
    expect(words.lastRecordingLine(null)).toEqual(['Nessun pagamento registrato finora.', 'warn', 'dot'])
  })

  it('i rinnovi: verdi oltre il 92%, se no gialli', () => {
    const label = 'Rinnovi 2027: 150 su 260 (58%) · bersaglio: oltre il 92% al 31/3'
    expect(words.renewalsLine({ percent: 58 }, label)).toEqual([label, 'warn', 'dot'])
    expect(words.renewalsLine({ percent: 93 }, label)[1]).toBe('ok')
    expect(words.renewalsLine({ percent: 92 }, label)[1]).toBe('warn')
  })

  it('una scadenza: in ritardo in rosso e a parole; una misura passata in giallo; le prossime a giorni', () => {
    expect(words.deadlineLine({ lateByDays: 3, overdueByDays: null, daysLeft: -3 })).toEqual([
      'In ritardo di 3 giorni',
      'bad',
      'tri',
    ])
    expect(words.deadlineLine({ lateByDays: 1, overdueByDays: null, daysLeft: -1 })[0]).toBe('In ritardo di 1 giorno')
    expect(words.deadlineLine({ lateByDays: null, overdueByDays: 5, daysLeft: -5 })).toEqual([
      'Passata da 5 giorni',
      'warn',
      'dot',
    ])
    expect(words.deadlineLine({ lateByDays: null, overdueByDays: null, daysLeft: 0 })[0]).toBe('Oggi')
    expect(words.deadlineLine({ lateByDays: null, overdueByDays: null, daysLeft: 1 })[0]).toBe('Domani')
    expect(words.deadlineLine({ lateByDays: null, overdueByDays: null, daysLeft: 12 })).toEqual([
      'Fra 12 giorni',
      'muto',
      'dot',
    ])
  })

  // `google.script.run` non consegna le proprietà a null: il 13–15/11/2026 la pagina vera ha scritto «In ritardo di
  // undefined giorni» su una scadenza a venire, e «1 da guardare» senza motivo.
  it('una scadenza come la consegna Google, senza le proprietà a null: mai «undefined»', () => {
    expect(words.deadlineLine({ daysLeft: 12 })).toEqual(['Fra 12 giorni', 'muto', 'dot'])
    expect(words.deadlineLine({ daysLeft: 0 })[0]).toBe('Oggi')
    expect(words.deadlineLine({ lateByDays: 3, daysLeft: -3 })).toEqual(['In ritardo di 3 giorni', 'bad', 'tri'])
    expect(words.deadlineLine({ overdueByDays: 5, daysLeft: -5 })).toEqual(['Passata da 5 giorni', 'warn', 'dot'])
  })

  it('in ritardo sono solo le scadenze col ritardo scritto: una proprietà che manca non conta', () => {
    const late = { id: 'SCA-1', lateByDays: 2, daysLeft: -2 }
    expect(
      words.lateDeadlines([{ id: 'SCA-2', daysLeft: 12 }, late, { id: 'SCA-3', overdueByDays: 4, daysLeft: -4 }]),
    ).toEqual([late])
    expect(words.lateDeadlines([{ id: 'SCA-4', lateByDays: null, daysLeft: 3 }])).toEqual([])
    // Zero giorni non è «manca»: il confronto è con null e undefined, non col falso.
    expect(words.lateDeadlines([{ id: 'SCA-5', lateByDays: 0, daysLeft: 0 }])).toHaveLength(1)
  })

  it('le voci di «Da abbinare», in una frase', () => {
    expect(
      words.toMatchText({
        kind: 'bankWithoutPayment',
        line: { date: '2026-11-02', amount: 30, reason: 'quota Verdi', reference: 'TRN 90210' },
        memberNumber: null,
      }),
    ).toBe('In banca il 02/11/2026: 30 €, «quota Verdi», rif. TRN 90210. Nessuna registrazione.')
    expect(
      words.toMatchText({
        kind: 'bankWithoutPayment',
        line: { date: '2026-11-02', amount: 30, reason: 'socio n. 9', reference: '' },
        memberNumber: '9',
      }),
    ).toBe('In banca il 02/11/2026: 30 €, «socio n. 9». Nessuna registrazione · nella causale: socio n. 9.')
    expect(
      words.toMatchText({
        kind: 'paymentWithoutBank',
        payment: { id: 'P-2026-0020', amount: 30, date: '2026-09-21' },
        daysAgo: 45,
      }),
    ).toBe("P-2026-0020, 30 € del 21/09/2026: bonifico registrato 45 giorni fa, in banca non c'è.")
    expect(
      words.toMatchText({
        kind: 'paymentWithoutMember',
        payment: { id: 'P-2026-0015', amount: 30, date: '2026-10-25', reference: '0015' },
      }),
    ).toBe('P-2026-0015, 30 € del 25/10/2026: registrato senza socio, rif. 0015.')
  })

  it('i contanti da consegnare col totale, e i conteggi', () => {
    expect(words.cashTotalText({ payments: [1, 2], total: 60 })).toBe('2 pagamenti in contanti da consegnare: 60 €')
    expect(words.cashTotalText({ payments: [1], total: 30.5 })).toBe('1 pagamento in contanti da consegnare: 30,50 €')
    expect(words.pendingCountText(1)).toBe('1 pagamento in attesa del tesoriere')
    expect(words.toMatchCountText(2)).toBe('2 da abbinare')
  })

  it('il libro soci nel Drive: la data, e la copia non riuscita', () => {
    expect(words.registerText({ savedOn: '2026-10-01' })).toBe('Ultimo libro soci nel Drive: 01/10/2026.')
    expect(words.registerText({ savedOn: '' })).toContain('Nessun libro soci nel Drive finora')
    expect(words.registerWarning({ savedOn: '2026-10-01', failedOn: '2026-11-01', error: 'Drive non risponde' })).toBe(
      'La copia del 01/11/2026 non è riuscita: Drive non risponde. Riprova con «Salva nel Drive»; se non va, avvisa chi cura la Bussola.',
    )
    expect(words.registerWarning({ savedOn: '2026-11-05', failedOn: '2026-11-01', error: 'x' })).toBe('')
    expect(words.registerWarning({ savedOn: '', failedOn: '', error: '' })).toBe('')
    expect(words.cleanupWarning({ problems: [] })).toBe('')
    expect(words.cleanupWarning({ problems: ['«Invii»: manca la colonna «mandato il»'] })).toBe(
      'La pulizia non è riuscita dappertutto: riprovo ogni notte. Se dura, avvisa chi cura la Bussola.',
    )
  })

  it('la pubblicazione dei numeri che non riesce si dice finché dura', () => {
    expect(words.publicationWarning({ pendingSince: '', error: '' })).toBe('')
    expect(words.publicationWarning({ pendingSince: '2026-11-05', error: 'KV ha risposto 503' })).toBe(
      'I numeri dei soci non arrivano alla Riservata dal 05/11/2026: riprovo a ogni giro. KV ha risposto 503',
    )
  })

  it('gli stati di «Salute» con colore e forma, e l’esito dell’importazione', () => {
    expect(words.healthMark('a posto')).toEqual(['ok', 'dot pieno'])
    expect(words.healthMark('ferma')).toEqual(['bad', 'tri'])
    expect(words.healthMark('da guardare')).toEqual(['warn', 'dot'])
    expect(words.importedText({ added: 3, matched: 2, ignored: 1, alreadyPasted: 1 })).toBe(
      'Estratto conto importato: 3 righe nuove, 2 abbinate, 1 ignorata, 1 già incollata, scartata.',
    )
    expect(words.importedText({ added: 0, matched: 0, ignored: 0, alreadyPasted: 4 })).toBe(
      'Estratto conto importato: 0 righe nuove, 4 già incollate, scartate.',
    )
  })

  it('la sintesi dell’estratto conto conta anche le iscrizioni al Raduno e le righe che non sono quote', () => {
    const bank = { lines: 4, outflows: 0, lastDate: '2026-11-02', raduno: [], notDues: [] }
    expect(words.bankSummaryText(bank, 3)).toBe('4 righe in «Estratto conto», 3 abbinate. Ultima riga: 02/11/2026.')
    expect(words.bankSummaryText({ ...bank, lines: 12, outflows: 2, raduno: [1, 2, 3], notDues: [1] }, 5)).toBe(
      '12 righe in «Estratto conto», 5 abbinate, 2 uscite, 3 iscrizioni al Raduno, 1 che non è una quota. Ultima riga: 02/11/2026.',
    )
    expect(words.bankSummaryText({ ...bank, lines: 3, raduno: [1], notDues: [1, 2], lastDate: '' }, 0)).toBe(
      '3 righe in «Estratto conto», 0 abbinate, 1 iscrizione al Raduno, 2 che non sono quote.',
    )
    expect(words.bankSummaryText({ ...bank, lines: 0 }, 0)).toBe('Nessuna riga della banca finora.')
  })

  it('le righe che non sono quote: il conteggio con la sua etichetta, una riga per bonifico col motivo, e l’esito', () => {
    expect(words.setAsideCountText('raduno', 3)).toBe('Iscrizioni al Raduno: 3')
    expect(words.setAsideCountText('notDues', 2)).toBe('Non sono quote: 2')
    const line = { index: 6, date: '2026-11-04', amount: 15, reason: 'magliette', reference: '' }
    // La riga del Foglio, con l'intestazione nella riga 1: è la cella da svuotare se il motivo è sbagliato.
    expect(words.setAsideText({ line, why: 'magliette per il banchetto' }, true)).toBe(
      'In banca il 04/11/2026: 15 €, «magliette». Motivo: magliette per il banchetto (riga 7).',
    )
    const raduno = {
      index: 3,
      date: '2026-11-03',
      amount: 45,
      reason: 'raduno rete microfarm 2027 (solo soci)',
      reference: 'CRO 701',
    }
    expect(words.setAsideText({ line: raduno, why: 'Iscrizione al Raduno' }, false)).toBe(
      'In banca il 03/11/2026: 45 €, «raduno rete microfarm 2027 (solo soci)», rif. CRO 701.',
    )
    expect(words.setAsideNoteText('raduno')).toBe(
      'Chi si iscrive al Raduno paga con un bonifico a parte: queste righe non sono quote e non si abbinano. Se una è una quota, registrala con «Registra un pagamento» e lo stesso riferimento; se non ha riferimento, nel Foglio soci apri la scheda «Estratto conto» e correggi la causale: torna fra le quote alla prossima apertura della Bussola.',
    )
    expect(words.setAsideNoteText('notDues')).toBe(
      'Le ha segnate chi registra. Se ti sbagli, nel Foglio soci apri la scheda «Estratto conto» e cancella la cella della colonna «ignorato perché» di quella riga: la riga torna in «Da abbinare» alla prossima apertura della Bussola.',
    )
    expect(words.notDuesDoneText(line, 'magliette')).toBe(
      'La riga del 04/11/2026 da 15 € ora è fra quelle che non sono quote: «magliette».',
    )
  })
})

// T9: i tre tasti dei link personali nella scheda del socio.
describe('i link personali nella pagina', () => {
  it('ha i tre tasti, con le parole del flusso A', () => {
    for (const label of ['"Manda il link"', '"Copia il messaggio per WhatsApp"', '"Ritira i link"'])
      expect(script).toContain(label)
  })

  it('«Manda il link» dice a quale mail è partito; senza mail manda al messaggio per WhatsApp', () => {
    expect(words.linkSentText('lucia.abate@example.org')).toBe('Link mandato a lucia.abate@example.org.')
    expect(words.noEmailLinkText('Ivo')).toBe('Ivo non ha una mail: per il link usa il messaggio per WhatsApp.')
    expect(words.LINK_UNSURE).toBe(
      'Non siamo sicuri che il link sia partito. Riprova: parte un link nuovo, e quello di prima resta valido.',
    )
  })

  it('«Ritira i link» chiede conferma, con ciò che succede, e poi lo dice', () => {
    expect(words.RETIRE_WARNING).toBe('Il socio non entra più finché non riceve un link nuovo.')
    expect(script).toContain('"Sì, ritira i link"')
    expect(script).toContain('"No, torna alla scheda"')
    expect(words.linksRetiredText('Lucia Abate')).toBe(
      'Link di Lucia Abate ritirati: non entra più finché non riceve un link nuovo.',
    )
  })

  it('il messaggio per WhatsApp compare in un campo che si seleziona, con «Copia» che passa a «Copiato» per 2 secondi', () => {
    // L'id ha un suffisso quando i messaggi sono più d'uno, in «Da sentire su WhatsApp» (T5).
    expect(script).toContain('const id = "messaggio-whatsapp" + (o.suffix || "")')
    expect(script).toContain('h("textarea", { id, readonly: true')
    expect(script).toContain('"Copia"')
    expect(script).toContain('"Copiato"')
    expect(script).toMatch(/setTimeout\(\(\) => \{[^}]*"Copia"[^}]*\}, 2000\)/)
    // Se la copia non riesce il testo resta lì, selezionato, e la pagina dice come copiarlo a mano.
    expect(words.COPY_BY_HAND).toBe('Non sono riuscito a copiarlo: tieni premuto sul testo e scegli «Copia».')
    expect(script).toContain('area.select()')
  })

  it('il link in chiaro non si conserva: né sul dispositivo, né nello stato della pagina', () => {
    expect(script).not.toMatch(/sessionStorage|indexedDB|document\.cookie/)
    expect(script).not.toMatch(/state\.\w+ = r\.text/)
  })
})

// T5: «Scrivi ai soci» e «Messaggi». Le parole dei flussi E e F di docs/design/flussi-critici.md, una per una.
type Line = { key: string; text: string; color: string; shape: string }
type Sending = {
  sendKind: string
  ref?: string
  subject?: string
  startedOn: string
  sender: string
  total: number
  sent: number
  state: 'sending' | 'paused' | 'stopped' | 'done'
  pausedBecause: string
  failed?: { number: string; name: string }[]
  whatsApp?: { number: string; name: string; phone: string }[]
}
type WriteWords = {
  SEND_KIND: Record<string, string>
  dShort: (date: string) => string
  dmShort: (date: string) => string
  thousands: (n: number) => string
  people: (n: number) => string
  recipientsText: (kind: string, counts?: { mail: number; whatsApp: number }) => string
  writeAddedText: (kind: string) => string
  isoDate: (text: string) => string
  writeProblem: (
    draft: { sendKind: string; subject: string; body: string; assemblyDate: string },
    today: string,
  ) => { field: string; message: string } | null
  writeTitle: (pv: { count: number; whatsApp: unknown[] }) => string
  firstThreeText: (recipients: { number: string; name: string }[]) => string
  previewLines: (pv: Record<string, unknown>) => Line[]
  sendLabel: (pv: { sendKind: string; count: number; whatsApp: unknown[] }, red: boolean) => string
  sendingLine: (s: Sending) => [string, string, string, string]
  deadlineAfterText: (pv: Record<string, unknown>, s: Sending | null | undefined, today: string) => string
  failedLead: (n: number) => string
  failedRetryText: (n: number) => string
  FAILED_CHECK: string
  sentCountText: (s: Sending) => string
  failedTail: (n: number) => string
  oggiSendingLines: (s: Sending | null | undefined) => [string, string, string][]
  sendingAttention: (s: Sending | null | undefined) => number
  sendingOpen: (s: Sending | null | undefined) => boolean
  whatsAppLeftText: (n: number) => string
  skippedText: (n: number) => string
  markedText: (name: string) => string
  startedText: (s: Sending) => string
  stopText: (s: Sending) => string
  stoppedText: (s: Sending) => string
  channelLine: (c: { person: string }) => [string, string, string]
  substituteText: (c: { person: string; substitute: string }) => string
  missingSheetText: (name: string) => string
  missingAnswerText: (button: string) => string
  ANSWER_HINT: Record<string, string>
  EMPTY_ANSWER: Record<'passTo' | 'how' | 'text', string>
  answerRows: (text: string) => number
}
const write = new Function(
  `"use strict"\n${OFFICE_PAGE_WORDS}\nreturn { SEND_KIND, dShort, dmShort, thousands, people, recipientsText, writeAddedText, isoDate, writeProblem, writeTitle, firstThreeText, previewLines, sendLabel, sendingLine, deadlineAfterText, failedLead, failedRetryText, FAILED_CHECK, sentCountText, failedTail, oggiSendingLines, sendingAttention, sendingOpen, whatsAppLeftText, skippedText, markedText, startedText, stopText, stoppedText, channelLine, substituteText, missingSheetText, missingAnswerText, ANSWER_HINT, EMPTY_ANSWER, answerRows }`,
)() as WriteWords

/** Un'anteprima come la consegna Google: le proprietà a null non arrivano. */
const preview = (change: Record<string, unknown> = {}) => ({
  kind: 'preview',
  sendKind: 'reminder',
  count: 41,
  recipients: [],
  subject: 'Rinnova la tua quota di RAMI',
  sample: 'Ciao Anna,',
  whatsApp: [],
  missingIban: false,
  check: 'c1',
  ...change,
})
const sending = (change: Partial<Sending> = {}): Sending => ({
  sendKind: 'reminder',
  ref: '2026',
  subject: 'Rinnova la tua quota di RAMI',
  startedOn: '2026-11-22',
  sender: 'Marco Rossi',
  total: 237,
  sent: 100,
  state: 'sending',
  pausedBecause: '',
  failed: [],
  whatsApp: [],
  ...change,
})

describe('le parole di «Scrivi ai soci»', () => {
  it('le date corte, senza zeri davanti, come la cella «Assemblea del 17/1/2027»; le migliaia col punto', () => {
    expect(write.dShort('2027-01-17')).toBe('17/1/2027')
    expect(write.dmShort('2026-11-08')).toBe('8/11')
    expect(write.dShort('')).toBe('')
    expect(write.thousands(4230)).toBe('4.230')
    expect(write.thousands(162)).toBe('162')
    expect(write.people(1)).toBe('1 persona')
    expect(write.people(41)).toBe('41 persone')
  })

  it('ogni tipo dice a chi va, coi numeri; lo zero a parole; l’apertura col link di ognuno', () => {
    expect(write.recipientsText('reminder', { mail: 41, whatsApp: 6 })).toBe(
      'A chi è da rinnovare: 41 con la mail, 6 senza.',
    )
    expect(write.recipientsText('notice', { mail: 238, whatsApp: 9 })).toBe(
      'A tutti i soci in regola: 238 con la mail, 9 senza.',
    )
    expect(write.recipientsText('message', { mail: 238, whatsApp: 9 })).toBe(
      'A tutti i soci in regola: 238 con la mail, 9 senza.',
    )
    expect(write.recipientsText('opening', { mail: 250, whatsApp: 8 })).toBe(
      'A chi può entrare: 250 con la mail, 8 senza. Ognuno riceve il suo link.',
    )
    expect(write.recipientsText('reminder', { mail: 0, whatsApp: 0 })).toBe('A chi è da rinnovare: nessuno.')
    expect(write.recipientsText('reminder', undefined)).toBe('A chi è da rinnovare: nessuno.')
    expect(write.recipientsText('reminder', { mail: 0, whatsApp: 3 })).toBe(
      'A chi è da rinnovare: nessuno con la mail, 3 senza.',
    )
    expect(write.recipientsText('reminder', { mail: 5, whatsApp: 0 })).toBe(
      'A chi è da rinnovare: 5 con la mail, nessuno senza.',
    )
    expect(Object.values(write.SEND_KIND)).toEqual([
      'Sollecito della quota',
      "Convocazione dell'Assemblea",
      'Comunicazione ai soci',
      'Apertura della Bussola',
    ])
  })

  it('sotto «Testo», ciò che si aggiunge da solo, per tipo', () => {
    expect(write.writeAddedText('reminder')).toBe(
      'Le mail partono con «Ciao [nome],» in testa. Sotto il tuo testo mettiamo noi «Come pagare», con importo, IBAN e causale, e la firma. Non scriverli.',
    )
    expect(write.writeAddedText('notice')).toBe(
      'Le mail partono con «Ciao [nome],» in testa e con la firma in fondo. Non scriverli.',
    )
    expect(write.writeAddedText('message')).toBe(write.writeAddedText('notice'))
    expect(write.writeAddedText('opening')).toBe(
      'Le mail partono con «Ciao [nome],» in testa. Sotto il tuo testo mettiamo noi il tasto con il link di ciascuno, e la firma. Non scrivere il link.',
    )
  })

  it('il giorno dell’Assemblea dal selettore o scritto a mano «gg/mm/aaaa»', () => {
    expect(write.isoDate('2027-01-17')).toBe('2027-01-17')
    expect(write.isoDate('17/1/2027')).toBe('2027-01-17')
    expect(write.isoDate(' 07/01/2027 ')).toBe('2027-01-07')
    expect(write.isoDate('32/1/2027')).toBe('')
    expect(write.isoDate('17/13/2027')).toBe('')
    expect(write.isoDate('domani')).toBe('')
    expect(write.isoDate('')).toBe('')
  })

  it('gli errori del modulo, nell’ordine dei campi, con i numeri', () => {
    const today = '2026-11-22'
    const ok = { sendKind: 'reminder', subject: 'Oggetto', body: 'Testo', assemblyDate: '' }
    expect(write.writeProblem(ok, today)).toBeNull()
    expect(write.writeProblem({ ...ok, sendKind: '' }, today)).toEqual({
      field: 'sendKind',
      message: 'Scegli a chi scrivere.',
    })
    expect(write.writeProblem({ ...ok, subject: '  ' }, today)).toEqual({
      field: 'subject',
      message: "Scrivi l'oggetto.",
    })
    expect(write.writeProblem({ ...ok, subject: 'x'.repeat(162) }, today)).toEqual({
      field: 'subject',
      message: "L'oggetto è troppo lungo: al massimo 150 caratteri, ora sono 162.",
    })
    expect(write.writeProblem({ ...ok, subject: 'x'.repeat(150) }, today)).toBeNull()
    expect(write.writeProblem({ ...ok, body: '' }, today)).toEqual({
      field: 'body',
      message: 'Scrivi il testo della mail.',
    })
    expect(write.writeProblem({ ...ok, body: 'x'.repeat(4230) }, today)).toEqual({
      field: 'body',
      message: 'Il testo è troppo lungo: al massimo 4.000 caratteri, ora sono 4.230.',
    })
    const notice = { ...ok, sendKind: 'notice' }
    expect(write.writeProblem(notice, today)).toEqual({
      field: 'assemblyDate',
      message: "Scegli il giorno dell'Assemblea.",
    })
    expect(write.writeProblem({ ...notice, assemblyDate: '2026-11-21' }, today)).toEqual({
      field: 'assemblyDate',
      message: 'Scegli un giorno che non sia già passato.',
    })
    expect(write.writeProblem({ ...notice, assemblyDate: '2027-01-17' }, today)).toBeNull()
    // Il giorno conta solo per la convocazione.
    expect(write.writeProblem({ ...ok, assemblyDate: '2020-01-01' }, today)).toBeNull()
  })

  it('il titolo dell’anteprima: «Stai per scrivere a N persone», e senza nessuna mail lo dice', () => {
    expect(write.writeTitle({ count: 41, whatsApp: [] })).toBe('Stai per scrivere a 41 persone')
    expect(write.writeTitle({ count: 1, whatsApp: [] })).toBe('Stai per scrivere a 1 persona')
    expect(write.writeTitle({ count: 0, whatsApp: [{}] })).toBe('Nessuna mail da mandare')
    expect(write.writeTitle({ count: 0, whatsApp: [] })).toBe('Nessuna mail da mandare')
  })

  it('le prime tre persone; con tre o meno, tutte', () => {
    const r = (name: string, number: string) => ({ name, number })
    const four = [r('Anna Bellini', '2'), r('Chiara Leone', '9'), r('Elio Mancini', '10'), r('Rita Santoro', '18')]
    expect(write.firstThreeText(four)).toBe('Le prime tre: Anna Bellini, Chiara Leone, Elio Mancini.')
    expect(write.firstThreeText(four.slice(0, 3))).toBe('A chi scrivi: Anna Bellini, Chiara Leone e Elio Mancini.')
    expect(write.firstThreeText(four.slice(0, 1))).toBe('A chi scrivi: Anna Bellini.')
    expect(write.firstThreeText([])).toBe('')
  })

  it('«Prima di mandare»: nessuna riga se non c’è niente da dire', () => {
    expect(write.previewLines(preview())).toEqual([])
  })

  it('«Prima di mandare» della convocazione: il giorno in verde, i 15 giorni in rosso e prima, la scadenza', () => {
    const notice = preview({
      sendKind: 'notice',
      assembly: { date: '2027-01-17', daysLeft: 56, tooSoon: false },
      deadline: { id: 'SCA-0002', what: "Convocazione dell'Assemblea", date: '2026-12-15' },
    })
    expect(write.previewLines(notice)).toEqual([
      { key: 'assembly', text: "L'Assemblea è il 17/1/2027, fra 56 giorni.", color: 'ok', shape: 'dot pieno' },
      {
        key: 'deadline',
        text: "Quando l'ultima mail è partita, la scadenza «Convocazione dell'Assemblea» del 15/12 si segna fatta.",
        color: 'ok',
        shape: 'dot pieno',
      },
    ])
    const soon = write.previewLines({
      ...notice,
      assembly: { date: '2027-01-17', daysLeft: 12, tooSoon: true },
      deadline: undefined,
      whatsApp: [{ number: '15', name: 'Ivo Orlando', phone: '' }],
    })
    expect(soon.map((line) => [line.key, line.color, line.shape])).toEqual([
      ['assembly', 'bad', 'tri'],
      ['deadline', 'warn', 'dot'],
      ['whatsApp', 'warn', 'dot mezzo'],
    ])
    expect(soon[0]?.text).toBe(
      "Mancano solo 12 giorni all'Assemblea (17/1/2027). Lo statuto chiede almeno 15 giorni (art. 7).",
    )
    expect(soon[1]?.text).toBe(
      "Non c'è una scadenza «Convocazione dell'Assemblea» da segnare. Se serve, aggiungila nella scheda «Scadenze» del Foglio «Bussola · contenuti».",
    )
    expect(soon[2]?.text).toBe("1 persona non ha una mail: dopo l'invio la trovi in «Da sentire su WhatsApp».")
    // Un giorno solo, a parole.
    const one = write.previewLines({ ...notice, assembly: { date: '2026-11-23', daysLeft: 1, tooSoon: true } })
    expect(one[0]?.text).toBe(
      "Manca solo 1 giorno all'Assemblea (23/11/2026). Lo statuto chiede almeno 15 giorni (art. 7).",
    )
    // Senza mail la scadenza non si segna fatta: l'anteprima non lo promette.
    const none = write.previewLines({ ...notice, count: 0 })
    expect(none.find((line) => line.key === 'deadline')?.text).toBe(
      "Non parte nessuna mail: la scadenza «Convocazione dell'Assemblea» del 15/12 non si segna fatta.",
    )
  })

  it('«Prima di mandare» del sollecito: l’IBAN che manca e l’invio della settimana in rosso, in cima; la scorta di mail', () => {
    const lines = write.previewLines(
      preview({
        missingIban: true,
        recent: { date: '2026-11-18', count: 237 },
        todayLimit: 90,
        whatsApp: [1, 2, 3, 4, 5, 6].map((n) => ({ number: String(n), name: 'Socio ' + n, phone: '' })),
      }),
    )
    expect(lines.map((line) => [line.key, line.color, line.shape])).toEqual([
      ['iban', 'bad', 'tri'],
      ['recent', 'bad', 'tri'],
      ['limit', 'warn', 'dot mezzo'],
      ['whatsApp', 'warn', 'dot mezzo'],
    ])
    expect(lines.map((line) => line.text)).toEqual([
      "Manca l'IBAN: la mail non dice come pagare. Scrivilo in «Impostazioni della segreteria» e rifai l'anteprima.",
      'Un invio come questo è già partito il 18/11, a 237 persone. Se lo mandi di nuovo, queste persone lo ricevono due volte.',
      'Oggi partono solo 90 mail: Google ne lascia mandare un certo numero al giorno. Le altre partono da sole nei giorni dopo.',
      "6 persone non hanno una mail: dopo l'invio le trovi in «Da sentire su WhatsApp».",
    ])
    // L'IBAN conta solo per il sollecito; l'apertura dice «dei link».
    const opening = write.previewLines(
      preview({ sendKind: 'opening', missingIban: true, recent: { date: '2026-11-18', count: 1 } }),
    )
    expect(opening.map((line) => line.text)).toEqual([
      'Un invio dei link è già partito il 18/11, a 1 persona. Se lo mandi di nuovo, queste persone lo ricevono due volte.',
    ])
  })

  it('i tasti dell’anteprima: «Manda a N persone», i link, lo stesso dopo il rosso, l’elenco per WhatsApp', () => {
    expect(write.sendLabel({ sendKind: 'reminder', count: 41, whatsApp: [] }, false)).toBe('Manda a 41 persone')
    expect(write.sendLabel({ sendKind: 'reminder', count: 1, whatsApp: [] }, false)).toBe('Manda a 1 persona')
    expect(write.sendLabel({ sendKind: 'opening', count: 41, whatsApp: [] }, false)).toBe('Manda i link a 41 persone')
    expect(write.sendLabel({ sendKind: 'reminder', count: 41, whatsApp: [] }, true)).toBe('Manda lo stesso')
    expect(write.sendLabel({ sendKind: 'reminder', count: 0, whatsApp: [{}, {}] }, false)).toBe(
      "Prepara l'elenco per WhatsApp (2)",
    )
    expect(write.sendLabel({ sendKind: 'reminder', count: 0, whatsApp: [{}, {}] }, true)).toBe(
      "Prepara l'elenco per WhatsApp (2)",
    )
    expect(write.sendLabel({ sendKind: 'reminder', count: 0, whatsApp: [] }, false)).toBe('')
  })
})

describe('le parole dell’invio, in «Scrivi ai soci» e in «Oggi»', () => {
  it('l’ultimo invio: in corso, in pausa per le mail o per il sito, fermato, fatto', () => {
    expect(write.sendingLine(sending())).toEqual([
      'In corso',
      'ok',
      'dot pieno',
      '100 di 237 mail mandate. Le altre partono da sole, ogni 10 minuti. Non devi fare niente: puoi chiudere la pagina.',
    ])
    expect(write.sendingLine(sending({ state: 'paused', pausedBecause: 'mailQuota' }))).toEqual([
      'In pausa',
      'warn',
      'dot mezzo',
      '100 di 237 mail mandate. Google non ne lascia mandare altre oggi: ripartono da sole appena può, di solito domani.',
    ])
    expect(
      write.sendingLine(sending({ sendKind: 'opening', state: 'paused', pausedBecause: 'publication', sent: 0 })),
    ).toEqual([
      'In pausa',
      'warn',
      'dot mezzo',
      'Non ho mandato nessun link: il sito dei soci non risponde. Riprovo da solo ogni 10 minuti. Se dura, avvisa chi cura la Bussola.',
    ])
    expect(write.sendingLine(sending({ sendKind: 'opening', state: 'paused', pausedBecause: 'publication' }))[3]).toBe(
      '100 di 237 link mandati. Il sito dei soci non risponde: riprovo da solo ogni 10 minuti. Se dura, avvisa chi cura la Bussola.',
    )
    expect(write.sendingLine(sending({ state: 'stopped' }))).toEqual([
      'Fermato',
      'warn',
      'dot',
      '100 di 237 mail mandate. Le altre non sono partite e non partiranno.',
    ])
    expect(write.sendingLine(sending({ state: 'done', sent: 41, total: 41 }))).toEqual([
      'Fatto. Hai scritto a 41 persone.',
      'ok',
      'dot pieno',
      '',
    ])
    expect(write.sendingLine(sending({ sendKind: 'opening', state: 'done', sent: 1, total: 1 }))[0]).toBe(
      'Fatto. Hai mandato il link a 1 persona.',
    )
    expect(write.sendingLine(sending({ state: 'done', sent: 0, total: 0 }))[0]).toBe('Fatto. Nessuna mail da mandare.')
    // Finito con mail non partite: non è «Fatto.» col cerchio pieno, che vale solo se sono partite tutte.
    const failed = [
      { number: '12', name: 'Anna Bellini' },
      { number: '40', name: 'Rita Santoro' },
    ]
    expect(write.sendingLine(sending({ state: 'done', sent: 2, total: 4, failed }))).toEqual([
      'Finito. Hai scritto a 2 persone su 4.',
      'warn',
      'dot',
      '',
    ])
    expect(write.sendingLine(sending({ sendKind: 'opening', state: 'done', sent: 2, total: 4, failed }))[0]).toBe(
      'Finito. Hai mandato il link a 2 persone su 4.',
    )
    expect(write.sendingLine(sending({ state: 'done', sent: 1, total: 2, failed: failed.slice(0, 1) }))[0]).toBe(
      'Finito. Hai scritto a 1 persona su 2.',
    )
    // Come la consegna Google, senza l'elenco: è «Fatto.».
    expect(write.sendingLine({ ...sending({ state: 'done', sent: 4, total: 4 }), failed: undefined })[0]).toBe(
      'Fatto. Hai scritto a 4 persone.',
    )
    expect(write.startedText(sending())).toBe('Cominciato il 22/11 · da Marco Rossi')
    expect(write.startedText(sending({ sender: '' }))).toBe('Cominciato il 22/11')
  })

  it('dopo la convocazione la scadenza è segnata fatta, o lo sarà con l’ultima mail; senza mail niente', () => {
    const pv = preview({
      sendKind: 'notice',
      deadline: { id: 'SCA-0002', what: "Convocazione dell'Assemblea", date: '2026-12-15' },
    })
    expect(write.deadlineAfterText(pv, sending({ sendKind: 'notice', state: 'done' }), '2026-11-22')).toBe(
      "La scadenza «Convocazione dell'Assemblea» è segnata fatta il 22/11/2026.",
    )
    expect(write.deadlineAfterText(pv, sending({ sendKind: 'notice' }), '2026-11-22')).toBe(
      "La scadenza si segna fatta quando parte l'ultima.",
    )
    expect(write.deadlineAfterText({ ...pv, count: 0 }, sending({ state: 'done' }), '2026-11-22')).toBe('')
    expect(write.deadlineAfterText(preview({ sendKind: 'notice' }), sending({ state: 'done' }), '2026-11-22')).toBe('')
    expect(write.deadlineAfterText(preview(), sending({ state: 'done' }), '2026-11-22')).toBe('')
  })

  it('le mail non partite, e chi resta da sentire su WhatsApp', () => {
    expect(write.failedLead(2)).toBe('2 mail non sono partite')
    expect(write.failedLead(1)).toBe('1 mail non è partita')
    expect(write.failedTail(2)).toBe(
      'Non si riprovano da sole. Controlla la mail nella scheda del socio, poi scrivi su WhatsApp o a mano.',
    )
    expect(write.failedTail(1)).toBe(
      'Non si riprova da sola. Controlla la mail nella scheda del socio, poi scrivi su WhatsApp o a mano.',
    )
    expect(write.whatsAppLeftText(6)).toBe(
      'Queste persone non hanno una mail. Scrivi a ognuna su WhatsApp, poi tocca «Segna come scritto». Restano 6.',
    )
    expect(write.whatsAppLeftText(1)).toBe(
      'Questa persona non ha una mail. Scrivile su WhatsApp, poi tocca «Segna come scritto». Resta 1.',
    )
    expect(write.markedText('Ivo Orlando')).toBe('Fatto: Ivo Orlando non è più in elenco.')
    expect(write.skippedText(2)).toBe(
      "2 persone non la ricevono: dopo la conferma sono uscite dall'elenco (un recesso o una quota pagata).",
    )
    expect(write.skippedText(1)).toBe(
      "1 persona non la riceve: dopo la conferma è uscita dall'elenco (un recesso o una quota pagata).",
    )
  })

  it('le due metà della frase sulle mail non partite: sopra l’elenco «non si riprova», sotto che fare', () => {
    expect(write.failedRetryText(1)).toBe('Non si riprova da sola.')
    expect(write.failedRetryText(2)).toBe('Non si riprovano da sole.')
    expect(write.FAILED_CHECK).toBe('Controlla la mail nella scheda del socio, poi scrivi su WhatsApp o a mano.')
    expect(write.failedTail(2)).toBe(write.failedRetryText(2) + ' ' + write.FAILED_CHECK)
  })

  it('il numero grande dell’ultimo invio: «N di M mail mandate», senza il punto; per l’apertura i link', () => {
    expect(write.sentCountText(sending())).toBe('100 di 237 mail mandate')
    expect(write.sentCountText(sending({ sent: 1, total: 1 }))).toBe('1 di 1 mail mandate')
    expect(write.sentCountText(sending({ sendKind: 'opening', sent: 0, total: 237 }))).toBe('0 di 237 link mandati')
  })

  it('le righe di «Oggi», e quali contano fra le cose da guardare', () => {
    expect(write.oggiSendingLines(null)).toEqual([])
    expect(write.oggiSendingLines(undefined)).toEqual([])
    expect(write.oggiSendingLines(sending())).toEqual([
      [
        'In corso · Sollecito della quota: 100 di 237 mail mandate. Le altre partono da sole, ogni 10 minuti.',
        'ok',
        'dot pieno',
      ],
    ])
    expect(write.oggiSendingLines(sending({ state: 'paused', pausedBecause: 'mailQuota' }))[0]?.[0]).toBe(
      'In pausa · Sollecito della quota: 100 di 237 mail mandate. Google non ne lascia mandare altre oggi: ripartono da sole appena può.',
    )
    expect(
      write.oggiSendingLines(
        sending({ sendKind: 'opening', state: 'paused', pausedBecause: 'publication', sent: 0 }),
      )[0]?.[0],
    ).toBe(
      'In pausa · Apertura della Bussola: 0 di 237 link mandati. Il sito dei soci non risponde: riprovo ogni 10 minuti. Se dura, avvisa chi cura la Bussola.',
    )
    const failed = [
      { number: '12', name: 'Anna Bellini' },
      { number: '40', name: 'Rita Santoro' },
    ]
    const whatsApp = [1, 2, 3, 4, 5, 6].map((n) => ({ number: String(n), name: 'Socio ' + n, phone: '' }))
    const done = sending({ state: 'done', sent: 235, failed, whatsApp })
    expect(write.oggiSendingLines(done)).toEqual([
      ['2 mail non sono partite · Sollecito della quota: Anna Bellini (n. 12), Rita Santoro (n. 40).', 'bad', 'tri'],
      ['6 persone senza mail ancora da sentire su WhatsApp.', 'warn', 'dot'],
    ])
    // Un invio fermato o finito bene non ha riga.
    expect(write.oggiSendingLines(sending({ state: 'stopped' }))).toEqual([])
    expect(write.oggiSendingLines(sending({ state: 'done', sent: 237 }))).toEqual([])
    // In pausa e non partite contano fra le cose da guardare; chi è da sentire su WhatsApp no.
    expect(write.sendingAttention(done)).toBe(1)
    expect(write.sendingAttention(sending({ state: 'paused', pausedBecause: 'mailQuota', failed }))).toBe(2)
    expect(write.sendingAttention(sending())).toBe(0)
    expect(write.sendingAttention(null)).toBe(0)
    // Come la consegna Google, senza gli elenchi: niente da guardare, e nessun errore.
    expect(write.sendingAttention({ ...sending({ state: 'done' }), failed: undefined, whatsApp: undefined })).toBe(0)
  })

  it('un invio è aperto finché ha mail da mandare, mail non partite o persone da sentire', () => {
    expect(write.sendingOpen(null)).toBe(false)
    expect(write.sendingOpen(sending())).toBe(true)
    expect(write.sendingOpen(sending({ state: 'paused' }))).toBe(true)
    expect(write.sendingOpen(sending({ state: 'done' }))).toBe(false)
    expect(write.sendingOpen(sending({ state: 'stopped' }))).toBe(false)
    expect(write.sendingOpen(sending({ state: 'done', whatsApp: [{ number: '1', name: 'A', phone: '' }] }))).toBe(true)
    expect(write.sendingOpen(sending({ state: 'stopped', failed: [{ number: '1', name: 'A' }] }))).toBe(true)
  })

  it('«Ferma l’invio»: cosa resta e cosa no, prima e dopo', () => {
    expect(write.stopText(sending())).toBe(
      "Le 100 mail già partite restano partite. Le altre 137 non partiranno. L'elenco di WhatsApp resta com'è. Se poi vuoi scrivere a queste 137, devi preparare un nuovo invio, e il nuovo invio scrive a tutti, anche a chi ha già ricevuto questa mail.",
    )
    expect(write.stopText(sending({ sent: 1, total: 2 }))).toBe(
      "La mail già partita resta partita. L'altra non partirà. L'elenco di WhatsApp resta com'è. Se poi vuoi scrivere a questa persona, devi preparare un nuovo invio, e il nuovo invio scrive a tutti, anche a chi ha già ricevuto questa mail.",
    )
    expect(write.stopText(sending({ sent: 0, total: 237 }))).toBe(
      "Le 237 mail non partiranno. L'elenco di WhatsApp resta com'è. Se poi vuoi scrivere a queste 237, devi preparare un nuovo invio.",
    )
    expect(write.stoppedText(sending({ state: 'stopped' }))).toBe(
      "Fatto. L'invio è fermato: sono partite 100 mail su 237.",
    )
    expect(write.stoppedText(sending({ state: 'stopped', sent: 1 }))).toBe(
      "Fatto. L'invio è fermato: è partita 1 mail su 237.",
    )
    expect(write.stoppedText(sending({ state: 'stopped', sent: 0 }))).toBe(
      "Fatto. L'invio è fermato: non è partita nessuna delle 237 mail.",
    )
  })
})

describe('le parole di «Messaggi»', () => {
  it('chi segue cosa: «Lo segue», in rosso «Nessuno lo segue», e il sostituto', () => {
    expect(write.channelLine({ person: 'Marco Rossi' })).toEqual(['Lo segue Marco Rossi', 'ok', 'dot pieno'])
    expect(write.channelLine({ person: '' })).toEqual(['Nessuno lo segue', 'bad', 'tri'])
    expect(write.substituteText({ person: 'Marco Rossi', substitute: 'Anna Neri' })).toBe('Sostituto: Anna Neri')
    expect(write.substituteText({ person: 'Marco Rossi', substitute: '' })).toBe('Nessun sostituto')
    expect(write.substituteText({ person: '', substitute: 'Anna Neri' })).toBe('Sostituto: Anna Neri')
    expect(write.substituteText({ person: '', substitute: '' })).toBe('')
  })

  it('ciò che manca nel Foglio soci lo dice, con cosa fare', () => {
    expect(write.missingSheetText('Canali')).toBe(
      'Manca la scheda «Canali» nel Foglio soci. Avvisa chi cura la Bussola: deve crearla.',
    )
    expect(write.missingAnswerText('Iscrizione')).toBe(
      "Per «Iscrizione» non c'è ancora una riga in «Risposte pronte». Aggiungila nel Foglio soci: il nome del tasto, il testo, a chi passare e come.",
    )
    expect(write.EMPTY_ANSWER).toEqual({
      passTo: 'Non è scritto a chi passarlo. Scrivilo nella scheda «Risposte pronte».',
      how: 'Non è scritto come passarlo. Scrivilo nella scheda «Risposte pronte».',
      text: "Non c'è il testo della risposta. Scrivilo nella scheda «Risposte pronte».",
    })
  })

  it('i cinque tasti hanno la loro spiegazione', () => {
    expect(write.ANSWER_HINT).toEqual({
      Iscrizione: 'Vuole iscriversi',
      Informazioni: 'Chiede informazioni',
      Collaborazioni: 'Propone di lavorare insieme',
      Stampa: 'Giornalista o testata',
      'Coordinamento o GdL': 'Riguarda il Coordinamento o un gruppo',
    })
  })

  it('il campo della risposta è alto quanto il testo: una riga per ogni a capo, e le righe lunghe contano di più', () => {
    expect(write.answerRows('una riga')).toBe(2)
    expect(write.answerRows('a\nb\nc')).toBe(4)
    expect(write.answerRows('x'.repeat(100))).toBe(4)
  })
})

describe('«Scrivi ai soci» e «Messaggi» nella pagina', () => {
  it('«Messaggi» è la quarta voce delle sezioni, e «Scrivi ai soci» un tasto secondario', () => {
    // Da TSd l'ordine è Oggi, Soci, Pagamenti, Messaggi (scelta del titolare del 2/12/2026): «Messaggi» resta la quarta.
    expect(script).toMatch(
      /tab\("oggi", "Oggi"[^\n]*tab\("soci", "Soci"[^\n]*tab\("pagamenti"[^\n]*tab\("messaggi", "Messaggi"/,
    )
    expect(script).toContain('class: "btn sec", onclick: () => showScrivi({ from: "soci" }) }, "Scrivi ai soci")')
  })

  it('«Copia» nei messaggi dice l’esito di Gmail e Instagram', () => {
    expect(script).toContain('"Copiato. Incollalo in Gmail o su Instagram."')
  })

  it('la conferma rimanda la chiave dell’anteprima e la sua impronta', () => {
    expect(script).toMatch(
      /call\("officeWriteSend", Object\.assign\(\{\}, w\.sentDraft, \{ key: w\.key, again: [^,]+, check: pv\.check \}\)/,
    )
  })
})
