import {
  ENTRY_KEY,
  isFingerprint,
  isLinkKey,
  LINKS_KEY,
  parseEntrySnapshot,
  parseLinksSnapshot,
  romeDate,
  type CalendarDate,
  type DuesPayment,
  type PaymentStatus,
} from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { readTable } from './content.ts'
import {
  activeLinks,
  buildEntrySnapshot,
  createLinks,
  buildLinksSnapshot,
  ENTRY_SHAPE,
  findEntryViolations,
  findLinksViolations,
  linkVersion,
  LINKS_SHAPE,
  newLinkCells,
  newLinkKey,
  publishEntrance,
  publishLinks,
  readLinks,
  RETIRED_MARK,
  retireLinks,
  type EntranceSheets,
  type LinkRow,
} from './member-links.ts'
import { memberLink } from './link-messages.ts'
import { SOCI_SHEETS } from './members.ts'
import { memoryKv, memoryState, memoryWorkbook } from './memory.ts'
import { findViolations } from './snapshots.ts'

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const TODAY: CalendarDate = '2026-11-20'
const NOW = new Date('2026-11-20T09:30:15.250Z')
const print = (seed: string) => sha256Hex(seed)

const links = (rows: unknown[][]) =>
  readLinks(
    readTable(
      memoryWorkbook({ [SOCI_SHEETS.links.name]: [[...SOCI_SHEETS.links.columns], ...rows] }),
      SOCI_SHEETS.links,
    ),
    romeDate,
  )

/** Una riga di «Link personali»: impronta, numero socio, creato il, scade il, ritirato il. */
const row = (
  seed: string,
  member: number | string,
  created: string,
  values: { expires?: string; retired?: unknown } = {},
) => [print(seed), member, new Date(created), values.expires ?? '2028-06-01', values.retired ?? '']

describe('la chiave del link', () => {
  it('ha 32 cifre esadecimali, cioè 128 bit, da due estrazioni', () => {
    const draws = ['0123456789abcdef0123456789abcdef', 'fedcba9876543210fedcba9876543210']
    const drawn: string[] = []
    const key = newLinkKey(() => {
      const next = draws.shift() ?? ''
      drawn.push(next)
      return next
    }, sha256Hex)
    expect(key).toMatch(/^[0-9a-f]{32}$/)
    expect(isLinkKey(key)).toBe(true)
    // Due estrazioni da 122 bit l'una: più dei 128 bit che restano dopo il taglio.
    expect(drawn).toHaveLength(2)
    expect(key).toBe(sha256Hex(drawn.join('')).slice(0, 32))
  })

  it('due chiavi di fila sono diverse, e nessuna è una delle estrazioni', () => {
    let count = 0
    const random = () => String(++count).padStart(32, '0')
    const first = newLinkKey(random, sha256Hex)
    const second = newLinkKey(random, sha256Hex)
    expect(first).not.toBe(second)
    expect([first, second]).not.toContain('0'.repeat(31) + '1')
  })

  it('nel Foglio va solo l’impronta: la riga nuova non contiene la chiave, e scade 24 mesi dopo', () => {
    const key = 'a'.repeat(32)
    const cells = newLinkCells({ key, memberNumber: '18', now: NOW, today: TODAY, sha256Hex })
    expect(cells).toEqual({
      impronta: sha256Hex(key),
      'numero socio': 18,
      'creato il': NOW,
      'scade il': '2028-11-20',
      'ritirato il': '',
    })
    expect(JSON.stringify(cells)).not.toContain(key)
  })

  it('un link creato il 29 febbraio scade il 28 febbraio di due anni dopo', () => {
    const cells = newLinkCells({ key: 'b'.repeat(32), memberNumber: 'A7', now: NOW, today: '2028-02-29', sha256Hex })
    expect(cells['scade il']).toBe('2030-02-28')
    expect(cells['numero socio']).toBe('A7')
  })
})

