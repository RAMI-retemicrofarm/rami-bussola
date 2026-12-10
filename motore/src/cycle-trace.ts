// Il segno dei giri (rammendo del 7/12/2026): dove è arrivato un giro che non finisce, e la riga di «Salute» che lo
// dice.
//
// Tre volte in una settimana un giro del motore è rimasto appeso e Google lo ha chiuso con «Errore»: nel registro una
// riga sola, in «Salute» niente, e nessuno sapeva cosa stesse facendo. Da qui ogni giro scrive nelle proprietà dello
// script il passo che comincia, in una proprietà sua (`giro:aperto:<partenza>:<id>`), e la toglie quando arriva in
// fondo. Un segno che resta è di un giro che in fondo non è arrivato: il giro dopo lo sposta nell'elenco
// `giro:rimasti-a-meta` e lo scrive nella riga «Giri del motore», gialla per un giorno e poi a posto con un promemoria
// per 7 (scelta del titolare del 7/12/2026). Il giorno e i 7 giorni si contano da quando il giro dopo lo trova, non
// da quando è partito: se il motore resta fermo, un giro rimasto a metà prima del fermo si vede lo stesso.
//
// Modulo puro: le proprietà entrano come TraceStore, vere da google.ts e in memoria da memory.ts. Niente di ciò che
// sta qui può fermare un giro: ogni scrittura del segno è protetta, e se i segni non si leggono, o la riga non si
// riesce a comporre, lo dice la riga.
import type { HealthRow } from './cycle.ts'
import type { PublishState } from './publish.ts'

/** Le proprietà dello script, con ciò che serve in più ai segni: togliere ed elencare. */
export type TraceStore = PublishState & {
  remove(name: string): void
  names(): string[]
}

/** Un giro che non è arrivato in fondo. */
export type UnfinishedCycle = {
  /** Il nome del suo segno, senza il prefisso: la partenza in millisecondi e l'id del giro. */
  key: string
  /** Quando è partito, in millisecondi. */
  started: number
  /** L'ultimo passo cominciato, scritto come si legge in una frase: «la lettura del Foglio soci». */
  step: string
  /** Quando è cominciato quel passo. */
  at: number
  /** Quando un giro dopo lo ha trovato: da qui si contano il giorno «da guardare» e i 7 giorni dell'elenco. */
  found: number
  /** Il messaggio, se il giro si è fermato con un errore; senza, non ha mai detto di aver finito. */
  error?: string
}

export type CycleTrace = {
  /** Comincia un passo: il segno si riscrive. */
  mark(step: string): void
  /**
   * Il giro si è fermato con un errore: il segno resta, col passo dov'era e il messaggio, e lo raccoglie il giro dopo.
   * I passi che vengono dopo e la chiusura non lo toccano più. Con un errore atteso (TraceDeps.expected) non fa niente.
   */
  failed(error: unknown): void
  /** Il giro è arrivato in fondo: il segno si toglie. */
  close(): void
  /**
   * Sposta nell'elenco i segni dei giri di prima che non sono arrivati in fondo. Da chiamare appena il giro ha il
   * lucchetto: così i segni non si accumulano nemmeno se i giri si fermano tutti prima di scrivere «Salute».
   */
  collect(now: number): void
  /**
   * La riga «Giri del motore», da ciò che `collect` ha raccolto; se non è stata chiamata, raccoglie adesso. Non lancia
   * mai: chi la chiama sta scrivendo «Salute», e una riga che non si compone non deve far saltare le altre.
   */
  healthRow(now: number, toLocalTime: (instant: Date) => string): HealthRow
}

export type TraceDeps = {
  store: TraceStore
  /** Quando è partito il giro, in millisecondi. */
  started: number
  /** Un pezzo del nome del segno, casuale: due giri partiti nello stesso millisecondo non si scrivono addosso. */
  id: string
  now: () => number
  log: (line: string) => void
  /** Gli errori che fermano il giro di proposito, come un contenuto sbagliato: hanno già la loro riga in «Salute». */
  expected?: (error: unknown) => boolean
}

