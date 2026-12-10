// Il 18/11/2026 il titolare ha letto dal telefono «Sei referente di: GdL GdL di prova»: nel Foglio il gruppo era
// scritto «GdL di prova», e le pagine mettono «GdL» davanti al nome. Qui ogni gruppo è scritto col «GdL» davanti, come
// lo scrive chi compila il Foglio: nessuna pagina lo deve raddoppiare.
import type { ReservedSnapshot, SiteSnapshot } from '@bussola/condiviso'
import { describe, expect, it } from 'vitest'
import { EMAILS, requestPage, reservedFixture, SEMI_FOLDER, siteFixture, visibleText } from './testing.ts'
import { groupLabel } from './ui.tsx'

const written = (name: string) => `GdL ${name}`

/** L'istantanea riservata coi gruppi scritti «GdL …», anche dove un impegno li nomina; IMP-0005 preso da un gruppo. */
function reservedAsWritten(): ReservedSnapshot {
  const snapshot = reservedFixture()
  const names = new Set(snapshot.groups.map((group) => group.name))
  return {
    ...snapshot,
    groups: snapshot.groups.map((group) => ({ ...group, name: written(group.name) })),
    commitments: snapshot.commitments.map((item) => ({
      ...item,
      forLabel: names.has(item.forLabel) ? written(item.forLabel) : item.forLabel,
      assigneeRole: item.id === 'IMP-0005' ? '' : item.assigneeRole,
    })),
  }
}

/** L'istantanea del sito coi gruppi scritti «GdL …», e un link dei soli partecipanti di Semi e Biodiversità. */
function siteAsWritten(): SiteSnapshot {
  const snapshot = siteFixture()
  return {
    ...snapshot,
    groups: snapshot.groups.map((group) => ({ ...group, name: written(group.name) })),
    links: [...snapshot.links, SEMI_FOLDER],
  }
}

const text = async (path: string, email: string) =>
  visibleText((await requestPage(path, email, { reserved: reservedAsWritten(), site: siteAsWritten() })).html)

/** Quante volte la pagina dice «GdL GdL». */
const doubled = (page: string) => page.match(/GdL\s+GdL/gi)?.length ?? 0

describe('groupLabel', () => {
  it('mette «GdL» davanti al nome', () => {
    expect(groupLabel('Orti e Suoli')).toBe('GdL Orti e Suoli')
  })

  it('non lo raddoppia se il nome ce l’ha già, comunque sia scritto', () => {
    expect(groupLabel('GdL di prova')).toBe('GdL di prova')
    expect(groupLabel('gdl formazione')).toBe('GdL formazione')
    expect(groupLabel('GDL Comunicazione')).toBe('GdL Comunicazione')
    expect(groupLabel('  GdL   Semi e Biodiversità ')).toBe('GdL Semi e Biodiversità')
    expect(groupLabel('GdL\u00a0Orti e Suoli')).toBe('GdL Orti e Suoli')
  })

  it('lascia com’è un id usato al posto del nome, e una parola che comincia così', () => {
    expect(groupLabel('GDL-ortti')).toBe('GdL GDL-ortti')
    expect(groupLabel('GdLab')).toBe('GdL GdLab')
  })

  it('di un nome che è solo «GdL», o vuoto, resta «GdL»', () => {
    expect(groupLabel('GdL')).toBe('GdL')
    expect(groupLabel('')).toBe('GdL')
  })
})

describe('un gruppo scritto nel Foglio col «GdL» davanti', () => {
  it('nei Cantieri: il riquadro del rappresentante e ogni scheda', async () => {
    const page = await text('/cantieri', EMAILS.rep)
    expect(doubled(page)).toBe(0)
    expect(page).toContain('Sei referente di: GdL Orti e Suoli')
    expect(page).toContain('Scambio di semi autunnale GdL Semi e Biodiversità')
  })

  it('nella Home del rappresentante: «Il mio gruppo» e «Cosa succede»', async () => {
    const page = await text('/', EMAILS.rep)
    expect(doubled(page)).toBe(0)
    expect(page).toContain('Il mio gruppo: GdL Orti e Suoli')
    expect(page).toMatch(/Rete dei mercati contadini\s+GdL Orti e Suoli ·/)
  })

  it('nella Home di chi non è rappresentante: il prossimo incontro', async () => {
    const page = await text('/', EMAILS.board)
    expect(doubled(page)).toBe(0)
    expect(page).toContain('GdL Orti e Suoli')
  })

  it('nella Riservata: i cantieri da guardare e gli impegni', async () => {
    const page = await text('/riservata', EMAILS.board)
    expect(doubled(page)).toBe(0)
    expect(page).toContain('Preso · GdL Semi e Biodiversità')
    expect(page).toContain('GdL Comunicazione')
  })

  it('in Cerca: il cantiere trovato e il link che non si può aprire', async () => {
    const projects = await text('/cerca?q=semi', EMAILS.rep)
    expect(doubled(projects)).toBe(0)
    expect(projects).toContain('Scambio di semi autunnale GdL Semi e Biodiversità')
    const links = await text('/cerca?q=cartella', EMAILS.rep)
    expect(doubled(links)).toBe(0)
    expect(links).toContain('Cartella dei semi Lo aprono solo i partecipanti del GdL Semi e Biodiversità.')
  })

  it('nei Link: chi lo può aprire', async () => {
    const links = await text('/link', EMAILS.rep)
    expect(doubled(links)).toBe(0)
    expect(links).toContain('Cartella dei semenzai Lo aprono solo i partecipanti del GdL Orti e Suoli.')
    expect(links).toContain('Cartella dei semi Lo aprono solo i partecipanti del GdL Semi e Biodiversità.')
  })

  it('nei Gruppi il nome resta com’è scritto', async () => {
    const list = await text('/gruppi', EMAILS.rep)
    expect(doubled(list)).toBe(0)
    expect(list).toContain('GdL Semi e Biodiversità')
    const group = await text('/gruppi/GDL-semi', EMAILS.rep)
    expect(doubled(group)).toBe(0)
    expect(group).toContain('GdL Semi e Biodiversità')
  })
})
