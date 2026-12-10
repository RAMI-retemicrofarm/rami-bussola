import { describe, expect, it } from 'vitest'
import {
  commitmentCoverage,
  coverageLabel,
  isCommitmentId,
  isCovered,
  isPublicStatus,
  parseReservedCommitment,
  PROGRESS_SHOWN,
  parseSiteCommitment,
  toCover,
  type CommitmentStatus,
  type ReservedCommitment,
  type SiteCommitment,
} from './commitments.ts'

const commitment = (status: CommitmentStatus, outcome: ReservedCommitment['outcome'] = null, year = 2026) => ({
  status,
  outcome,
  year,
})

/** I sette impegni dell'anno dei criteri di T6. */
const SEVEN = [
  commitment('toWrite'),
  commitment('proposed'),
  commitment('rejected'),
  commitment('open'),
  commitment('taken'),
  commitment('closed', 'completed'),
  commitment('closed', 'withdrawn'),
]

describe('da coprire e coperti', () => {
  it('dati sette impegni dell’anno: da coprire 5, coperti 2', () => {
    expect(SEVEN.filter(toCover)).toHaveLength(5)
    expect(SEVEN.filter(isCovered)).toHaveLength(2)
    expect(commitmentCoverage(SEVEN, 2026)).toEqual({ covered: 2, toCover: 5, percent: 40 })
    expect(coverageLabel(commitmentCoverage(SEVEN, 2026))).toBe('Impegni coperti: 2 su 5 (40%)')
  })

  it('i revocati e i ritirati escono da entrambi i termini; «da scrivere» si deve coprire', () => {
    for (const outcome of ['revoked', 'withdrawn'] as const) {
      expect(toCover(commitment('closed', outcome))).toBe(false)
      expect(isCovered(commitment('closed', outcome))).toBe(false)
    }
    expect(toCover(commitment('toWrite'))).toBe(true)
    expect(isCovered(commitment('toWrite'))).toBe(false)
  })

  it('coperto è preso, in corso, consegnato, o chiuso completato', () => {
    for (const status of ['taken', 'ongoing', 'delivered'] as const) expect(isCovered(commitment(status))).toBe(true)
    for (const status of ['toWrite', 'proposed', 'approved', 'open', 'rejected'] as const)
      expect(isCovered(commitment(status))).toBe(false)
  })

  it('un impegno vivo conta nell’anno in corso, anche se è degli anni prima; un chiuso solo nel suo anno', () => {
    const before = [
      commitment('taken', null, 2025),
      commitment('toWrite', null, 2025),
      commitment('closed', 'completed', 2025),
      commitment('rejected', null, 2025),
    ]
    expect(commitmentCoverage([...SEVEN, ...before], 2026)).toEqual({ covered: 3, toCover: 7, percent: 43 })
    // Un impegno scritto per l'anno dopo non conta ancora.
    expect(commitmentCoverage([...SEVEN, commitment('taken', null, 2027)], 2026).toCover).toBe(5)
    expect(commitmentCoverage([], 2026)).toEqual({ covered: 0, toCover: 0, percent: null })
  })

  it('sul sito solo aperto, preso, in corso e consegnato: i chiusi restano nella Riservata', () => {
    expect(
      (
        ['toWrite', 'proposed', 'approved', 'open', 'taken', 'ongoing', 'delivered', 'closed', 'rejected'] as const
      ).filter(isPublicStatus),
    ).toEqual(['open', 'taken', 'ongoing', 'delivered'])
  })
})

const reserved: ReservedCommitment = {
  id: 'IMP-0001',
  year: 2026,
  title: 'La cura della Bussola',
  status: 'proposed',
  outcome: null,
  rejectionReason: '',
  what: 'Tenere in ordine la piattaforma.',
  forLabel: 'Comunicazione',
  groupId: 'GDL-comunicazione',
  days: 12,
  until: '2027-06-30',
  term: 'ongoing',
  deliverables: 'Un resoconto ogni tre mesi.',
  verifierNumber: '12',
  pay: 'paid',
  fee: 1200,
  feeVisible: false,
  proposedBy: '34',
  proposedOn: '2026-10-20',
  coordinationOn: null,
  ratifiedOn: null,
  howToLeave: 'Con un mese di preavviso.',
  howToRevoke: 'Il Direttivo, sentito il Coordinamento.',
  assigneeNumber: null,
  assigneeRole: '',
  substituteNumber: null,
  planned: 1200,
  spent: null,
  progress: [],
  deliveredOn: null,
  closedOn: null,
}