/** Le proprietà dei giri aperti: dopo il prefisso, la partenza in millisecondi e l'id del giro. */
export const OPEN_PREFIX = 'giro:aperto:'
/** L'elenco dei giri rimasti a metà, in JSON. */
export const UNFINISHED_KEY = 'giro:rimasti-a-meta'
/** La riga di «Salute». Sta qui e non in HEALTH di cycle.ts perché la porta, che unisce quell'oggetto, esca uguale. */
export const CYCLES_PIECE = 'Giri del motore'

// Le durate sono scritte per intero, senza moltiplicazioni: esbuild tiene nel file unito le costanti del modulo che
// fanno un calcolo, anche quando nessuno le usa, e la porta, che unisce google.ts, non uscirebbe identica.
/**
 * 7 minuti. Google dà a un'esecuzione di Apps Script 6 minuti, e il lotto dell'invio ai soci si ferma da sé a 5
 * (RUN_LIMIT_MS, google.ts): il segno di un giro partito da più di 7 è di un giro che non è arrivato in fondo nel suo
 * tempo. I giri del 6 e del 7/12/2026 Google li ha chiusi dopo 1.920 secondi: uno così, se alla fine arrivasse in
 * fondo, sarebbe già nell'elenco, e in «Esecuzioni» si vedrebbe «Completata» (le istruzioni del motore lo dicono).
 */
const UNFINISHED_AFTER_MS = 420_000
/** 24 ore: per quanto la riga resta «da guardare» da quando un giro rimasto a metà è stato trovato. */
const WATCH_MS = 86_400_000
/** 7 giorni: per quanto l'elenco ricorda un giro, da quando è stato trovato. */
const REMEMBER_MS = 604_800_000
/** Quanti giri tiene l'elenco, al più. */
const REMEMBER_MAX = 20
/**
 * Quanto può pesare l'elenco, in byte: sta in una proprietà sola, e Google ne dà 9 kB per valore. Venti giri fermati
 * dall'errore del server ne pesano poco più della metà (5.181 byte col passo dal nome più lungo); con messaggi lunghi
 * e pieni di virgolette o di lettere che pesano di più l'elenco perde i giri più vecchi, e allora la riga ne conta
 * meno di quelli veri.
 */
const REMEMBER_BYTES = 8_000
/** Un messaggio d'errore più lungo si accorcia. */
const ERROR_MAX = 160
const WHERE = 'Cosa guardare: istruzioni «Il motore della Bussola», «Un giro è rimasto a metà».'

/**
 * Il messaggio di un errore su una riga sola, accorciato. Lo legge anche da un errore di un altro mondo JavaScript
 * (quelli dei servizi, nel file unito) o lanciato come testo, come problemText di notice.ts. Non lancia mai: chi lo
 * chiama sta già uscendo con l'errore del giro, e non deve cambiarlo con un altro.
 */
function errorText(error: unknown): string {
  let message = ''
  try {
    message =
      error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message
        : String(error)
  } catch {
    // Un errore che non si lascia leggere resta senza messaggio.
  }
  const text = message.replace(/\s+/g, ' ').trim()
  if (!text) return 'un errore senza messaggio'
  return text.length > ERROR_MAX ? `${text.slice(0, ERROR_MAX - 1)}…` : text
}

