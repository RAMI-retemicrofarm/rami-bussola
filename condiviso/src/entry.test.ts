import { describe, expect, it } from 'vitest'
import type { DuesPayment } from './dues.ts'
import {
  ENTRY_KEY,
  entryUntil,
  isLinkKey,
  LINKS_KEY,
  memberLinkUrl,
  parseEntrySnapshot,
  parseLinksSnapshot,
  SESSION_DAYS,
  type EntrySnapshot,
  type LinksSnapshot,
} from './entry.ts'

const paid = (validYear: number, extra: Partial<DuesPayment> = {}): DuesPayment => ({
  id: `P-${validYear}`,
  memberNumber: '12',
  validYear,
  amount: 30,
  date: `${validYear}-01-10`,
  method: 'transfer',
  reference: '',
  status: 'recorded',
  ...extra,
})

describe('fino a quando entra un socio', () => {
  it('chi è in regola entra fino alla fine della grazia dell’anno dopo', () => {
    expect(entryUntil('', [paid(2027)], '2027-06-01', '03-31')).toBe('2028-03-31')
    expect(entryUntil('', [paid(2026), paid(2027)], '2027-01-02', '03-31')).toBe('2028-03-31')
  })

  it('chi ha già pagato l’anno dopo entra fino alla grazia dell’anno dopo ancora', () => {
    expect(entryUntil('', [paid(2028)], '2027-11-20', '03-31')).toBe('2029-03-31')
  })

  it('chi è da rinnovare entra fino al 31/3; dal 1/4 no', () => {
    expect(entryUntil('', [paid(2026)], '2027-01-15', '03-31')).toBe('2027-03-31')
    expect(entryUntil('', [paid(2026)], '2027-03-31', '03-31')).toBe('2027-03-31')
    expect(entryUntil('', [paid(2026)], '2027-04-01', '03-31')).toBeNull()
  })

  it('la fine della grazia è quella delle Impostazioni della segreteria', () => {
    expect(entryUntil('', [paid(2026)], '2027-04-10', '04-30')).toBe('2027-04-30')
    // Una data che non esiste non apre a nessuno.
    expect(entryUntil('', [paid(2027)], '2027-06-01', '02-30')).toBeNull()
    expect(entryUntil('', [paid(2027)], '2027-06-01', '')).toBeNull()
  })

  it('chi non ha una quota che conta non entra', () => {
    expect(entryUntil('', [], '2027-06-01', '03-31')).toBeNull()
    expect(entryUntil('', [paid(2025)], '2027-02-01', '03-31')).toBeNull()
    expect(entryUntil('', [paid(2027, { status: 'pendingTreasurer' })], '2027-06-01', '03-31')).toBeNull()
    expect(entryUntil('', [paid(2027, { status: 'cancelled' })], '2027-06-01', '03-31')).toBeNull()
    expect(entryUntil('', [paid(2027, { memberNumber: ' ' })], '2027-06-01', '03-31')).toBeNull()
  })

  it('chi è receduto non entra, da quel giorno; con un recesso futuro entra fino al giorno prima', () => {
    expect(entryUntil('2027-05-01', [paid(2027)], '2027-05-01', '03-31')).toBeNull()
    expect(entryUntil('2027-05-01', [paid(2027)], '2027-06-01', '03-31')).toBeNull()
    expect(entryUntil('2027-05-01', [paid(2027)], '2027-04-30', '03-31')).toBe('2027-04-30')
    expect(entryUntil('2027-03-01', [paid(2027)], '2027-02-01', '03-31')).toBe('2027-02-28')
    // Un recesso dopo la fine della grazia non allunga niente.
    expect(entryUntil('2029-01-01', [paid(2027)], '2027-06-01', '03-31')).toBe('2028-03-31')
  })
})

describe('la chiave del link', () => {
  it('sono 128 bit in 32 cifre esadecimali minuscole', () => {
    expect(isLinkKey('507c0e99171a3ead1306c5492fe1250f')).toBe(true)
    expect(isLinkKey('507C0E99171A3EAD1306C5492FE1250F')).toBe(false)
    expect(isLinkKey('507c0e99171a3ead1306c5492fe1250')).toBe(false)
    expect(isLinkKey('507c0e99171a3ead1306c5492fe1250f0')).toBe(false)
    expect(isLinkKey('507c0e99171a3ead1306c5492fe1250g')).toBe(false)
    expect(isLinkKey(null)).toBe(false)
  })

  it('sta dopo il #, dove non arriva a chi apre il link al posto della persona', () => {
    expect(memberLinkUrl('https://bussola.retemicrofarm.it', '507c0e99171a3ead1306c5492fe1250f')).toBe(
      'https://bussola.retemicrofarm.it/entra#t=507c0e99171a3ead1306c5492fe1250f',
    )
  })

  it('il telefono si ricorda al più 12 mesi', () => {
    expect(SESSION_DAYS).toBe(365)
  })
})