describe('la forma degli impegni da KV', () => {
  it('un impegno della Riservata si rilegge com’è', () => {
    expect(parseReservedCommitment(JSON.parse(JSON.stringify(reserved)))).toEqual(reserved)
  })

  it('uno stato, un tipo o una retribuzione sconosciuti scartano l’impegno', () => {
    expect(parseReservedCommitment({ ...reserved, status: 'sospeso' })).toBeNull()
    expect(parseReservedCommitment({ ...reserved, term: 'ogni tanto' })).toBeNull()
    expect(parseReservedCommitment({ ...reserved, pay: 'in natura' })).toBeNull()
  })

  it('sul sito solo gli stati che vedono i soci, e il compenso solo se c’è', () => {
    const site: SiteCommitment = {
      id: 'IMP-0007',
      title: 'Banco dei semi',
      what: 'Curare il banco agli scambi.',
      forLabel: 'Semi e Biodiversità',
      groupId: 'GDL-semi',
      status: 'taken',
      days: 6,
      until: '2027-03-31',
      term: 'project',
      pay: 'expenses',
      fee: null,
      assigneeNumber: '34',
      assigneeRole: 'una persona di Semi e Biodiversità',
      deliverables: 'Il banco a ogni scambio, con l’elenco dei semi.',
      verifierRole: 'Direttivo',
      proposerRole: 'rappresentante',
      proposedOn: '2026-09-01',
      coordinationOn: '2026-09-10',
      ratifiedOn: '2026-09-20',
      howToLeave: 'Con un mese di preavviso.',
      howToRevoke: 'Il Direttivo, sentito il Coordinamento.',
      progress: [{ on: '2026-11-20', text: 'Il banco c’era allo scambio di novembre.' }],
      deliveredOn: null,
    }
    expect(parseSiteCommitment(JSON.parse(JSON.stringify(site)))).toEqual(site)
    expect(parseSiteCommitment({ ...site, status: 'proposed' })).toBeNull()
    expect(parseSiteCommitment({ ...site, status: 'closed', outcome: 'revoked' })).toBeNull()
  })

  it('sul sito la scheda in sette blocchi: chi verifica e chi propone col ruolo, o null', () => {
    const site = parseSiteCommitment({
      id: 'IMP-0006',
      title: 'Mappa dei semenzai',
      what: '',
      forLabel: 'Orti e Suoli',
      groupId: 'GDL-orti',
      status: 'open',
      days: 5,
      until: null,
      term: 'project',
      pay: 'volunteer',
      fee: null,
      assigneeNumber: null,
      assigneeRole: '',
      deliverables: '',
      verifierRole: '',
      proposerRole: null,
      proposedOn: null,
      coordinationOn: 'ieri',
      ratifiedOn: '2026-10-24',
      howToLeave: '',
      howToRevoke: '',
    })
    expect(site).toMatchObject({ verifierRole: null, proposerRole: null, proposedOn: null, coordinationOn: null })
    expect(site?.ratifiedOn).toBe('2026-10-24')
  })

  it('sul sito un impegno senza la data di ratifica, o senza i testi della scheda, si scarta', () => {
    const base = {
      id: 'IMP-0006',
      title: 'Mappa dei semenzai',
      what: '',
      forLabel: '',
      groupId: null,
      status: 'open',
      days: null,
      until: null,
      term: null,
      pay: null,
      fee: null,
      assigneeNumber: null,
      assigneeRole: '',
      deliverables: '',
      verifierRole: null,
      proposerRole: null,
      proposedOn: null,
      coordinationOn: null,
      ratifiedOn: '2026-10-24',
      howToLeave: '',
      howToRevoke: '',
    }
    expect(parseSiteCommitment(base)).not.toBeNull()
    for (const ratifiedOn of [null, '', '24/10/2026', undefined]) {
      expect(parseSiteCommitment({ ...base, ratifiedOn })).toBeNull()
    }
    for (const field of ['deliverables', 'howToLeave', 'howToRevoke']) {
      expect(parseSiteCommitment({ ...base, [field]: null })).toBeNull()
    }
  })
})