/** Quanto pesa un testo in UTF-8, il conto più largo per il limite di una proprietà. */
function utf8Bytes(text: string): number {
  let bytes = 0
  for (const letter of text) {
    const code = letter.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

/** Il segno di un giro. Finché non comincia un passo non scrive niente: così chi non ha lavoro non lascia tracce. */
export function openTrace(deps: TraceDeps): CycleTrace {
  const key = `${deps.started}:${deps.id}`
  const name = OPEN_PREFIX + key
  let current: { step: string; at: number } | null = null
  let written = false
  let stopped = false
  let complained = false
  let collected: { cycles: UnfinishedCycle[] } | { problem: string } | null = null
  /** Le proprietà possono non rispondere: il segno non deve mai fermare il giro, e nel registro lo dice una volta. */
  const complain = (done: 'scritto' | 'tolto', error: unknown) => {
    if (complained) return
    complained = true
    deps.log(`Il segno del giro non si è ${done} (${errorText(error)}): il giro va avanti lo stesso.`)
  }
  const write = (value: string) => {
    try {
      deps.store.set(name, value)
      written = true
    } catch (error) {
      complain('scritto', error)
    }
  }
  /** Il segno di questo giro non si raccoglie: direbbe l'ultimo passo, non quello dove si è fermato. */
  const collect = (now: number) => {
    try {
      collected = { cycles: collectUnfinished(deps.store, now, key) }
    } catch (error) {
      collected = { problem: errorText(error) }
    }
    return collected
  }
  return {
    mark(step) {
      if (stopped) return
      current = { step, at: deps.now() }
      write(JSON.stringify(current))
    },
    failed(error) {
      if (stopped || !current || deps.expected?.(error)) return
      stopped = true
      write(JSON.stringify({ ...current, error: errorText(error) }))
      deps.log(`Il giro si è fermato con un errore durante ${current.step}.`)
    },
    close() {
      if (stopped || !written) return
      // Due tentativi: un errore passeggero di Google non deve lasciare il segno di un giro arrivato in fondo. Se non
      // si toglie nemmeno così, chi chiude un'altra volta riprova.
      let problem: unknown
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          deps.store.remove(name)
          written = false
          return
        } catch (error) {
          problem = error
        }
      }
      complain('tolto', problem)
    },
    collect: (now) => void collect(now),
    healthRow(now, toLocalTime) {
      const found = collected ?? collect(now)
      let problem: string
      if ('cycles' in found) {
        try {
          return cyclesRow(found.cycles, now, toLocalTime)
        } catch (error) {
          problem = errorText(error)
        }
      } else problem = found.problem
      const note = `I segni dei giri non si sono letti (${problem}): riprovo al giro dopo.`
      return { piece: CYCLES_PIECE, status: 'da guardare', note }
    },
  }
}

/**
 * Un istante che il calendario sa scrivere. Un numero qualsiasi non basta: con una data che non esiste l'ora di Roma
 * (Utilities.formatDate, su Google) lancia, e la riga non si comporrebbe più finché quel giro resta nell'elenco.
 */
function isInstant(value: unknown): value is number {
  return typeof value === 'number' && !Number.isNaN(new Date(value).getTime())
}

/**
 * Un giro dell'elenco, o un segno, se ha i campi che servono. Un giro senza `found` (non dovrebbe esserci: lo scrive
 * sempre la raccolta) vale dalla sua partenza.
 */
function toCycle(value: unknown): UnfinishedCycle | null {
  if (typeof value !== 'object' || value === null) return null
  const { key, started, step, at, error } = value as Record<string, unknown>
  const found = (value as Record<string, unknown>).found ?? started
  if (typeof key !== 'string' || typeof step !== 'string') return null
  if (!isInstant(started) || !isInstant(at) || !isInstant(found)) return null
  return { key, started, step, at, found, ...(typeof error === 'string' ? { error } : {}) }
}

function parseSaved(raw: string | null): UnfinishedCycle[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.flatMap((item) => toCycle(item) ?? []) : []
  } catch {
    return []
  }
}

/** Un segno: la partenza sta nel nome, e `found` è quando lo si trova (o quando lo si era già trovato). */
function parseSign(key: string, value: string | null, found: number): UnfinishedCycle | null {
  if (!/^\d+:/.test(key) || value === null) return null
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed !== 'object' || parsed === null) return null
    return toCycle({ ...parsed, key, started: Number(key.split(':')[0]), found })
  } catch {
    return null
  }
}

/**
 * Sposta nell'elenco i segni dei giri che non sono arrivati in fondo: quelli con un errore subito, gli altri quando il
 * giro è partito da più di 7 minuti. Ognuno entra con l'ora in cui è stato trovato, e se torna (un giro lento che
 * riscrive il segno dopo essere stato raccolto) tiene la prima. L'elenco tiene un giro per 7 giorni da quando è stato
 * trovato e al più 20 giri, in ordine di partenza, e meno se pesa troppo per una proprietà. Un segno che non si legge
 * non dice niente, e si toglie. `own` è il segno del giro che sta guardando: non si tocca.
 *
 * Va chiamata dentro il lucchetto del giro, perché legge l'elenco e lo riscrive. Prima l'elenco e poi i segni: se
 * l'esecuzione si ferma in mezzo, il giro dopo ritrova i segni e non li conta due volte, perché l'elenco è per nome.
 */
