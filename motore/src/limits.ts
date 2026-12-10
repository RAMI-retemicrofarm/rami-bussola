// I limiti dei servizi gratuiti (vincolo: un budget fino a 10 € al mese), che «Salute» segna in giallo dall'80%. Due li
// legge il motore da sé: le mail del giorno (mail-count.ts) e le persone in Access (access.ts). Gli altri quattro li
// legge una persona una volta al mese, e li scrive nella scheda «Controlli a mano» del Foglio contenuti: il token di
// Cloudflare tocca solo KV, e Backblaze e GitHub non si vedono da qui. Qui sta solo la regola, senza Fogli.
import { daysBetween, type CalendarDate } from '@bussola/condiviso'
import {
  ContentError,
  readAmount,
  readCalendarDate,
  readTable,
  SHEETS,
  text,
  type Table,
  type ToCalendarDate,
  type Workbook,
} from './content.ts'
import type { HealthRow } from './cycle.ts'
import { italianDate } from './receipt.ts'

/** Da qui, compreso, un limite è in giallo. */
export const LIMIT_WATCH_PERCENT = 80

/** Il piano gratuito di Access tiene 50 persone. */
export const ACCESS_SEATS = 50

/** Google lascia mandare 1.500 mail al giorno, contate per destinatario. */
export const MAIL_DAILY_LIMIT = 1_500

/** Vero dall'80% compreso. Senza moltiplicare per 0,8, che coi decimali sposterebbe il confine. */
export const nearLimit = (value: number, max: number): boolean => value * 100 >= max * LIMIT_WATCH_PERCENT

/**
 * La percentuale intera, troncata: con 79,99% non si legge 80%, ed è d'accordo con `nearLimit`. Prima di troncare si
 * arrotonda a nove decimali, perché in virgola mobile 4,1 × 100 fa 409,99999999999994, e si leggerebbe 40%.
 */
export const percentOf = (value: number, max: number): number => Math.floor(Number(((value * 100) / max).toFixed(9)))

/** «82.000», «7,5»: i punti delle migliaia e la virgola dei decimali, senza i formati di Intl. */
export const italianNumber = (value: number): string => {
  const [whole = '0', decimals] = String(value).split('.')
  const grouped = whole.replace(/\B(?=(?:\d{3})+$)/g, '.')
  return decimals ? `${grouped},${decimals}` : grouped
}

/** «82.000 su 100.000 (82%)», «7,5 GB su 10 GB (75%)». */
export function shareText(value: number, max: number, unit = ''): string {
  const measure = (amount: number) => `${italianNumber(amount)}${unit ? ` ${unit}` : ''}`
  return `${measure(value)} su ${measure(max)} (${percentOf(value, max)}%)`
}

export type ManualLimit = {
  key: 'requests' | 'kvWrites' | 'b2' | 'actions'
  /** Il nome nella scheda «Controlli a mano», come lo cerca il motore. */
  label: string
  /** La sua riga di «Salute». */
  piece: string
  max: number
  unit: string
  /** I limiti del giorno vogliono il giorno peggiore del mese. */
  daily: boolean
  /** Solo lo spazio ha i decimali: negli altri una virgola è il separatore delle migliaia di un pannello in inglese. */
  decimals: boolean
  /** Cosa succede al limite: si dice dall'80%. */
  warning: string
}

/** Oltre questi giorni senza un controllo, la riga torna da guardare. Un mese, più dieci giorni. */
export const MANUAL_CHECK_DAYS = 40

export const MANUAL_LIMITS: readonly ManualLimit[] = [
  {
    key: 'requests',
    label: 'richieste al sito in un giorno',
    piece: 'Richieste al sito nel giorno peggiore (a mano)',
    max: 100_000,
    unit: '',
    daily: true,
    decimals: false,
    warning: 'A 100.000 il sito smette di rispondere fino alla notte.',
  },
  {
    key: 'kvWrites',
    label: 'scritture sul sito in un giorno',
    piece: 'Scritture sul sito nel giorno peggiore (a mano)',
    max: 1_000,
    unit: '',
    daily: true,
    decimals: false,
    warning: 'A 1.000 gli aggiornamenti non arrivano più al sito fino alla notte.',
  },
  {
    key: 'b2',
    label: 'spazio della copia su Backblaze, in GB',
    piece: 'Spazio della copia su Backblaze (a mano)',
    max: 10,
    unit: 'GB',
    daily: false,
    decimals: true,
    warning: 'Oltre i 10 GB gratuiti lo spazio si paga, o la copia si ferma: senti lo sviluppatore.',
  },
  {
    key: 'actions',
    label: 'minuti di GitHub nel mese',
    piece: 'Minuti di GitHub del mese (a mano)',
    max: 2_000,
    unit: 'minuti',
    daily: false,
    decimals: false,
    warning: 'A 2.000 minuti la copia di ogni notte si ferma fino al mese dopo.',
  },
]

/** Ciò che una persona scrive nella riga: quanto, il giorno peggiore e la data del controllo. */
export type ManualCells = { quanto: unknown; worst: unknown; checked: unknown }

/** La parte della nota che dice quanto: «82.000 su 100.000 (82%), nel giorno peggiore del mese: 14/01/2027.». */
const measureText = (limit: ManualLimit, value: number, worst: CalendarDate | null): string =>
  `${shareText(value, limit.max, limit.unit)}${worst ? `, nel giorno peggiore del mese: ${italianDate(worst)}` : ''}.`

