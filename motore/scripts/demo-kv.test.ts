import {
  canEnter,
  ENTRY_KEY,
  HELLO_KEY,
  isLinkKey,
  LINKS_KEY,
  MEMBERS_KEY,
  normalizeEmail,
  parseEntrySnapshot,
  parseLinksSnapshot,
  parseReservedSnapshot,
  parseSiteSnapshot,
  RESERVED_KEY,
  romeDate,
  SITE_KEY,
  type ReservedSnapshot,
} from '@bussola/condiviso'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DEMO_EMAILS } from '../src/demo.ts'
import { DEMO_IBAN, DEMO_LINKS } from '../src/demo-soci.ts'
import { DEMO_BOARD, DEMO_OFFICE_PAGE_URL, readSeedPeople, seedValues, withoutDemoEntrance } from './demo-kv.ts'

const now = new Date('2026-11-14T10:00:00Z')

// Le cinque della prova, con mail inventate: quelle vere stanno nel file del titolare, fuori dal repo.
const FIVE = [
  { mail: 'presidenza@prova.test', ruoli: 'Direttivo', 'numero socio': 12 },
  { mail: 'Orti@Prova.test', ruoli: 'rappresentante', GdL: 'GDL-orti', 'numero socio': '34' },
  { mail: 'semi@prova.test', ruoli: 'rappresentante', GdL: 'GDL-semi' },
  { mail: 'ufficio@prova.test', ruoli: 'segreteria' },
  { mail: 'bussola@prova.test', ruoli: 'cura della Bussola, Direttivo' },
]

// Come la vetrina: l'impronta della mail normalizzata, e la persona dell'istantanea che ce l'ha.
const fingerprint = (email: string) => createHash('sha256').update(normalizeEmail(email), 'utf8').digest('hex')
const reserved = (values: Map<string, string>) => parseReservedSnapshot(JSON.parse(values.get(RESERVED_KEY) ?? 'null'))
const finder = (snapshot: ReservedSnapshot | null) => (email: string) =>
  snapshot?.people.find((person) => person.fingerprint === fingerprint(email)) ?? null

describe("il seed dell'anteprima", () => {
  it('mette le cinque persone al posto di quelle inventate, e tutte entrano nella Riservata', () => {
    const values = seedValues(now, readSeedPeople(JSON.stringify(FIVE)))
    expect([...values.keys()].sort()).toEqual(
      [ENTRY_KEY, HELLO_KEY, LINKS_KEY, MEMBERS_KEY, RESERVED_KEY, SITE_KEY].sort(),
    )
    const snapshot = reserved(values)
    const find = finder(snapshot)
    expect(snapshot?.people).toHaveLength(5)
    expect(FIVE.map((person) => canEnter(find(person.mail)))).toEqual([true, true, true, true, true])
    expect(FIVE.map((person) => find(person.mail)?.roles)).toEqual([
      ['board'],
      ['rep'],
      ['rep'],
      ['office'],
      ['keeper', 'board'],
    ])
    expect(FIVE.map((person) => find(person.mail)?.groupId)).toEqual([null, 'GDL-orti', 'GDL-semi', null, null])
    expect(FIVE.map((person) => find(person.mail)?.memberNumber)).toEqual(['12', '34', null, null, null])
    expect(Object.values(DEMO_EMAILS).map(find)).toEqual([null, null, null, null, null])
  })

  it('delle mail, nel KV restano solo le impronte', () => {
    const written = [...seedValues(now, readSeedPeople(JSON.stringify(FIVE))).values()].join('\n').toLowerCase()
    for (const person of FIVE) expect(written).not.toContain(normalizeEmail(person.mail))
  })

  it('senza il file restano le persone inventate, quelle delle prove E2E', () => {
    const find = finder(reserved(seedValues(now)))
    expect(Object.values(DEMO_EMAILS).map((email) => canEnter(find(email)))).toEqual([true, true, true, true, true])
  })

  it('vuole fra le persone i numeri socio che gli impegni inventati citano', () => {
    const people = readSeedPeople(
      JSON.stringify(FIVE.map((person, index) => (index ? person : { ...person, 'numero socio': 7 }))),
    )
    expect(() => seedValues(now, people)).toThrow(
      'Nel file manca il numero socio 12 (Direttivo), che gli impegni inventati citano: dallo a una delle persone.',
    )
  })

  it('un ruolo che il motore non conosce ferma il seed', () => {
    const people = readSeedPeople(JSON.stringify([...FIVE, { mail: 'uno@prova.test', ruoli: 'presidente' }]))
    expect(() => seedValues(now, people)).toThrow('il ruolo «presidente» non lo conosco')
  })
})

