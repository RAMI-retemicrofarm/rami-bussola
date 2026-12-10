// Chi può lanciare le funzioni globali del motore. La pagina della segreteria gira «Esegui come: io» per chiunque nel
// dominio, e con `google.script.run` chiunque l'apra può chiamare ogni globale come l'account della Bussola (ADR 0004):
// tutte, tranne doGet e le office* (che rifanno il controllo di «Accessi»), passano da qui.
import { normalizeEmail } from '@bussola/condiviso'

/** Gli account e i trigger del progetto, da Session e ScriptApp; la pausa e il registro, per richiedere i trigger. */
export type Callers = {
  /** Chi lancia: dall'editor è chi l'ha aperto, da `google.script.run` chi usa la pagina. */
  activeEmail(): string
  /** Come chi gira lo script: l'account della Bussola. */
  effectiveEmail(): string
  /** Gli id dei trigger del progetto, `getUniqueId()`. */
  triggerIds(): string[]
  /** La pausa prima di richiedere i trigger: `Utilities.sleep`. */
  pause(ms: number): void
  /** Una riga nel registro delle esecuzioni: `console.log`. */
  log(line: string): void
}

export const CALLER_REFUSED =
  'Questa funzione la lancia solo il motore, o chi cura la Bussola dall’editor, entrato con l’account della Bussola.'

/**
 * Le pause prima di richiedere i trigger, quando Google non dà l'elenco: il 4/12/2026 alle 01:46 non l'ha dato, e il
 * lavoro di notte si è fermato (rammendo, scelta del titolare del 4/12). Due richieste in più, dopo 10 e dopo 30
 * secondi: con un errore che arriva dopo 34 secondi, come quella notte, al più 2 minuti e 20 prima di fermarsi.
 * Valgono solo per i trigger di una volta al giorno e per il registro di «Accessi» (motore.ts): gli altri recuperano
 * al giro dopo, e il giro misura i suoi 5 minuti da quando pubblica, non da quando l'esecuzione parte.
 */
export const TRIGGER_RETRY_PAUSES_MS: readonly number[] = [10_000, 30_000]

/** Dall'editor: chi lancia è l'account che fa girare lo script. Un account vuoto non passa. */
export function editorOnly(callers: Callers): void {
  const active = normalizeEmail(callers.activeEmail())
  if (!active || active !== normalizeEmail(callers.effectiveEmail())) throw new Error(CALLER_REFUSED)
}

/**
 * Da un trigger: l'evento porta il `triggerUid` di un trigger del progetto, che da fuori non si indovina. Non si guarda
 * l'account, perché nei trigger del Modulo e del Foglio l'account attivo può essere chi ha compilato o modificato.
 * Senza `triggerUid` valgono le regole dell'editor, così si lanciano anche a mano. Se Google non dà l'elenco dei
 * trigger, lo si richiede dopo ognuna delle `pauses`; senza l'elenco non passa niente: resta l'errore di Google.
 */
export function triggerOrEditor(callers: Callers, event: unknown, pauses: readonly number[] = []): void {
  const uid = typeof event === 'object' && event !== null ? (event as { triggerUid?: unknown }).triggerUid : undefined
  if (typeof uid === 'string' && uid && projectTriggerIds(callers, pauses).indexOf(uid) !== -1) return
  editorOnly(callers)
}

/** I trigger del progetto; dopo l'ultima pausa l'errore di Google esce com'è, e la chiamata si ferma. */
function projectTriggerIds(callers: Callers, pauses: readonly number[]): string[] {
  for (let attempt = 0; ; attempt++) {
    try {
      return callers.triggerIds()
    } catch (error) {
      const pause = pauses[attempt]
      if (pause === undefined) throw error
      const problem = error instanceof Error ? error.message : String(error)
      callers.log(`Google non dà l’elenco dei trigger (${problem}): riprovo fra ${pause / 1000} secondi.`)
      callers.pause(pause)
    }
  }
}
