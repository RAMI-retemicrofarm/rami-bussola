// Un giorno pieno, tutto inventato (TSd), per le prove dei gruppi della segreteria: il Foglio contenuti del banco dopo
// un giro del motore, il controllo del sito e la notte del calendario, come in salute.spec.ts, con tre adempimenti in
// ritardo e quattro scadenze in più nei prossimi 30 giorni. È il giorno su cui TSd ha misurato «Oggi» lungo 11,5
// schermate a 360 × 640.
import { romeDate, romeDateTime } from '@bussola/condiviso'
import { createHash, randomUUID } from 'node:crypto'
import { calendarHealth } from '../../motore/src/calendar.ts'
import { SHEETS } from '../../motore/src/content.ts'
import { runCycle, writeHealth } from '../../motore/src/cycle.ts'
import {
  DEMO_COMMITMENT_FORM_URL,
  DEMO_MEETING_PREFILL_URL,
  DEMO_PREFILL_URL,
  demoSheets,
} from '../../motore/src/demo.ts'
import { demoSociSheets } from '../../motore/src/demo-soci.ts'
import { BUSSOLA_URL, MEETING_FORM } from '../../motore/src/form.ts'
import { MANUAL_LIMITS } from '../../motore/src/limits.ts'
import { memoryCommitmentForm, memoryForm, memoryKv, memoryState, memoryWorkbook } from '../../motore/src/memory.ts'
import { siteHealth } from '../../motore/src/site-check.ts'
import { ADESSO } from './segreteria-motore.ts'

const GIORNO = 24 * 60 * 60 * 1000

/** Le scadenze in più: id, cosa, tipo, fra quanti giorni (meno, se passata), chi segue. */
const ALTRE: [string, string, string, number, string][] = [
  ['SCA-0101', 'Rendiconto del cinque per mille', 'adempimento', -9, 'il tesoriere'],
  ['SCA-0102', "Rinnovo dell'assicurazione dei volontari", 'adempimento', -2, 'il segretario'],
  ['SCA-0103', 'Verbale del Direttivo da firmare', 'adempimento', -1, 'il segretario'],
  ['SCA-0104', 'Iscrizioni al Raduno', 'evento', 4, 'il segretario'],
  ['SCA-0105', 'Bilancio preventivo', 'adempimento', 9, 'il tesoriere'],
  ['SCA-0106', 'Lettera ai soci di dicembre', 'misura', 14, 'il segretario'],
  ['SCA-0107', 'Domanda per il bando dei semi', 'bando', 25, 'il segretario'],
]

/** Il Foglio contenuti del giorno pieno. */
export function contenutiPieni(): Record<string, unknown[][]> {
  const contenuti = demoSheets(ADESSO)
  contenuti[SHEETS.manualChecks.name] = [
    [...SHEETS.manualChecks.columns],
    ...MANUAL_LIMITS.map(({ key, label }) =>
      key === 'requests' ? [label, '82.000', '02/11/2026', '04/11/2026'] : [label, '', '', ''],
    ),
  ]
  const scadenze = contenuti[SHEETS.deadlines.name]
  if (!scadenze) throw new Error('Il Foglio contenuti del banco non ha la scheda delle scadenze')
  for (const [id, cosa, tipo, giorni, chi] of ALTRE) {
    const valori: Record<string, unknown> = {
      id,
      cosa,
      tipo,
      data: new Date(ADESSO.getTime() + giorni * GIORNO),
      'chi segue (ruolo)': chi,
    }
    scadenze.push(SHEETS.deadlines.columns.map((colonna) => valori[colonna] ?? ''))
  }
  const workbook = memoryWorkbook(contenuti)
  runCycle({
    workbook,
    soci: memoryWorkbook(demoSociSheets()),
    form: memoryForm([], DEMO_PREFILL_URL),
    meetingForm: memoryForm([], DEMO_MEETING_PREFILL_URL, MEETING_FORM),
    commitmentForm: memoryCommitmentForm([], DEMO_COMMITMENT_FORM_URL),
    kv: memoryKv(),
    state: memoryState(),
    scope: 'prova',
    sha256Hex: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    randomKey: () => randomUUID().replaceAll('-', ''),
    now: ADESSO,
  })
  writeHealth({ workbook, now: ADESSO }, [
    siteHealth(BUSSOLA_URL, {
      status: 302,
      location: 'https://esempio.cloudflareaccess.com/cdn-cgi/access/login/anteprima.rami-bussola.pages.dev',
    }),
    calendarHealth({ created: 0, updated: 0, removed: 0 }),
  ])
  return contenuti
}