// T9: i cinque link inventati con cui le prove nel browser entrano dalla porta dei soci.
describe('i link inventati del seed', () => {
  const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
  const entry = (values: Map<string, string>) => parseEntrySnapshot(JSON.parse(values.get(ENTRY_KEY) ?? 'null'))
  const links = (values: Map<string, string>) => parseLinksSnapshot(JSON.parse(values.get(LINKS_KEY) ?? 'null'))

  it('sono cinque chiavi in chiaro, coi numeri soci del contratto con la vetrina', () => {
    expect(DEMO_LINKS).toEqual({
      member: { key: 'a'.repeat(30) + '01', memberNumber: '101' },
      rep: { key: 'a'.repeat(30) + '02', memberNumber: '34' },
      renewing: { key: 'a'.repeat(30) + '03', memberNumber: '102' },
      lapsed: { key: 'a'.repeat(30) + '04', memberNumber: '103' },
      retired: { key: 'a'.repeat(30) + '05', memberNumber: '101' },
    })
    for (const link of Object.values(DEMO_LINKS)) expect(isLinkKey(link.key)).toBe(true)
  })

  it('nell’elenco degli ingressi entrano il socio, il rappresentante e chi rinnova, ancora per 30 giorni; non chi è scaduto', () => {
    // Il 14/11/2026 a Roma: fra 30 giorni è il 14/12.
    expect(entry(seedValues(now))?.members).toEqual([
      { memberNumber: '34', until: '2027-03-31', linkVersion: 0 },
      { memberNumber: '101', until: '2027-03-31', linkVersion: expect.any(Number) },
      { memberNumber: '102', until: '2026-12-14', linkVersion: 0 },
    ])
  })

  it('fra le impronte ci sono i quattro link validi, anche quello di chi è scaduto, e non quello ritirato', () => {
    const found = links(seedValues(now))?.links ?? []
    const { member, rep, renewing, lapsed, retired } = DEMO_LINKS
    for (const link of [member, rep, renewing, lapsed])
      expect(found.find((item) => item.fingerprint === sha256Hex(link.key))).toMatchObject({
        memberNumber: link.memberNumber,
      })
    expect(found).toHaveLength(4)
    expect(found.map((item) => item.fingerprint)).not.toContain(sha256Hex(retired.key))
    for (const item of found) expect(item.expiresOn > '2028-01-01').toBe(true)
  })

  it('il link ritirato ha cambiato la versione dei link del suo socio', () => {
    const version = entry(seedValues(now))?.members.find((member) => member.memberNumber === '101')?.linkVersion
    expect(version).toBeGreaterThan(0)
    expect(version).toBeLessThan(now.getTime() / 1000)
  })

  it('le date si contano dal giorno del seed', () => {
    const later = entry(seedValues(new Date('2027-02-10T10:00:00Z')))?.members
    expect(later?.find((member) => member.memberNumber === '102')?.until).toBe('2027-03-12')
    expect(later?.find((member) => member.memberNumber === '101')?.until).toBe('2028-03-31')
  })

  it('nel KV non ci sono le chiavi in chiaro', () => {
    const written = [...seedValues(now).values()].join('\n')
    for (const link of Object.values(DEMO_LINKS)) expect(written).not.toContain(link.key)
  })

  it('l’istantanea del sito dice come si paga la quota', () => {
    const site = parseSiteSnapshot(JSON.parse(seedValues(now).get(SITE_KEY) ?? 'null'))
    expect(site?.dues).toEqual({ amount: 30, iban: 'IT60X0542811101000000123456' })
  })

  it('nel KV vero non vanno: le chiavi inventate sono in un repo pubblico, e aprirebbero la porta dei soci', () => {
    const remote = withoutDemoEntrance(seedValues(now))
    expect([...remote.keys()].sort()).toEqual([HELLO_KEY, MEMBERS_KEY, RESERVED_KEY, SITE_KEY].sort())
  })
})