describe('i link attivi di un socio', () => {
  it('sono quelli non ritirati e non scaduti: l’ultimo giorno vale ancora', () => {
    const rows = links([
      row('uno', 18, '2026-01-10T10:00:00Z', { expires: TODAY }),
      row('due', 18, '2026-02-10T10:00:00Z', { expires: '2026-11-19' }),
      row('tre', 18, '2026-03-10T10:00:00Z', { retired: new Date('2026-04-01T08:00:00Z') }),
      row('quattro', 19, '2026-03-10T10:00:00Z'),
    ])
    expect(activeLinks(rows, '18', TODAY).map((link) => link.fingerprint)).toEqual([print('uno')])
    expect(activeLinks(rows, '19', TODAY).map((link) => link.fingerprint)).toEqual([print('quattro')])
    expect(activeLinks(rows, '20', TODAY)).toEqual([])
  })

  it('sono i tre più recenti: il quarto fa smettere il più vecchio, senza scrivere niente', () => {
    const sheet = [
      row('vecchio', 18, '2026-01-10T10:00:00Z'),
      row('secondo', 18, '2026-02-10T10:00:00Z'),
      row('terzo', 18, '2026-03-10T10:00:00Z'),
    ]
    expect(activeLinks(links(sheet), '18', TODAY).map((link) => link.fingerprint)).toEqual([
      print('terzo'),
      print('secondo'),
      print('vecchio'),
    ])
    const four = links([...sheet, row('quarto', 18, '2026-04-10T10:00:00Z')])
    expect(activeLinks(four, '18', TODAY).map((link) => link.fingerprint)).toEqual([
      print('quarto'),
      print('terzo'),
      print('secondo'),
    ])
    // «ritirato il» lo scrive solo «Ritira i link»: il più vecchio resta una riga non ritirata.
    expect(four.find((link) => link.fingerprint === print('vecchio'))?.retired).toBe(false)
    expect(linkVersion(four, '18')).toBe(0)
  })

  it('due link creati nello stesso istante: vale di più la riga più in basso', () => {
    const at = '2026-05-01T10:00:00Z'
    const rows = links([row('a', 18, at), row('b', 18, at), row('c', 18, at), row('d', 18, at)])
    expect(activeLinks(rows, '18', TODAY).map((link) => link.fingerprint)).toEqual([print('d'), print('c'), print('b')])
  })

  it('salta le impronte che non sono impronte, e le righe con una data che non si legge', () => {
    const rows = links([
      [RETIRED_MARK, 18, new Date('2026-05-01T10:00:00Z'), '', new Date('2026-05-01T10:00:00Z')],
      ['a'.repeat(32), 18, new Date('2026-05-02T10:00:00Z'), '2028-05-02', ''],
      [print('senza scadenza'), 18, new Date('2026-05-03T10:00:00Z'), '', ''],
      [print('scadenza rotta'), 18, new Date('2026-05-03T10:00:00Z'), 'fra due anni', ''],
      // «ritirato il» scritto a mano, anche se non è una data: il link è spento.
      [print('ritirato a mano'), 18, new Date('2026-05-04T10:00:00Z'), '2028-05-04', 'sì'],
      row('buono', 18, 'una data che non si legge'),
    ])
    expect(activeLinks(rows, '18', TODAY).map((link) => link.fingerprint)).toEqual([print('buono')])
  })
})