describe('«A che punto sono» e la consegna, da KV', () => {
  const held: ReservedCommitment = {
    ...reserved,
    id: 'IMP-0003',
    status: 'delivered',
    ratifiedOn: '2026-10-01',
    assigneeNumber: '7',
    progress: [
      { on: '2026-11-20', text: 'Consegnate le mappe.' },
      { on: '2026-11-02', text: 'Fatte le prime due mappe.' },
    ],
    deliveredOn: '2026-11-20',
  }
  const site = parseSiteCommitment({ ...held, verifierRole: 'Direttivo', proposerRole: null })

  it('la Riservata e il sito rileggono le note, il giorno della consegna e quello della chiusura come sono', () => {
    const closed = { ...held, status: 'closed' as const, outcome: 'completed' as const, closedOn: '2026-11-22' }
    expect(parseReservedCommitment(JSON.parse(JSON.stringify(closed)))).toEqual(closed)
    expect(site?.progress).toEqual(held.progress)
    expect(site?.deliveredOn).toBe('2026-11-20')
    expect(site).not.toHaveProperty('closedOn')
  })

  it('un’istantanea di prima della seconda parte di T10 si legge senza note, senza consegna e senza chiusura', () => {
    const { progress, deliveredOn, closedOn, ...before } = held
    expect([progress.length, deliveredOn, closedOn]).toEqual([2, '2026-11-20', null])
    expect(parseReservedCommitment(before)).toMatchObject({ progress: [], deliveredOn: null, closedOn: null })
    expect(parseSiteCommitment({ ...before, verifierRole: null, proposerRole: null })).toMatchObject({
      progress: [],
      deliveredOn: null,
    })
  })

  it('una nota col testo che non passa la pulizia, o col giorno fuori forma, si scarta; le altre restano', () => {
    const progress = [
      { on: '2026-11-21', text: 'Scrivimi a socia@example.org' },
      { on: '2026-11-20', text: ' Con lo spazio davanti.' },
      { on: '2026-11-19', text: 'ok' },
      { on: '19/11/2026', text: 'Il giorno scritto a mano.' },
      { on: '2026-02-30', text: 'Un giorno che non c’è.' },
      { on: '2026-11-18', text: 7 },
      { on: '2026-11-18', text: 'Con un campo in più.', by: '7' },
      'Una nota che non è una scheda.',
      null,
      { on: '2026-11-02', text: 'Fatte le prime due mappe.' },
    ]
    const kept = [{ on: '2026-11-02', text: 'Fatte le prime due mappe.' }]
    expect(parseReservedCommitment({ ...held, progress })?.progress).toEqual(kept)
    expect(parseSiteCommitment({ ...site, progress })?.progress).toEqual(kept)
  })

  it('al più 10 note: le prime, che sono le più nuove', () => {
    expect(PROGRESS_SHOWN).toBe(10)
    const progress = Array.from({ length: 12 }, (_, i) => ({
      on: `2026-11-${String(30 - i).padStart(2, '0')}`,
      text: `Nota numero ${i + 1}.`,
    }))
    expect(parseReservedCommitment({ ...held, progress })?.progress).toEqual(progress.slice(0, 10))
    expect(parseSiteCommitment({ ...site, progress })?.progress).toEqual(progress.slice(0, 10))
  })

  it('note che non sono un elenco, e giorni fuori forma, valgono vuoti', () => {
    for (const progress of [null, 'Fatte le mappe.', { on: '2026-11-02', text: 'Fatte le mappe.' }])
      expect(parseReservedCommitment({ ...held, progress })?.progress).toEqual([])
    for (const day of ['', '20/11/2026', 20261120, '2026-11-31']) {
      expect(parseReservedCommitment({ ...held, deliveredOn: day, closedOn: day })).toMatchObject({
        deliveredOn: null,
        closedOn: null,
      })
      expect(parseSiteCommitment({ ...site, deliveredOn: day })?.deliveredOn).toBeNull()
    }
  })
})

describe('isCommitmentId', () => {
  it('l’id come lo scrive la segreteria: IMP- e le cifre', () => {
    for (const id of ['IMP-0001', 'IMP-12']) expect(isCommitmentId(id)).toBe(true)
    for (const id of ['', 'IMP-', 'imp-0001', 'IMP-0001 ', 'IMP-00a1', 'CAN-0001', 1]) {
      expect(isCommitmentId(id)).toBe(false)
    }
  })
})