describe('gli impegni dell’incaricato nel seed (T10, seconda parte)', () => {
  const site = () => parseSiteSnapshot(JSON.parse(seedValues(now).get(SITE_KEY) ?? 'null'))
  const one = (id: string) => site()?.commitments.find((commitment) => commitment.id === id)
  const nextYear = Number(romeDate(now).slice(0, 4)) + 1

  it('IMP-0013 è preso dal 101, con una nota di «A che punto sono»', () => {
    expect(one(DEMO_BOARD.mine)).toMatchObject({ status: 'taken', assigneeNumber: '101', deliveredOn: null })
    expect(one(DEMO_BOARD.mine)?.progress).toHaveLength(1)
  })

  it('IMP-0014 è in corso, del 102: il socio di Android', () => {
    expect(DEMO_BOARD.assignees[DEMO_BOARD.ongoing]).toBe('102')
    expect(one(DEMO_BOARD.ongoing)).toMatchObject({ status: 'ongoing', assigneeNumber: '102' })
  })

  it('IMP-0015 è consegnato, col giorno della consegna', () => {
    expect(one(DEMO_BOARD.delivered)).toMatchObject({ status: 'delivered', deliveredOn: romeDate(now) })
  })

  it('i tre li verifica il 12, la persona di DEMO_EMAILS.board, e sono dell’anno prossimo', () => {
    const snapshot = reserved(seedValues(now))
    expect(finder(snapshot)(DEMO_EMAILS.board)?.memberNumber).toBe('12')
    for (const id of [DEMO_BOARD.mine, DEMO_BOARD.ongoing, DEMO_BOARD.delivered]) {
      const commitment = snapshot?.commitments.find((candidate) => candidate.id === id)
      expect(commitment, id).toMatchObject({ verifierNumber: '12', year: nextYear })
    }
  })

  it('l’elenco di chi ha preso cosa, che la porta finta usa, è quello dell’istantanea', () => {
    for (const [id, number] of Object.entries(DEMO_BOARD.assignees)) {
      expect(one(id)?.assigneeNumber, id).toBe(number)
      expect(['taken', 'ongoing'], id).toContain(one(id)?.status)
    }
  })
})

describe('la pagina finta della segreteria nel seed', () => {
  it('in locale l’istantanea riservata ne ha l’indirizzo, così «Segreteria» compare in Io', () => {
    expect(DEMO_OFFICE_PAGE_URL).toBe('https://script.google.com/a/macros/example.org/s/demo-segreteria/exec')
    expect(reserved(seedValues(now))?.officePageUrl).toBe(DEMO_OFFICE_PAGE_URL)
  })

  it('nel KV vero non va: lì la riservata resta la stessa, senza quell’indirizzo', () => {
    const local = seedValues(now, FIVE)
    const remote = withoutDemoEntrance(local)
    expect([...remote.values()].some((value) => value.includes('script.google.com'))).toBe(false)
    expect(reserved(remote)).toEqual({ ...reserved(local), officePageUrl: null })
    expect(reserved(remote)?.people).toHaveLength(FIVE.length)
    // Gli altri valori passano come sono.
    for (const key of [HELLO_KEY, MEMBERS_KEY]) expect(remote.get(key)).toBe(local.get(key))
  })

  it('nel KV vero non vanno nemmeno l’IBAN d’esempio, i cantieri e gli impegni inventati: da T9 l’istantanea del sito la leggono i soci, e da T10 gli impegni hanno «Mi candido»', () => {
    const site = (values: Map<string, string>) => JSON.parse(values.get(SITE_KEY) ?? 'null') as Record<string, unknown>
    const local = seedValues(now, FIVE)
    const remote = withoutDemoEntrance(local)
    expect(site(local).dues).toMatchObject({ iban: expect.any(String) })
    expect(site(local).projects).not.toEqual([])
    expect(site(local).commitments).not.toEqual([])
    expect(site(remote)).toEqual({ ...site(local), dues: null, projects: [], commitments: [] })
    // L'istantanea resta leggibile dalla vetrina, e l'IBAN d'esempio non sta in nessun valore.
    expect(parseSiteSnapshot(site(remote))).not.toBeNull()
    const iban = DEMO_IBAN.replaceAll(' ', '')
    expect([...remote.values()].some((value) => value.replaceAll(' ', '').includes(iban))).toBe(false)
  })
})