describe('«Ritira i link» e la versione dei link', () => {
  it('senza ritiri la versione è 0', () => {
    expect(linkVersion(links([row('uno', 18, '2026-01-10T10:00:00Z')]), '18')).toBe(0)
    expect(linkVersion([], '18')).toBe(0)
  })

  it('è l’ora, in secondi, dell’ultimo «ritirato il» fra le righe del socio', () => {
    const rows = links([
      row('uno', 18, '2026-01-10T10:00:00Z', { retired: new Date('2026-04-01T08:00:00Z') }),
      row('due', 18, '2026-02-10T10:00:00Z', { retired: new Date('2026-09-01T08:00:00Z') }),
      row('tre', 18, '2026-10-10T10:00:00Z'),
      row('altro socio', 19, '2026-02-10T10:00:00Z', { retired: new Date('2026-10-01T08:00:00Z') }),
    ])
    expect(linkVersion(rows, '18')).toBe(Date.parse('2026-09-01T08:00:00Z') / 1000)
    expect(linkVersion(rows, '19')).toBe(Date.parse('2026-10-01T08:00:00Z') / 1000)
  })

  it('ritira tutte le righe non ritirate del socio, anche le scadute e la quarta di troppo, all’ora intera in secondi', () => {
    const rows = links([
      row('uno', 18, '2026-01-10T10:00:00Z', { retired: new Date('2026-04-01T08:00:00Z') }),
      row('due', 18, '2026-02-10T10:00:00Z', { expires: '2026-03-01' }),
      row('altro socio', 19, '2026-02-10T10:00:00Z'),
      row('tre', 18, '2026-10-10T10:00:00Z'),
    ])
    const at = new Date('2026-11-20T09:30:15.000Z')
    expect(retireLinks(rows, '18', NOW)).toEqual({ at, rows: [2, 4], placeholder: null })
  })

  it('senza righe da ritirare aggiunge un segnaposto, così la versione cambia comunque', () => {
    const at = new Date('2026-11-20T09:30:15.000Z')
    const expected = {
      at,
      rows: [],
      placeholder: { impronta: RETIRED_MARK, 'numero socio': 18, 'creato il': at, 'scade il': '', 'ritirato il': at },
    }
    expect(retireLinks([], '18', NOW)).toEqual(expected)
    const retired = links([row('uno', 18, '2026-01-10T10:00:00Z', { retired: new Date('2026-04-01T08:00:00Z') })])
    expect(retireLinks(retired, '18', NOW)).toEqual(expected)
    // Il segnaposto letto dal Foglio non è un link, ma dà la versione.
    const after = links([[RETIRED_MARK, 18, at, '', at]])
    expect(activeLinks(after, '18', TODAY)).toEqual([])
    expect(linkVersion(after, '18')).toBe(at.getTime() / 1000)
  })

  it('un’ora riletta dal Foglio un millisecondo prima dà la stessa versione', () => {
    const at = new Date('2026-11-20T09:30:15.000Z')
    const wobbly = links([[RETIRED_MARK, 18, at, '', new Date(at.getTime() - 1)]])
    expect(linkVersion(wobbly, '18')).toBe(at.getTime() / 1000)
  })
})

const pay = (memberNumber: string, validYear: number, status: PaymentStatus = 'recorded'): DuesPayment => ({
  id: `P-${validYear}-${memberNumber}`,
  memberNumber,
  validYear,
  amount: 30,
  date: `${validYear}-01-15`,
  method: 'transfer',
  reference: memberNumber,
  status,
})

/** Quattro soci: 18 in regola per il 2026, 19 col solo 2025, 20 con la quota in attesa del tesoriere, 5 receduto il 30/6/2026. */
const sheets = (linkRows: LinkRow[] = [], change: Partial<EntranceSheets> = {}): EntranceSheets => ({
  members: [
    { number: '19', leftOn: '' },
    { number: '5', leftOn: '2026-06-30' },
    { number: '18', leftOn: '' },
    { number: '20', leftOn: '' },
  ],
  payments: [pay('18', 2026), pay('19', 2025), pay('5', 2026), pay('20', 2026, 'pendingTreasurer')],
  graceUntil: '03-31',
  links: linkRows,
  ...change,
})

