// Chi entra nella Riservata: dalla mail del JWT di Access all'impronta, e dall'impronta alla persona
// dell'istantanea riservata, con ruoli e GdL. La mail non esce dalla Function.
import {
  bytesToHex,
  ENTRY_KEY,
  LINKS_KEY,
  MEMBERS_KEY,
  normalizeEmail,
  parseEntrySnapshot,
  parseLinksSnapshot,
  parseMembersSnapshot,
  parseReservedSnapshot,
  parseSiteSnapshot,
  RESERVED_KEY,
  SITE_KEY,
  type EntrySnapshot,
  type LinksSnapshot,
  type MembersSnapshot,
  type ReservedPerson,
  type ReservedSnapshot,
  type SiteSnapshot,
} from '@bussola/condiviso'

export async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}

export async function findPerson(email: string, snapshot: ReservedSnapshot | null): Promise<ReservedPerson | null> {
  if (!email || !snapshot) return null
  const fingerprint = await sha256Hex(normalizeEmail(email))
  return snapshot.people.find((person) => person.fingerprint === fingerprint) ?? null
}

/** Chi entra: la regola sta in `@bussola/condiviso`, perché la usa anche il seed dell'anteprima. */
export { canEnter } from '@bussola/condiviso'

/** Il GdL del rappresentante: i suoi tasti («Aggiorna il tuo gruppo», «Aggiungi un incontro») stanno su pages.dev. */
export const repGroupId = (person: ReservedPerson | null) => (person?.roles.includes('rep') ? person.groupId : null)

/** L'istantanea riservata da KV; null se non c'è o non ha la forma giusta. */
export async function loadReserved(kv: KVNamespace): Promise<ReservedSnapshot | null> {
  try {
    return parseReservedSnapshot(await kv.get(RESERVED_KEY, 'json'))
  } catch {
    return null
  }
}

/** L'istantanea del sito da KV; null se non c'è o non ha la forma giusta. */
export async function loadSite(kv: KVNamespace): Promise<SiteSnapshot | null> {
  try {
    return parseSiteSnapshot(await kv.get(SITE_KEY, 'json'))
  } catch {
    return null
  }
}

/** L'istantanea dei soci da KV, i soli numeri (da T4); null se non c'è o non ha la forma giusta. */
export async function loadMembers(kv: KVNamespace): Promise<MembersSnapshot | null> {
  try {
    return parseMembersSnapshot(await kv.get(MEMBERS_KEY, 'json'))
  } catch {
    return null
  }
}

/** L'elenco degli ingressi da KV (T9): chi entra, fino a quando; null se non c'è o non ha la forma giusta. */
export async function loadEntry(kv: KVNamespace): Promise<EntrySnapshot | null> {
  try {
    return parseEntrySnapshot(await kv.get(ENTRY_KEY, 'json'))
  } catch {
    return null
  }
}

/** Le impronte dei link personali da KV (T9); null se non ci sono o non hanno la forma giusta. */
export async function loadLinks(kv: KVNamespace): Promise<LinksSnapshot | null> {
  try {
    return parseLinksSnapshot(await kv.get(LINKS_KEY, 'json'))
  } catch {
    return null
  }
}

/**
 * Ciò che Home, Cantieri, Gruppi e Cerca leggono dei lavori in corso. Su pages.dev è l'istantanea riservata; sugli
 * indirizzi dei soci si fa dall'istantanea del sito, e la riservata non arriva mai alla pagina.
 */
export type Works = Pick<ReservedSnapshot, 'staleDays' | 'groups' | 'projects' | 'meetings'>

/**
 * I lavori in corso come li vede un socio: i cantieri aperti del sito, senza i Moduli per aggiornarli, e senza gli
 * incontri non aperti ai soci, che il sito non ha. I giorni per «fermo» sono quelli delle Impostazioni, come nella
 * Riservata. Null se l'istantanea del sito non c'è.
 */
export function memberWorks(site: SiteSnapshot | null): Works | null {
  if (!site) return null
  return {
    staleDays: site.staleDays,
    groups: site.groups.map(({ id, name }) => ({ id, name, newProjectUrl: null, newMeetingUrl: null })),
    projects: site.projects.map((project) => ({ ...project, updateUrl: null })),
    meetings: [],
  }
}