describe('il file delle persone', () => {
  const read = (people: unknown) => () => readSeedPeople(typeof people === 'string' ? people : JSON.stringify(people))

  it('è una lista di persone in JSON', () => {
    expect(read('[{"mail": "uno@prova.test",')).toThrow('non si legge come JSON')
    expect(read([])).toThrow('almeno una persona')
    expect(read({ mail: 'uno@prova.test', ruoli: 'Direttivo' })).toThrow('almeno una persona')
    expect(read(['uno@prova.test'])).toThrow('La persona n. 1 non ha la forma giusta')
  })

  it('ogni persona ha mail e ruoli, e nient’altro che mail, ruoli, GdL e numero socio', () => {
    expect(read([{ ruoli: 'Direttivo' }])).toThrow('La persona n. 1: manca la mail.')
    expect(read([{ mail: 'uno', ruoli: 'Direttivo' }])).toThrow('La persona n. 1: la mail non ha la chiocciola.')
    expect(read([{ mail: 'uno@prova.test' }])).toThrow('La persona n. 1: mancano i ruoli.')
    expect(read([{ mail: 'uno@prova.test', ruoli: 'Direttivo', gdl: 'GDL-orti' }])).toThrow('«gdl» non la conosco')
    expect(read([{ mail: 'uno@prova.test', ruoli: 'Direttivo', 'numero socio': true }])).toThrow(
      'il numero socio va scritto come numero',
    )
  })

  it('chi è rappresentante ha uno dei GdL inventati', () => {
    expect(read([{ mail: 'uno@prova.test', ruoli: 'rappresentante' }])).toThrow(
      'La persona n. 1 è rappresentante: le serve uno dei GdL inventati, GDL-orti, GDL-semi',
    )
    expect(read([{ mail: 'uno@prova.test', ruoli: 'Rappresentante', GdL: 'Orti' }])).toThrow(
      'le serve uno dei GdL inventati',
    )
  })

  it('una mail compare una volta sola, anche con le maiuscole', () => {
    expect(
      read([
        { mail: 'uno@prova.test', ruoli: 'Direttivo' },
        { mail: 'due@prova.test', ruoli: 'segreteria' },
        { mail: ' UNO@prova.test', ruoli: 'segreteria' },
      ]),
    ).toThrow('La persona n. 3 ha la stessa mail della n. 1.')
  })

  it('nei messaggi non scrive le mail', () => {
    const messages = [
      '[{"mail": "uno@prova.test",',
      [{ mail: 'uno@prova.test' }],
      [{ mail: 'uno@prova.test', ruoli: 'rappresentante', GdL: 'due@prova.test' }],
      [{ mail: 'uno@prova.test', ruoli: 'Direttivo', 'numero socio': ['tre@prova.test'] }],
      [
        { mail: 'uno@prova.test', ruoli: 'Direttivo' },
        { mail: 'uno@prova.test', ruoli: 'Direttivo' },
      ],
    ].map((people) => {
      try {
        read(people)()
        return 'nessun errore'
      } catch (error) {
        return String(error)
      }
    })
    expect(messages.filter((message) => message === 'nessun errore' || message.includes('@'))).toEqual([])
  })
})