describe('l’elenco degli ingressi', () => {
  it('ha chi può entrare, in ordine di numero, con fino a quando e la versione dei link', () => {
    const rows = links([row('uno', 19, '2026-01-10T10:00:00Z', { retired: new Date('2026-04-01T08:00:00Z') })])
    expect(buildEntrySnapshot(sheets(rows), '2026-02-10')).toEqual({
      version: 1,
      members: [
        // Recede il 30/6: fino al giorno prima.
        { memberNumber: '5', until: '2026-06-29', linkVersion: 0 },
        // In regola per il 2026: fino alla fine della grazia del 2027.
        { memberNumber: '18', until: '2027-03-31', linkVersion: 0 },
        // Da rinnovare: entra fino al 31/3.
        { memberNumber: '19', until: '2026-03-31', linkVersion: Date.parse('2026-04-01T08:00:00Z') / 1000 },
      ],
    })
  })

  it('i numeri vanno in ordine di numero, non di testo', () => {
    const snapshot = buildEntrySnapshot(
      sheets([], {
        members: ['101', '9', '34', 'A2'].map((number) => ({ number, leftOn: '' })),
        payments: ['101', '9', '34', 'A2'].map((memberNumber) => pay(memberNumber, 2026)),
      }),
      TODAY,
    )
    expect(snapshot.members.map((member) => member.memberNumber)).toEqual(['9', '34', '101', 'A2'])
  })

  it('dal 1/4 chi è da rinnovare non c’è più; dal giorno del recesso nemmeno il receduto', () => {
    const numbers = (today: CalendarDate) =>
      buildEntrySnapshot(sheets(), today).members.map((member) => member.memberNumber)
    expect(numbers('2026-03-31')).toEqual(['5', '18', '19'])
    expect(numbers('2026-04-01')).toEqual(['5', '18'])
    expect(numbers('2026-06-29')).toEqual(['5', '18'])
    expect(numbers('2026-06-30')).toEqual(['18'])
  })

  it('la legge la vetrina così com’è', () => {
    const content = buildEntrySnapshot(sheets(), TODAY)
    const read = parseEntrySnapshot({ ...content, publishedAt: NOW.toISOString() })
    expect(read?.members).toEqual(content.members)
  })
})

describe('le impronte dei link', () => {
  const rows = () =>
    links([
      row('di 18', 18, '2026-01-10T10:00:00Z', { expires: '2028-01-10' }),
      row('di 20', 20, '2026-02-10T10:00:00Z', { expires: '2028-02-10' }),
      row('di 5', 5, '2026-03-10T10:00:00Z', { expires: '2028-03-10' }),
      row('di nessuno', 77, '2026-03-10T10:00:00Z'),
      row('ritirato', 18, '2026-04-10T10:00:00Z', { retired: new Date('2026-05-01T08:00:00Z') }),
    ])

  /** La versione dei link del 18: l'ora del suo ultimo ritiro, in secondi. */
  const RETIRED_AT = Date.parse('2026-05-01T08:00:00Z') / 1000

  it('ogni impronta porta la versione dei link del suo socio, la stessa dell’elenco degli ingressi', () => {
    const versions = new Map(
      buildEntrySnapshot(sheets(rows()), TODAY).members.map((member) => [member.memberNumber, member.linkVersion]),
    )
    const published = buildLinksSnapshot(sheets(rows()), TODAY).links
    expect(published.find((link) => link.memberNumber === '18')?.linkVersion).toBe(RETIRED_AT)
    for (const link of published)
      if (versions.has(link.memberNumber)) expect(link.linkVersion).toBe(versions.get(link.memberNumber))
  })

  it('ha i link attivi dei soci non receduti, anche di chi non è in regola, in ordine di impronta', () => {
    const expected = [
      // Il 18 ha ritirato dei link il 1/5: ogni sua impronta porta quella versione, la stessa dell'elenco degli ingressi.
      { fingerprint: print('di 18'), memberNumber: '18', expiresOn: '2028-01-10', linkVersion: RETIRED_AT },
      // Il 20 non è in regola: la vetrina deve poter dire «La tua quota non risulta» col suo numero.
      { fingerprint: print('di 20'), memberNumber: '20', expiresOn: '2028-02-10', linkVersion: 0 },
    ].sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : 1))
    expect(buildLinksSnapshot(sheets(rows()), TODAY)).toEqual({ version: 1, links: expected })
  })

  it('con un recesso futuro i link valgono fino al giorno prima', () => {
    const leaving = sheets(rows(), {
      members: [
        { number: '18', leftOn: '2026-12-01' },
        { number: '20', leftOn: '' },
      ],
    })
    const numbers = (today: CalendarDate) =>
      buildLinksSnapshot(leaving, today)
        .links.map((link) => link.memberNumber)
        .sort()
    expect(numbers('2026-11-30')).toEqual(['18', '20'])
    expect(numbers('2026-12-01')).toEqual(['20'])
  })

  it('la legge la vetrina così com’è', () => {
    const content = buildLinksSnapshot(sheets(rows()), TODAY)
    const read = parseLinksSnapshot({ ...content, publishedAt: NOW.toISOString() })
    expect(read?.links).toEqual(content.links)
    for (const link of content.links) expect(isFingerprint(link.fingerprint)).toBe(true)
  })
})