const entry: EntrySnapshot = {
  version: 1,
  publishedAt: '2027-01-20T09:00:00.000Z',
  members: [
    { memberNumber: '12', until: '2028-03-31', linkVersion: 0 },
    { memberNumber: '205', until: '2027-03-31', linkVersion: 1800000000 },
  ],
}

const fingerprint = 'a'.repeat(64)
const links: LinksSnapshot = {
  version: 1,
  publishedAt: '2027-01-20T09:00:00.000Z',
  links: [{ fingerprint, memberNumber: '12', expiresOn: '2029-01-20', linkVersion: 0 }],
}

describe('l’elenco degli ingressi', () => {
  it('ha la sua chiave, e si legge com’è scritto', () => {
    expect(ENTRY_KEY).toBe('v1/ingressi.json')
    expect(parseEntrySnapshot(JSON.parse(JSON.stringify(entry)))).toEqual(entry)
  })

  it('ha solo numeri soci, fino a quando entrano e versione dei link: il resto non si legge', () => {
    const extra = { ...entry, members: [{ ...entry.members[0], name: 'Ada', email: 'ada@example.org' }] }
    expect(parseEntrySnapshot(extra)?.members).toEqual([entry.members[0]])
    expect(Object.keys(parseEntrySnapshot({ ...entry, people: [] }) ?? {}).sort()).toEqual([
      'members',
      'publishedAt',
      'version',
    ])
  })

  it('una riga rovinata si scarta: quel socio non entra', () => {
    const broken = [
      { memberNumber: '', until: '2028-03-31', linkVersion: 0 },
      { memberNumber: '13', until: '31/3/2028', linkVersion: 0 },
      { memberNumber: '14', until: '2028-03-31', linkVersion: -1 },
      { memberNumber: '15', until: '2028-03-31', linkVersion: 1.5 },
      { memberNumber: '16', until: '2028-03-31' },
      { memberNumber: 17, until: '2028-03-31', linkVersion: 0 },
      null,
    ]
    expect(parseEntrySnapshot({ ...entry, members: [...broken, ...entry.members] })?.members).toEqual(entry.members)
  })

  it('rifiuta ciò che non ha la forma giusta', () => {
    expect(parseEntrySnapshot(null)).toBeNull()
    expect(parseEntrySnapshot({ ...entry, version: 2 })).toBeNull()
    expect(parseEntrySnapshot({ ...entry, publishedAt: 'ieri' })).toBeNull()
    expect(parseEntrySnapshot({ ...entry, members: {} })).toBeNull()
  })
})

describe('le impronte dei link', () => {
  it('hanno la loro chiave, e si leggono come sono scritte', () => {
    expect(LINKS_KEY).toBe('v1/link.json')
    expect(parseLinksSnapshot(JSON.parse(JSON.stringify(links)))).toEqual(links)
  })

  it('hanno solo impronte, numeri soci, scadenze e versione dei link: il resto non si legge', () => {
    const extra = { ...links, links: [{ ...links.links[0], key: '507c0e99171a3ead1306c5492fe1250f', email: 'a@b.it' }] } // gitleaks:allow
    expect(parseLinksSnapshot(extra)).toEqual(links)
  })

  it('una riga rovinata si scarta: quel link non apre', () => {
    const broken = [
      { fingerprint: 'abc', memberNumber: '12', expiresOn: '2029-01-20', linkVersion: 0 },
      { fingerprint: fingerprint.toUpperCase(), memberNumber: '12', expiresOn: '2029-01-20', linkVersion: 0 },
      { fingerprint, memberNumber: '', expiresOn: '2029-01-20', linkVersion: 0 },
      { fingerprint, memberNumber: '12', expiresOn: '20/1/2029', linkVersion: 0 },
      // Senza la versione dei link, o con una che non è un numero intero da zero in su.
      { fingerprint, memberNumber: '12', expiresOn: '2029-01-20' },
      { fingerprint, memberNumber: '12', expiresOn: '2029-01-20', linkVersion: '0' },
      { fingerprint, memberNumber: '12', expiresOn: '2029-01-20', linkVersion: -1 },
      { fingerprint, memberNumber: '12', expiresOn: '2029-01-20', linkVersion: 1.5 },
      'x',
    ]
    expect(parseLinksSnapshot({ ...links, links: [...broken, ...links.links] })).toEqual(links)
  })

  it('rifiuta ciò che non ha la forma giusta', () => {
    expect(parseLinksSnapshot(undefined)).toBeNull()
    expect(parseLinksSnapshot({ ...links, version: 0 })).toBeNull()
    expect(parseLinksSnapshot({ ...links, links: null })).toBeNull()
  })
})