/**
 * La riga di «Salute» di un limite letto a mano. La data del controllo è quella scritta dalla persona, mai l'ora del
 * giro: qui niente si controlla da sé. Ciò che manca o non si legge è da guardare, e la nota dice cosa.
 */
export function manualLimitHealth(
  limit: ManualLimit,
  cells: ManualCells,
  today: CalendarDate,
  toCalendarDate: ToCalendarDate,
): HealthRow {
  const { piece } = limit
  const value = readAmount(cells.quanto)
  const checked = readCalendarDate(cells.checked, toCalendarDate)
  const worst = limit.daily ? readCalendarDate(cells.worst, toCalendarDate) : null
  const checkedOn = checked && checked <= today ? checked : null
  const watch = (note: string, status: HealthRow['status'] = 'da guardare'): HealthRow => ({
    piece,
    status,
    note,
    checkedOn,
  })

  if (value === null && checked === null && worst === null) return neverChecked(limit)
  if (value === undefined)
    return watch('Il numero in «quanto» non si legge: scrivi solo il numero, per esempio 62.000.')
  if (value === null) return watch('Manca il numero in «quanto»: scrivilo insieme alla data del controllo.')
  // «62,000» da un pannello in inglese si leggerebbe 62, e la riga resterebbe verde: dove va un intero, lo si chiede.
  const written = text(cells.quanto)
  if (!limit.decimals && (written.includes(',') || !Number.isInteger(value)))
    return watch(
      `In «quanto» c’è «${written}»: qui va un numero intero, senza virgola. Nei pannelli in inglese la virgola ` +
        'separa le migliaia: 62,000 si scrive 62000 o 62.000.',
    )

  const measure = measureText(limit, value, worst ?? null)
  if (worst === undefined)
    return watch(`${measure} Il giorno peggiore del mese non si legge: scrivilo come 14/01/2027.`)
  if (checked === undefined) return watch(`${measure} La data del controllo non si legge: scrivila come 18/01/2027.`)
  if (checked === null) return watch(`${measure} Manca la data del controllo: scrivi il giorno in cui hai guardato.`)
  if (checked > today) return watch(`${measure} La data del controllo è nel futuro: ${italianDate(checked)}.`)
  if (limit.daily && worst === null)
    return watch(
      `${measure} Manca il giorno peggiore del mese: scrivilo nella colonna «giorno peggiore», come 14/01/2027.`,
    )
  if (worst && worst > checked)
    return watch(`${measure} Il giorno peggiore (${italianDate(worst)}) viene dopo il controllo: controlla le date.`)
  const age = daysBetween(checked, today)
  const old = age > MANUAL_CHECK_DAYS
  const high = nearLimit(value, limit.max)
  return {
    piece,
    status: old || high ? 'da guardare' : 'a posto',
    note: [
      measure,
      high ? limit.warning : '',
      old
        ? `L’ultimo controllo è di ${age} giorni fa: rifallo e scrivi i numeri nuovi nella scheda «Controlli a mano».`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
    checkedOn,
  }
}

/** Nessuno ha ancora scritto niente: la riga lo dice, senza una data e senza un numero inventato. */
function neverChecked(limit: ManualLimit): HealthRow {
  return limit.daily
    ? {
        piece: limit.piece,
        status: 'da guardare',
        note:
          'Non è ancora stato controllato. Una volta al mese guarda sul pannello di Cloudflare il giorno peggiore del ' +
          `mese e scrivi il numero e il giorno nella scheda «Controlli a mano», alla riga «${limit.label}».`,
        checkedOn: null,
      }
    : {
        piece: limit.piece,
        status: 'da collegare',
        note: 'Previsto, quando la copia di ogni notte sarà accesa. Niente da controllare, niente da fare.',
        checkedOn: null,
      }
}

/**
 * Le quattro righe di «Salute» dalla scheda «Controlli a mano», che il motore legge e non scrive. Ogni riga si cerca
 * dal suo nome. Ciò che manca non ferma il giro: la riga di «Salute» dice cosa rimettere.
 */
export function readManualChecks(
  workbook: Pick<Workbook, 'values'>,
  today: CalendarDate,
  toCalendarDate: ToCalendarDate,
): HealthRow[] {
  const sheet = SHEETS.manualChecks
  const all = (status: HealthRow['status'], note: string): HealthRow[] =>
    MANUAL_LIMITS.map(({ piece }) => ({ piece, status, note, checkedOn: null }))
  if (!workbook.values(sheet.name))
    return all(
      'da collegare',
      `Nel Foglio contenuti manca la scheda «${sheet.name}»: la crea setupBussola, dall’editor.`,
    )
  let table: Table
  try {
    table = readTable(workbook, sheet)
  } catch (error) {
    if (!(error instanceof ContentError)) throw error
    return all('da guardare', error.message)
  }
  return MANUAL_LIMITS.map((limit) => {
    const named = table.rows.filter((row) => text(row.get('controllo')).toLowerCase() === limit.label.toLowerCase())
    const [row] = named
    const problem = (note: string): HealthRow => ({ piece: limit.piece, status: 'da guardare', note, checkedOn: null })
    if (!row) return problem(`Nella scheda «${sheet.name}» manca la riga «${limit.label}»: rimettila, con questo nome.`)
    if (named.length > 1)
      return problem(`Nella scheda «${sheet.name}» ci sono ${named.length} righe «${limit.label}»: tienine una sola.`)
    return manualLimitHealth(
      limit,
      { quanto: row.get('quanto'), worst: row.get('giorno peggiore'), checked: row.get('fatto il') },
      today,
      toCalendarDate,
    )
  })
}
