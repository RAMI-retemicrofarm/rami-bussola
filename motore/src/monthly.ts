// L'automatismo mensile della segreteria (T4), dal trigger di ogni notte insieme alla chiusura dell'uso: il primo del
// mese, o la prima notte utile, crea la scadenza «misura» del mese e salva il libro soci nel Drive. Se la copia non
// riesce, lo stato del libro lo dice in «Oggi» e la notte dopo ci riprova. Da T10, ogni notte, scrive in «Uso» le
// richieste di partecipare a un GdL del mese prima, se la riga non c'è ancora. Da T8 c'è la pulizia dei dati scaduti
// (cleanup.ts), con uno stato suo: gira anche quando il resto non riesce. Tutto entra come parametro.
import type { CalendarDate } from '@bussola/condiviso'
import { ensureMeasureDeadline, measureDeadlineId, monthOf } from './agenda.ts'
import { runCleanup, type CleanupDeps } from './cleanup.ts'
import type { ToCalendarDate, Workbook } from './content.ts'
import type { PublishState } from './publish.ts'
import { registerName, saveMemberRegister, type RegisterStore } from './register.ts'
import { writeJoinRequestsUsage } from './usage.ts'

export const MONTHLY_STATE_KEY = 'segreteria:mensile'

export type MonthlyDeps = {
  /** Il Foglio contenuti, per «Scadenze». */
  content: Workbook
  /** Il Foglio soci, per il libro. */
  soci: Workbook
  state: PublishState
  today: CalendarDate
  toCalendarDate: ToCalendarDate
  store: RegisterStore
  /** Da T8: la pulizia dei dati scaduti. */
  cleanup?: CleanupDeps
}

export type MonthlyReport = { ran: boolean; lines: string[] }

export function runMonthly(deps: MonthlyDeps): MonthlyReport {
  const month = monthOf(deps.today)
  if (!month) return { ran: false, lines: [] }
  const reports: MonthlyReport[] = []
  try {
    reports.push(officeMonth(deps, month))
  } finally {
    // Dopo il resto, e anche se il resto si è fermato: una scheda che non si legge non tiene i dati scaduti.
    if (deps.cleanup) reports.push(runCleanup(deps.cleanup))
  }
  return { ran: reports.some((report) => report.ran), lines: reports.flatMap((report) => report.lines) }
}

/** La scadenza «misura», le richieste GdL in «Uso» e il libro soci. */
function officeMonth(deps: MonthlyDeps, month: string): MonthlyReport {
  // Le richieste GdL del mese prima si ricontrollano ogni notte, fuori dallo stato del mese: la riga già scritta non si
  // riscrive, e una che non si poteva scrivere (la colonna «richieste» prima di setupBussola) arriva la notte dopo,
  // invece di perdersi per sempre (revisione di T10, seconda parte).
  const usage = writeJoinRequestsUsage(deps.content, deps.today, deps.toCalendarDate)
  if (deps.state.get(MONTHLY_STATE_KEY) === month) return { ran: false, lines: usage }
  const lines: string[] = []
  if (ensureMeasureDeadline(deps.content, month))
    lines.push(`Scadenza «misura» di ${month} creata: ${measureDeadlineId(month)}.`)
  lines.push(...usage)
  const register = saveMemberRegister({
    workbook: deps.soci,
    toCalendarDate: deps.toCalendarDate,
    today: deps.today,
    store: deps.store,
    state: deps.state,
  })
  if (register.failedOn === deps.today) {
    lines.push(`Libro soci non salvato: ${register.error}. Ci riprovo domani notte.`)
    return { ran: true, lines }
  }
  lines.push(`Libro soci salvato nel Drive: «${registerName(deps.today)}».`)
  deps.state.set(MONTHLY_STATE_KEY, month)
  return { ran: true, lines }
}
