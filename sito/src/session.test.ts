import type { EntrySnapshot, LinksSnapshot } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from './identity.ts'
import { checkLink, entryMember, parseSession, sessionMember, sessionValue, type Session } from './session.ts'

// Le regole della porta dei soci (ADR 0003), con le date fisse: chi entra dal link, e fino a quando il telefono si
// ricorda. Il giro intero, col cookie e le pagine, sta in entra.test.tsx.
const KEY = 'c'.repeat(32)
const DAY = 86_400_000

const entry = (members: EntrySnapshot['members']): EntrySnapshot => ({
  version: 1,
  publishedAt: '2027-03-01T08:00:00.000Z',
  members,
})

/** Le impronte dei link; senza dirlo, con la versione dei link del socio delle prove (3). */
const links = async (
  rows: { key: string; memberNumber: string; expiresOn: string; linkVersion?: number }[],
): Promise<LinksSnapshot> => ({
  version: 1,
  publishedAt: '2027-03-01T08:00:00.000Z',
  links: await Promise.all(
    rows.map(async ({ key, memberNumber, expiresOn, linkVersion = 3 }) => ({
      fingerprint: await sha256Hex(key),
      memberNumber,
      expiresOn,
      linkVersion,
    })),
  ),
})

const RENEWING = { memberNumber: '102', until: '2027-03-31', linkVersion: 0 }

describe('fino a quando entra un socio', () => {
  it('chi è da rinnovare entra fino al 31/3', () => {
    expect(entryMember(entry([RENEWING]), '102', '2027-03-31')).toEqual(RENEWING)
  })

  it('dal 1/4 non entra più', () => {
    expect(entryMember(entry([RENEWING]), '102', '2027-04-01')).toBeNull()
  })

  it('chi non è nell’elenco degli ingressi non entra', () => {
    expect(entryMember(entry([RENEWING]), '999', '2027-03-01')).toBeNull()
  })

  it('senza l’elenco degli ingressi non entra nessuno', () => {
    expect(entryMember(null, '102', '2027-03-01')).toBeNull()
  })
})

describe('il link personale', () => {
  const today = '2027-03-10'
  const member = { memberNumber: '101', until: '2028-03-31', linkVersion: 3 }

  it('una chiave nota, di un socio che entra, fa entrare', async () => {
    const outcome = await checkLink(
      KEY,
      await links([{ key: KEY, memberNumber: '101', expiresOn: '2028-11-20' }]),
      entry([member]),
      today,
    )
    expect(outcome).toEqual({ kind: 'enter', member })
  })

  it('il link vale ancora nel giorno della scadenza, e dal giorno dopo no', async () => {
    const known = await links([{ key: KEY, memberNumber: '101', expiresOn: today }])
    expect((await checkLink(KEY, known, entry([member]), today)).kind).toBe('enter')
    expect(await checkLink(KEY, known, entry([member]), '2027-03-11')).toEqual({ kind: 'gone' })
  })

  it('una chiave che non è fra le impronte non funziona: ritirata, sconosciuta o la quarta di troppo', async () => {
    const known = await links([{ key: KEY, memberNumber: '101', expiresOn: '2028-11-20' }])
    expect(await checkLink('d'.repeat(32), known, entry([member]), today)).toEqual({ kind: 'gone' })
  })

  it.each([
    ['vuota', ''],
    ['troppo corta', 'c'.repeat(31)],
    ['con le maiuscole', 'C'.repeat(32)],
    ['non è un testo', 12],
    ['manca', undefined],
  ])('una chiave che non ha la forma giusta (%s) non funziona', async (_, key) => {
    const known = await links([{ key: KEY, memberNumber: '101', expiresOn: '2028-11-20' }])
    expect(await checkLink(key, known, entry([member]), today)).toEqual({ kind: 'gone' })
  })

  it('un’impronta rimasta da prima di «Ritira i link» non fa entrare: le due istantanee possono arrivare sfasate', async () => {
    // KV tiene in memoria ogni chiave per conto suo, fino a un minuto: un punto di Cloudflare può avere ancora le
    // impronte di prima del ritiro e già l'elenco degli ingressi con la versione nuova. Senza questo confronto il
    // link ritirato darebbe un ingresso con la versione nuova, buono per 12 mesi.
    const stale = await links([{ key: KEY, memberNumber: '101', expiresOn: '2028-11-20', linkVersion: 3 }])
    const retired = entry([{ ...member, linkVersion: 1_800_000_000 }])
    expect(await checkLink(KEY, stale, retired, today)).toEqual({ kind: 'gone' })
  })

  it('nemmeno un’impronta più nuova dell’elenco degli ingressi: si entra solo quando le due versioni coincidono', async () => {
    const fresh = await links([{ key: KEY, memberNumber: '101', expiresOn: '2028-11-20', linkVersion: 1_800_000_000 }])
    expect(await checkLink(KEY, fresh, entry([member]), today)).toEqual({ kind: 'gone' })
  })

  it('il link giusto di un socio fuori dall’elenco degli ingressi dice che la quota non risulta', async () => {
    const known = await links([{ key: KEY, memberNumber: '103', expiresOn: '2028-11-20' }])
    expect(await checkLink(KEY, known, entry([member]), today)).toEqual({ kind: 'dues', memberNumber: '103' })
  })

  it('anche quello di un socio che entrava fino a ieri', async () => {
    const known = await links([{ key: KEY, memberNumber: '101', expiresOn: '2028-11-20' }])
    const lapsed = entry([{ ...member, until: '2027-03-09' }])
    expect(await checkLink(KEY, known, lapsed, today)).toEqual({ kind: 'dues', memberNumber: '101' })
  })
})

