import type { EntryMember, ReservedPerson, ReservedSnapshot } from '@bussola/condiviso'

export type BussolaEnv = {
  /**
   * SESSION_SECRET è un segreto di Pages, non una variabile di wrangler.jsonc: firma il cookie dei soci (ADR 0003).
   * Se manca, sugli indirizzi dei soci non entra nessuno.
   * PORTA_URL e PORTA_SECRET sono segreti di Pages anche loro: l'indirizzo della porta di servizio e il segreto che
   * firma le richieste verso di lei (ADR 0003). Se ne manca uno, «Mandami un nuovo link» dice che non è partito.
   */
  Bindings: CloudflareBindings & { SESSION_SECRET?: string; PORTA_URL?: string; PORTA_SECRET?: string }
  Variables: {
    /** La mail del JWT di Access; in locale, quella di prova. Non esce dalla Function. */
    accessEmail: string
    reserved: ReservedSnapshot | null
    /** La persona di «Persone della Riservata», se c'è. Sugli indirizzi dei soci è sempre null. */
    person: ReservedPerson | null
    /** Il socio entrato dal suo link, sugli indirizzi dei soci; null su pages.dev. */
    member: EntryMember | null
  }
}