describe('dopo un recesso o un «Ritira i link», il socio non entra più', () => {
  const before = () => links([row('di 18', 18, '2026-01-10T10:00:00Z', { expires: '2028-01-10' })])

  it('il recesso lo toglie dall’elenco degli ingressi e dalle impronte', () => {
    const left = sheets(before(), { members: [{ number: '18', leftOn: TODAY }] })
    expect(buildEntrySnapshot(sheets(before()), TODAY).members.map((member) => member.memberNumber)).toContain('18')
    expect(buildEntrySnapshot(left, TODAY).members).toEqual([])
    expect(buildLinksSnapshot(left, TODAY).links).toEqual([])
  })

  it('il ritiro toglie le sue impronte e cambia la versione: il telefono che si ricordava non entra più', () => {
    const { at, rows } = retireLinks(before(), '18', NOW)
    expect(rows).toEqual([1])
    const after = links([row('di 18', 18, '2026-01-10T10:00:00Z', { expires: '2028-01-10', retired: at })])
    expect(buildLinksSnapshot(sheets(after), TODAY).links).toEqual([])
    const version = (linkRows: LinkRow[]) =>
      buildEntrySnapshot(sheets(linkRows), TODAY).members.find((member) => member.memberNumber === '18')?.linkVersion
    expect(version(before())).toBe(0)
    expect(version(after)).toBe(at.getTime() / 1000)
  })
})

describe('la lista ammessa', () => {
  const entry = () => ({ ...buildEntrySnapshot(sheets(), TODAY), publishedAt: NOW.toISOString() })
  const fingerprints = () => ({
    ...buildLinksSnapshot(sheets(links([row('di 18', 18, '2026-01-10T10:00:00Z')])), TODAY),
    publishedAt: NOW.toISOString(),
  })

  it('l’elenco degli ingressi ha solo numeri soci, fino a quando entrano e versione dei link', () => {
    expect(ENTRY_SHAPE).toEqual({
      version: 'number',
      publishedAt: 'instant',
      members: [{ memberNumber: 'id', until: 'date', linkVersion: 'number' }],
    })
    expect(findEntryViolations(entry())).toEqual([])
    const [first] = entry().members
    for (const extra of [{ name: 'Elisa Santoro' }, { email: 'elisa@example.org' }, { key: 'a'.repeat(32) }]) {
      const field = Object.keys(extra)[0]
      expect(findEntryViolations({ ...entry(), members: [{ ...first, ...extra }] })).toEqual([
        `members[0].${field}: campo fuori dalla lista ammessa`,
      ])
    }
    expect(findEntryViolations({ ...entry(), today: TODAY })).toEqual(['today: campo fuori dalla lista ammessa'])
  })

  it('le impronte dei link hanno solo impronte, numeri soci, scadenze e versione dei link', () => {
    expect(LINKS_SHAPE).toEqual({
      version: 'number',
      publishedAt: 'instant',
      links: [{ fingerprint: 'fingerprint', memberNumber: 'id', expiresOn: 'date', linkVersion: 'number' }],
    })
    expect(findLinksViolations(fingerprints())).toEqual([])
    const [first] = fingerprints().links
    for (const extra of [{ name: 'Elisa Santoro' }, { email: 'elisa@example.org' }, { key: 'a'.repeat(32) }]) {
      const field = Object.keys(extra)[0]
      expect(findLinksViolations({ ...fingerprints(), links: [{ ...first, ...extra }] })).toEqual([
        `links[0].${field}: campo fuori dalla lista ammessa`,
      ])
    }
  })

  it('una chiave in chiaro al posto dell’impronta o del numero socio è una violazione', () => {
    const key = 'a'.repeat(32)
    const [first] = fingerprints().links
    expect(findLinksViolations({ ...fingerprints(), links: [{ ...first, fingerprint: key }] })).toEqual([
      'links[0].fingerprint: non è un’impronta',
    ])
    expect(findLinksViolations({ ...fingerprints(), links: [{ ...first, memberNumber: key }] })).toEqual([
      'links[0].memberNumber: è una chiave, non un numero socio',
    ])
    const [member] = entry().members
    expect(findEntryViolations({ ...entry(), members: [{ ...member, memberNumber: key }] })).toEqual([
      'members[0].memberNumber: è una chiave, non un numero socio',
    ])
    // Una mail al posto del numero la ferma già la forma.
    expect(
      findViolations({ ...entry(), members: [{ ...member, memberNumber: 'elisa@example.org' }] }, ENTRY_SHAPE),
    ).toEqual(['members[0].memberNumber: non è un identificativo'])
  })
})

