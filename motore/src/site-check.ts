// Il controllo del sito (T11b), per la riga «Sito della Bussola» di «Salute»: una volta all'ora, una richiesta come la
// farebbe un browser che non è ancora entrato. Il sito sta dietro Cloudflare Access, quindi la risposta buona è il
// rinvio alla pagina di Access: dice che il sito risponde, che il certificato vale (Google rifiuta gli altri) e che
// Access è davanti. Una risposta senza il rinvio vuol dire che Access non chiede la mail: le pagine riservate restano
// chiuse (la vetrina vuole la firma di Access), ma nessuno riesce a entrare, e la riga è rossa. Un errore del server,
// o nessuna risposta, è da guardare e si riprova. Il motore non segue il rinvio e non legge niente del sito.
import { HEALTH, type HealthRow } from './cycle.ts'
import type { PublishState } from './publish.ts'

/** L'ora dell'ultimo controllo, nelle proprietà dello script. */
export const SITE_STATE_KEY = 'sito:controllo'

/** Una volta all'ora. */
export const SITE_EVERY_MS = 60 * 60_000

/** Se il giro è cominciato da più di due minuti, il controllo aspetta il giro dopo. */
export const SITE_LATE_MS = 2 * 60_000

/** La risposta del sito, o perché non ce n'è stata una. */
export type SiteAnswer = { status: number; location: string } | { error: string }

export type SiteCheckDeps = {
  /** L'indirizzo della vetrina (BUSSOLA_URL). */
  url: string
  /** La richiesta, senza seguire i rinvii; lancia se non si arriva al sito. */
  probe: (url: string) => { status: number; location: string }
  state: PublishState
  now: Date
  /** Quando è cominciato il giro: se è tardi, il controllo aspetta. */
  cycleStartedAt?: Date
}

export type SiteCheckOutcome = { kind: 'late' } | { kind: 'notDue' } | { kind: 'done'; row: HealthRow }

const ACCESS_LOGIN = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\//i

/** Quanto di un errore finisce in «Salute». */
const PROBLEM_CHARS = 160
/** L'errore in breve, senza il punto in fondo: il punto lo mette la nota. */
const sentence = (error: string) => error.slice(0, PROBLEM_CHARS).replace(/[\s.]+$/, '')

/** Un errore che dura non lo sistema chi legge «Oggi». */
const TELL_DEVELOPER = 'Se resta così, avvisa lo sviluppatore.'

/** La riga di «Salute», dalla risposta del sito. */
export function siteHealth(url: string, answer: SiteAnswer): HealthRow {
  const piece = HEALTH.siteUp
  const host = url.replace(/^https?:\/\//, '')
  if ('error' in answer)
    return {
      piece,
      status: 'da guardare',
      note: `${host} non risponde: ${sentence(answer.error)}. Riprovo fra un’ora. ${TELL_DEVELOPER}`,
    }
  if (answer.status >= 500)
    return {
      piece,
      status: 'da guardare',
      note: `${host} ha risposto ${answer.status}: un errore del server. Riprovo fra un’ora. ${TELL_DEVELOPER}`,
    }
  if (ACCESS_LOGIN.test(answer.location))
    return { piece, status: 'a posto', note: `${host} risponde, e Access chiede chi sei.` }
  return {
    piece,
    status: 'ferma',
    note:
      `Urgente: ${host} risponde ${answer.status} senza passare da Access, la porta che chiede la mail. Le pagine ` +
      'riservate restano chiuse, ma nessuno riesce a entrare. Guarda subito l’applicazione «rami-bussola» in ' +
      'Cloudflare Access e avvisa lo sviluppatore.',
  }
}

/** Al più una volta all'ora; un errore diventa la riga, e non ferma il giro. */
export function runSiteCheck(deps: SiteCheckDeps): SiteCheckOutcome {
  const { state, now } = deps
  if (deps.cycleStartedAt && now.getTime() - deps.cycleStartedAt.getTime() > SITE_LATE_MS) return { kind: 'late' }
  const since = now.getTime() - Date.parse(state.get(SITE_STATE_KEY) ?? '')
  if (since >= 0 && since < SITE_EVERY_MS) return { kind: 'notDue' }
  let answer: SiteAnswer
  try {
    answer = deps.probe(deps.url)
  } catch (error) {
    answer = { error: error instanceof Error ? error.message : String(error) }
  }
  state.set(SITE_STATE_KEY, now.toISOString())
  return { kind: 'done', row: siteHealth(deps.url, answer) }
}