export function collectUnfinished(store: TraceStore, now: number, own?: string): UnfinishedCycle[] {
  const raw = store.get(UNFINISHED_KEY)
  const cycles = new Map(parseSaved(raw).map((cycle): [string, UnfinishedCycle] => [cycle.key, cycle]))
  const collected: string[] = []
  for (const name of store.names()) {
    if (!name.startsWith(OPEN_PREFIX)) continue
    const key = name.slice(OPEN_PREFIX.length)
    if (key === own) continue
    const sign = parseSign(key, store.get(name), cycles.get(key)?.found ?? now)
    if (sign && sign.error === undefined && now - sign.started <= UNFINISHED_AFTER_MS) continue
    if (sign) cycles.set(key, sign)
    collected.push(name)
  }
  let kept = [...cycles.values()]
    .filter((cycle) => now - cycle.found <= REMEMBER_MS)
    .sort((a, b) => a.started - b.started || a.key.localeCompare(b.key))
    .slice(-REMEMBER_MAX)
  let text = JSON.stringify(kept)
  // Un elenco che non sta nella proprietà non si scriverebbe più, e i segni resterebbero lì: perde i più vecchi.
  while (kept.length > 1 && utf8Bytes(text) > REMEMBER_BYTES) {
    kept = kept.slice(1)
    text = JSON.stringify(kept)
  }
  if (text !== (raw ?? '[]')) store.set(UNFINISHED_KEY, text)
  for (const name of collected) store.remove(name)
  return kept
}

/** Giorno e ora di Roma coi secondi, per ritrovare il giro nell'elenco delle esecuzioni di Google. */
function stamp(instant: number, toLocalTime: (instant: Date) => string): { day: string; time: string } {
  const [date = '', time = ''] = toLocalTime(new Date(instant)).split('T')
  // I secondi non cambiano col fuso: «2026-12-06T20:23» e l'istante danno «20:23:59».
  const seconds = String(Math.floor(instant / 1000) % 60).padStart(2, '0')
  return { day: date.split('-').reverse().join('/'), time: `${time}:${seconds}` }
}

/**
 * La riga «Giri del motore»: «da guardare» per un giorno da quando un giro rimasto a metà è stato trovato, poi «a
 * posto» con un promemoria finché un giro resta nei 7 giorni; senza giri, «a posto» e basta. La nota racconta l'ultimo
 * per partenza. Il giorno non si conta dalla partenza: dopo un fermo del motore più lungo di un giorno, un giro rimasto
 * a metà prima del fermo uscirebbe già «a posto», e nessuno lo vedrebbe giallo.
 */
export function cyclesRow(
  saved: readonly UnfinishedCycle[],
  now: number,
  toLocalTime: (instant: Date) => string,
): HealthRow {
  const recent = saved.filter((cycle) => now - cycle.found <= REMEMBER_MS)
  const [first, ...others] = recent
  if (!first) return { piece: CYCLES_PIECE, status: 'a posto', note: '' }
  const last = others.reduce((latest, cycle) => (cycle.started >= latest.started ? cycle : latest), first)
  const start = stamp(last.started, toLocalTime)
  const when = `${start.day} alle ${start.time}`
  const many = recent.length >= REMEMBER_MAX ? `almeno ${REMEMBER_MAX}` : String(recent.length)
  if (!recent.some((cycle) => now - cycle.found <= WATCH_MS)) {
    const note =
      `Nessun giro rimasto a metà nell’ultimo giorno. L’ultimo è del ${when}, durante ${last.step}. ` +
      `Negli ultimi 7 giorni: ${many}.`
    return { piece: CYCLES_PIECE, status: 'a posto', note }
  }
  const what =
    last.error === undefined
      ? `è rimasto a metà: l’ultimo passo cominciato è ${last.step}, alle ${stamp(last.at, toLocalTime).time}.`
      : `si è fermato con un errore durante ${last.step}: ${/[.!?…]$/.test(last.error) ? last.error : `${last.error}.`}`
  const count =
    recent.length === 1 ? 'Negli ultimi 7 giorni è l’unico.' : `Negli ultimi 7 giorni è successo ${many} volte.`
  return { piece: CYCLES_PIECE, status: 'da guardare', note: `Il giro del ${when} ${what} ${count} ${WHERE}` }
}