describe('la pubblicazione degli ingressi e delle impronte', () => {
  const setup = () => {
    const kv = memoryKv()
    const state = memoryState()
    const deps = { kv, state, sha256Hex, now: NOW, scope: 'prova', today: TODAY }
    return { kv, state, deps }
  }
  const linkRows = () => links([row('di 18', 18, '2026-01-10T10:00:00Z', { expires: '2028-01-10' })])

  it('scrive le due chiavi la prima volta, e poi solo se cambiano', () => {
    const { kv, deps } = setup()
    const first = publishEntrance(deps, sheets(linkRows()))
    expect(first).toEqual({
      entry: { violations: [], result: { key: ENTRY_KEY, status: 'written' } },
      links: { violations: [], result: { key: LINKS_KEY, status: 'written' } },
    })
    expect(kv.writes).toEqual([ENTRY_KEY, LINKS_KEY])
    expect(parseEntrySnapshot(JSON.parse(kv.values.get(ENTRY_KEY) ?? 'null'))?.members).toEqual([
      { memberNumber: '18', until: '2027-03-31', linkVersion: 0 },
    ])
    expect(parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links).toHaveLength(1)

    const again = publishEntrance(deps, sheets(linkRows()))
    expect(again.entry.result).toEqual({ key: ENTRY_KEY, status: 'unchanged' })
    expect(again.links.result).toEqual({ key: LINKS_KEY, status: 'unchanged' })
    expect(kv.writes).toEqual([ENTRY_KEY, LINKS_KEY])

    // Un link nuovo cambia solo le impronte.
    const more = links([
      row('di 18', 18, '2026-01-10T10:00:00Z', { expires: '2028-01-10' }),
      row('nuovo', 19, '2026-11-20T09:00:00Z'),
    ])
    publishEntrance(deps, sheets(more))
    expect(kv.writes).toEqual([ENTRY_KEY, LINKS_KEY, LINKS_KEY])
  })

  it('con rewriteLinks riscrive le sole impronte anche se uguali; la volta dopo, senza, torna a scrivere se cambia', () => {
    const { kv, deps } = setup()
    publishEntrance(deps, sheets(linkRows()))
    expect(kv.writes).toEqual([ENTRY_KEY, LINKS_KEY])

    // Dopo una scrittura della porta: le impronte si riscrivono, l'elenco degli ingressi no.
    const rewritten = publishEntrance(deps, sheets(linkRows()), { rewriteLinks: true })
    expect(rewritten.links.result).toEqual({ key: LINKS_KEY, status: 'written' })
    expect(rewritten.entry.result).toEqual({ key: ENTRY_KEY, status: 'unchanged' })
    expect(kv.writes).toEqual([ENTRY_KEY, LINKS_KEY, LINKS_KEY])

    // La riscrittura resta ricordata: senza l'opzione, niente di nuovo.
    const after = publishEntrance(deps, sheets(linkRows()))
    expect(after.entry.result).toEqual({ key: ENTRY_KEY, status: 'unchanged' })
    expect(after.links.result).toEqual({ key: LINKS_KEY, status: 'unchanged' })
    expect(kv.writes).toEqual([ENTRY_KEY, LINKS_KEY, LINKS_KEY])
  })

  it('se la riscrittura delle impronte non riesce, la volta dopo si riprova anche senza l’opzione', () => {
    const { kv, deps } = setup()
    publishEntrance(deps, sheets(linkRows()))
    kv.down = true
    const failed = publishEntrance(deps, sheets(linkRows()), { rewriteLinks: true })
    expect(failed.links.result).toMatchObject({ key: LINKS_KEY, status: 'failed' })
    kv.down = false

    // L'ora della porta può essere passata: le impronte vanno riscritte lo stesso, finché Cloudflare non le prende.
    const after = publishEntrance(deps, sheets(linkRows()))
    expect(after.links.result).toEqual({ key: LINKS_KEY, status: 'written' })
    expect(after.entry.result).toEqual({ key: ENTRY_KEY, status: 'unchanged' })
  })

  it('una violazione ferma quella sola istantanea, e non scrive niente', () => {
    const { kv, deps } = setup()
    const odd = sheets(linkRows(), {
      members: [{ number: 'elisa@example.org', leftOn: '' }],
      payments: [pay('elisa@example.org', 2026)],
    })
    const outcome = publishEntrance(deps, odd)
    expect(outcome.entry).toEqual({ violations: ['members[0].memberNumber: non è un identificativo'] })
    expect(outcome.links.result).toEqual({ key: LINKS_KEY, status: 'written' })
    expect(kv.writes).toEqual([LINKS_KEY])
  })

  it('se Cloudflare non risponde lo dice, e la volta dopo riprova', () => {
    const { kv, deps } = setup()
    kv.down = true
    const failed = publishEntrance(deps, sheets(linkRows()))
    expect(failed.entry.result).toMatchObject({ key: ENTRY_KEY, status: 'failed' })
    expect(failed.links.result).toMatchObject({ key: LINKS_KEY, status: 'failed' })
    kv.down = false
    expect(publishEntrance(deps, sheets(linkRows())).entry.result).toEqual({ key: ENTRY_KEY, status: 'written' })
  })

  it('nel KV non finisce mai la chiave in chiaro, né una mail', () => {
    const { kv, deps } = setup()
    const key = newLinkKey(() => 'c'.repeat(32), sha256Hex)
    const cells = newLinkCells({ key, memberNumber: '18', now: NOW, today: TODAY, sha256Hex })
    const fresh = links([SOCI_SHEETS.links.columns.map((column) => cells[column])])
    publishEntrance(deps, sheets(fresh))
    const written = [...kv.values.values()].join('\n')
    expect(written).toContain(sha256Hex(key))
    expect(written).not.toContain(key)
    expect(written).not.toContain('@')
  })
})