describe('il telefono che si ricorda', () => {
  const now = new Date('2027-03-10T09:00:00Z')
  const member = { memberNumber: '101', until: '2028-03-31', linkVersion: 3 }
  const session: Session = { memberNumber: '101', linkVersion: 3, issuedAt: now.getTime() - 30 * DAY }

  it('vale finché il socio entra, se i suoi link non si sono ritirati dopo', () => {
    expect(sessionMember(session, entry([member]), now)).toEqual(member)
  })

  it('dopo «Ritira i link» la versione cambia, e non vale più', () => {
    expect(sessionMember(session, entry([{ ...member, linkVersion: 4 }]), now)).toBeNull()
  })

  it('vale anche se la versione è tornata indietro: la pulizia ha tolto la riga di un ritiro di più di 12 mesi fa', () => {
    // Chi è rientrato dopo quel ritiro ha nel cookie la versione di allora (T8). I telefoni di prima del ritiro, con
    // una versione più bassa, a quel punto hanno già più di 12 mesi.
    const before = { ...member, linkVersion: 0 }
    expect(sessionMember(session, entry([before]), now)).toEqual(before)
    // Un altro ritiro ha l'ora di adesso, più alta di ogni versione di prima: non entra più nessuno dei due.
    const again = entry([{ ...member, linkVersion: 4 }])
    expect(sessionMember(session, again, now)).toBeNull()
    expect(sessionMember({ ...session, linkVersion: 0 }, again, now)).toBeNull()
  })

  it('non vale per chi è uscito dall’elenco degli ingressi', () => {
    expect(sessionMember(session, entry([RENEWING]), now)).toBeNull()
  })

  it('non vale dal giorno dopo l’ultimo in cui il socio entra', () => {
    const until = entry([{ ...member, until: '2027-03-10' }])
    expect(sessionMember(session, until, now)).toEqual({ ...member, until: '2027-03-10' })
    expect(sessionMember(session, until, new Date('2027-03-11T09:00:00Z'))).toBeNull()
  })

  it('vale 12 mesi, 365 giorni, da quando è stato messo, e non uno di più', () => {
    const at = (days: number) => ({ ...session, issuedAt: now.getTime() - days * DAY })
    expect(sessionMember(at(365), entry([member]), now)).toEqual(member)
    expect(sessionMember(at(365.01), entry([member]), now)).toBeNull()
  })

  it('senza sessione, o senza l’elenco degli ingressi, non entra nessuno', () => {
    expect(sessionMember(null, entry([member]), now)).toBeNull()
    expect(sessionMember(session, null, now)).toBeNull()
  })
})

describe('ciò che sta nel cookie', () => {
  const session: Session = { memberNumber: '101', linkVersion: 3, issuedAt: 1_800_000_000_000 }

  it('numero socio, versione dei link e quando è stato messo: si scrive e si rilegge', () => {
    expect(parseSession(sessionValue(session))).toEqual(session)
  })

  it('niente altro: né nomi né mail', () => {
    expect(JSON.parse(sessionValue(session))).toEqual(['101', 3, 1_800_000_000_000])
  })

  it.each([
    ['non è JSON', 'ciao'],
    ['non è un elenco', '{"memberNumber":"101"}'],
    ['manca un pezzo', '["101",3]'],
    ['un pezzo in più', '["101",3,1800000000000,"x"]'],
    ['il numero socio vuoto', '["",3,1800000000000]'],
    ['la versione non è un numero intero', '["101",1.5,1800000000000]'],
    ['la versione negativa', '["101",-1,1800000000000]'],
    ['l’ora non è un numero', '["101",3,"ieri"]'],
  ])('un valore rovinato (%s) è come non averlo', (_, value) => {
    expect(parseSession(value)).toBeNull()
  })

  it('la firma che non torna è come non averlo', () => {
    expect(parseSession(false)).toBeNull()
    expect(parseSession(undefined)).toBeNull()
  })
})