describe('un link nuovo, per la segreteria, per la ricevuta e per la porta', () => {
  const setup = () => {
    const workbook = memoryWorkbook({
      [SOCI_SHEETS.links.name]: [[...SOCI_SHEETS.links.columns]],
      [SOCI_SHEETS.dispatch.name]: [[...SOCI_SHEETS.dispatch.columns]],
    })
    let draws = 0
    const deps = {
      workbook,
      now: NOW,
      today: TODAY,
      sha256Hex,
      randomKey: () => (++draws).toString(16).padStart(32, '0'),
    }
    const tables = () => ({
      links: readTable(workbook, SOCI_SHEETS.links),
      dispatch: readTable(workbook, SOCI_SHEETS.dispatch),
    })
    const rows = (spec: { name: string }) => (workbook.sheets[spec.name] ?? []).slice(1)
    return { deps, tables, rows }
  }
  const draw = (n: number) => n.toString(16).padStart(32, '0')
  const keyOf = (n: number) => sha256Hex(draw(2 * n - 1) + draw(2 * n)).slice(0, 32)

  it('una chiave per socio; consegnati i link, una riga in «Link personali» e una in «Invii» per ognuno', () => {
    const { deps, tables, rows } = setup()
    const { links, dispatch } = tables()
    const delivered: string[][] = []
    const urls = createLinks(deps, links, ['7', '8'], { table: dispatch, channel: 'mail', sender: 'sito' }, (all) => {
      delivered.push(all)
      return true
    })
    expect(urls).toEqual([memberLink(keyOf(1)), memberLink(keyOf(2))])
    expect(delivered).toEqual([urls])
    expect(rows(SOCI_SHEETS.links)).toEqual([
      [sha256Hex(keyOf(1)), 7, NOW, '2028-11-20', ''],
      [sha256Hex(keyOf(2)), 8, NOW, '2028-11-20', ''],
    ])
    expect(rows(SOCI_SHEETS.dispatch)).toEqual([
      [7, 'link', '', 'mail', NOW, 'sito'],
      [8, 'link', '', 'mail', NOW, 'sito'],
    ])
  })

  it('senza «Invii» scrive solo il link: la ricevuta non è un invio di tipo link', () => {
    const { deps, tables, rows } = setup()
    expect(createLinks(deps, tables().links, ['7'], null, () => true)).toEqual([memberLink(keyOf(1))])
    expect(rows(SOCI_SHEETS.links)).toHaveLength(1)
    expect(rows(SOCI_SHEETS.dispatch)).toEqual([])
  })

  it('se la consegna non riesce non scrive niente', () => {
    const { deps, tables, rows } = setup()
    const { links, dispatch } = tables()
    expect(createLinks(deps, links, ['7'], { table: dispatch, channel: 'mail', sender: 'sito' }, () => false)).toBe(
      null,
    )
    expect(rows(SOCI_SHEETS.links)).toEqual([])
    expect(rows(SOCI_SHEETS.dispatch)).toEqual([])
  })
})

describe('le sole impronte dei link, per la porta', () => {
  const linkRows = () => links([row('di 18', 18, '2026-01-10T10:00:00Z', { expires: '2028-01-10' })])
  const forget = { get: () => null, set: () => {} }

  it('scrive v1/link.json ogni volta, con uno stato che non ricorda, e mai v1/ingressi.json', () => {
    const kv = memoryKv()
    const deps = { kv, state: forget, sha256Hex, now: NOW, scope: 'prova' }
    const members = [{ number: '18', leftOn: '' as const }]
    expect(publishLinks(deps, { members, links: linkRows() }, TODAY)).toEqual({
      violations: [],
      result: { key: LINKS_KEY, status: 'written' },
    })
    publishLinks(deps, { members, links: linkRows() }, TODAY)
    expect(kv.writes).toEqual([LINKS_KEY, LINKS_KEY])
    expect(parseLinksSnapshot(JSON.parse(kv.values.get(LINKS_KEY) ?? 'null'))?.links).toEqual([
      { fingerprint: print('di 18'), memberNumber: '18', expiresOn: '2028-01-10', linkVersion: 0 },
    ])
  })

  it('passa dalla lista ammessa: una chiave al posto del numero socio non esce', () => {
    const kv = memoryKv()
    const deps = { kv, state: forget, sha256Hex, now: NOW, scope: 'prova' }
    const key = 'a'.repeat(32)
    const odd = links([row('di lei', key, '2026-01-10T10:00:00Z')])
    const outcome = publishLinks(deps, { members: [{ number: key, leftOn: '' }], links: odd }, TODAY)
    expect(outcome.violations).toEqual(['links[0].memberNumber: è una chiave, non un numero socio'])
    expect(kv.writes).toEqual([])
  })
})
