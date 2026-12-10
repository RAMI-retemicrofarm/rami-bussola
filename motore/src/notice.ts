// L'avviso ai referenti (T11b, O4): quando un cantiere arriva a 25 giorni senza un aggiornamento, una mail ai
// referenti del suo GdL, perché lo aggiornino prima che a 30 si veda «fermo». Va a chi ha la «mail per la Riservata»
// nella scheda «Referenti», una volta per ogni periodo senza aggiornamenti (scelte del titolare del 25/11/2026), e ogni
// indirizzo ha una mail sola, con tutti i suoi cantieri. Nasce spento, come l'apertura e la pulizia: finché chi cura la
// Bussola non scrive «sì» nella proprietà NOTICE_ENABLED, conta e dice in «Salute» quante mail partirebbero. Gira una
// volta al giorno, dalle 9 di Roma, nel giro dei 10 minuti. Il link porta al tasto «Aggiorna il tuo gruppo», che il
// sito dà solo al rappresentante del gruppo: parte solo alle mail di «Referenti» che fra le Persone della Riservata
// hanno il ruolo di rappresentante di quel gruppo (scelta della sessione del 26/11/2026). Nelle proprietà dello script
// restano il giorno dell'ultimo giro (con «:spento» se l'avviso era spento) e, per cantiere, l'«aggiornato il» per cui
// l'avviso è partito: nessun indirizzo. Tutto entra come parametro.
import { daysBetween, normalizeEmail, type CalendarDate } from '@bussola/condiviso'
import {
  readGroups,
  readPeople,
  readProjects,
  readSettings,
  readTable,
  referentEmails,
  SHEETS,
  text,
  type Table,
  type ToCalendarDate,
  type ToLocalTime,
  type Workbook,
} from './content.ts'
import { HEALTH, type HealthRow } from './cycle.ts'
import { serviceMail } from './door-mails.ts'
import { BUSSOLA_URL } from './form.ts'
import { countMail, LINK_MAIL_MIN_QUOTA } from './mail-count.ts'
import type { PublishState } from './publish.ts'
import { italianDate, type Mail } from './receipt.ts'

/** Il giorno dell'ultimo giro, nelle proprietà dello script: «AAAA-MM-GG», o «AAAA-MM-GG:spento» se era spento. */
export const NOTICE_DAY_KEY = 'avviso:giorno'
/** In coda al giorno, se il giro l'ha fatto da spento: chi accende dopo le 9 vede partire le mail al giro dopo. */
const OFF_MARK = ':spento'
/** Per cantiere, l'«aggiornato il» per cui l'avviso è partito. */
export const NOTICE_SENT_KEY = 'avviso:mandati'
/** Dalle 9 di Roma: una mail di notte non la legge nessuno. */
export const NOTICE_HOUR = 9
/** Il preavviso di partenza, se «Impostazioni» non dice altro («giorni di preavviso»). */
export const DEFAULT_NOTICE_DAYS = 25
/** Se il giro ha già usato due minuti, l'avviso aspetta il giro dopo. */
export const NOTICE_LATE_MS = 2 * 60_000
/** Quanto di un errore finisce in «Salute». */
const PROBLEM_CHARS = 160

const DAY_MS = 86_400_000
/**
 * Il giorno di calendario `days` giorni dopo. Starebbe accanto a `daysBetween` in condiviso, ma da lì andrebbe
 * esportata in `index.ts`: finché non c'è, sta qui, e la usa solo la mail.
 */
export const addDays = (day: CalendarDate, days: number): CalendarDate =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10)

export type NoticeDeps = {
  /** Il Foglio contenuti, aperto solo quando tocca. */
  workbook: () => Pick<Workbook, 'values'>
  state: PublishState
  now: Date
  toCalendarDate: ToCalendarDate
  toLocalTime: ToLocalTime
  /** L'interruttore, la proprietà NOTICE_ENABLED: spento, conta e non manda niente. */
  enabled: boolean
  sendMail: (mail: Mail) => void
  remainingMailQuota: () => number
  cycleStartedAt?: Date
}

export type NoticeOutcome = { kind: 'notDue' } | { kind: 'late' } | { kind: 'done'; row: HealthRow; line: string }

/** Un cantiere a cui tocca l'avviso. */
type Due = { id: string; title: string; groupId: string; groupName: string; updatedOn: CalendarDate; days: number }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const mailsText = (count: number) => plural(count, 'mail', 'mail')
const projectsText = (count: number) => plural(count, 'cantiere', 'cantieri')

/** «giorni di preavviso» in «Impostazioni»: senza la voce vale 25; vuota o che non si legge, 25, e lo si dice. */
function readNoticeDays(table: Table): { days: number; problem: string } {
  const row = table.rows.find((candidate) => text(candidate.get('voce')).toLowerCase() === 'giorni di preavviso')
  if (!row) return { days: DEFAULT_NOTICE_DAYS, problem: '' }
  const value = row.get('valore')
  const written = text(value)
  const days = typeof value === 'number' ? value : Number(written)
  if (written && Number.isInteger(days) && days >= 1) return { days, problem: '' }
  return {
    days: DEFAULT_NOTICE_DAYS,
    problem: written
      ? `«giorni di preavviso» vale «${written}»: uso ${DEFAULT_NOTICE_DAYS}.`
      : `«giorni di preavviso» è vuota: uso ${DEFAULT_NOTICE_DAYS}.`,
  }
}

/** I segni ricordati: cantiere → «aggiornato il». Ciò che non si legge vale come nessun segno. */
function readMarks(state: PublishState): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(state.get(NOTICE_SENT_KEY) ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(
      Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
  } catch {
    return {}
  }
}

/** Il messaggio di un errore, anche da un altro mondo JavaScript (il motore unito) o lanciato come testo. */
function problemText(error: unknown): string {
  const message =
    error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
      ? error.message
      : String(error)
  // Il punto lo mette la nota.
  return message.slice(0, PROBLEM_CHARS).replace(/[\s.]+$/, '')
}

/** Il giro di oggi è già fatto: acceso sempre; spento, finché l'avviso resta spento. */
const doneToday = (mark: string | null, today: CalendarDate, enabled: boolean): boolean =>
  mark === today || (!enabled && mark === `${today}${OFF_MARK}`)

/** La mail a un referente: i suoi cantieri, da quando, il giorno in cui saranno fermi e come si aggiornano. */
export function noticeMail(to: string, projects: readonly Due[], staleDays: number): Mail {
  const [first] = projects
  const one = projects.length === 1
  const least = Math.min(...projects.map((project) => project.days))
  const groups = new Set(projects.map((project) => project.groupId)).size
  const subject =
    one && first
      ? `Bussola di RAMI: aggiorna «${first.title}»`
      : `Bussola di RAMI: aggiorna ${projects.length} cantieri`
  const intro = 'nella Bussola di RAMI, dove i gruppi dicono a che punto sono i loro cantieri, '
  return serviceMail(to, subject, [
    one
      ? `${intro}un cantiere di cui sei referente non ha novità da ${least} giorni:`
      : `${intro}${projects.length} cantieri di cui sei referente non hanno novità da almeno ${least} giorni:`,
    '',
    ...projects.flatMap((project) => [
      `«${project.title}» · ${project.groupName}`,
      `ultimo aggiornamento: ${italianDate(project.updatedOn)}. Se non lo aggiorni, il ` +
        `${italianDate(addDays(project.updatedOn, staleDays))} la Bussola lo mostrerà come fermo.`,
      '',
    ]),
    'Basta un minuto, anche per una novità piccola. Se il cantiere è finito o in pausa, scrivi anche questo.',
    '1. Apri il link qui sotto. La prima volta ti chiede la mail: scrivi questa, a cui è arrivato il messaggio, e poi ' +
      'il codice che ti arriva per mail.',
    one
      ? '2. Sul cantiere giusto tocca «Aggiorna il tuo gruppo» e compila il modulo.'
      : '2. Su ognuno tocca «Aggiorna il tuo gruppo» e compila il modulo.',
    '',
    'Apri la Bussola:',
    // Il link su una riga sua, come nelle altre mail, senza il codice del gruppo.
    `${BUSSOLA_URL}/cantieri?filtro=mio`,
    '',
    `Ti scriviamo perché rappresenti ${groups > 1 ? 'questi gruppi' : 'questo gruppo'} nella Bussola. Se non è più ` +
      'così, o se il tasto non c’è, rispondi a questa mail: arriva alla segreteria, che ti toglie dall’elenco o ti ' +
      'aiuta.',
  ])
}

const OFF_TEXT =
  'Spento di proposito. Prima di accenderlo serve una riga nell’informativa, da far confermare al segretario; poi ' +
  'scrivi «sì» nella proprietà NOTICE_ENABLED.'

/**
 * Le mail di «Referenti» escluse perché non sono del rappresentante del gruppo: solo quante, mai quali. Un co-referente
 * che non è il rappresentante è normale, e la riga non va in giallo per questo.
 */
function excludedText(count: number): string {
  if (!count) return ''
  return count === 1
    ? 'Esclusa 1 mail di «Referenti»: non è del rappresentante del gruppo fra le Persone della Riservata, e col link ' +
        'non vedrebbe «Aggiorna il tuo gruppo».'
    : `Escluse ${count} mail di «Referenti»: non sono del rappresentante del loro gruppo fra le Persone della ` +
        'Riservata, e col link non vedrebbero «Aggiorna il tuo gruppo».'
}

/**
 * Al più una volta al giorno, dalle 9. Il giorno si segna solo dopo aver letto il Foglio: un problema nella lettura
 * diventa la riga, e il giro dopo riprova.
 */
export function runNotice(deps: NoticeDeps): NoticeOutcome {
  const { now, state } = deps
  if (deps.cycleStartedAt && now.getTime() - deps.cycleStartedAt.getTime() > NOTICE_LATE_MS) return { kind: 'late' }
  const today = deps.toCalendarDate(now)
  const hour = Number(deps.toLocalTime(now).slice(11, 13))
  if (hour < NOTICE_HOUR || doneToday(state.get(NOTICE_DAY_KEY), today, deps.enabled)) return { kind: 'notDue' }
  const piece = HEALTH.notice

  let read: ReturnType<typeof readDue>
  try {
    read = readDue(deps.workbook(), today, deps.toCalendarDate)
  } catch (error) {
    // Una scheda sbagliata o un errore di Google: nessuno dei due perde l'avviso fino a domani.
    const note = `Non è partito: ${problemText(error)}. Riprovo al giro dopo.`
    return { kind: 'done', row: { piece, status: 'da guardare', note }, line: `Avviso ai referenti: ${note}` }
  }
  state.set(NOTICE_DAY_KEY, deps.enabled ? today : `${today}${OFF_MARK}`)
  const { due, emails, reps, staleDays, noticeDays, problems } = read

  const marks = readMarks(state)
  // Restano i segni dei cantieri ancora nella finestra, con lo stesso «aggiornato il»: gli altri non servono più.
  const kept = Object.fromEntries(
    Object.entries(marks).filter(([id, on]) => due.some((project) => project.id === id && project.updatedOn === on)),
  )
  const pending = due.filter((project) => kept[project.id] !== project.updatedOn)
  const already = due.length - pending.length

  // Solo il rappresentante del gruppo, che nel sito ha il tasto: le altre mail del gruppo si contano, e non partono.
  const byAddress = new Map<string, { to: string; projects: Due[] }>()
  const orphans = new Map<string, number>()
  /** Gruppo e mail: la stessa mail esclusa da un gruppo solo conta una volta. */
  const excluded = new Set<string>()
  const reachable: Due[] = []
  for (const project of pending) {
    let reached = false
    for (const address of emails.get(project.groupId) ?? []) {
      const key = normalizeEmail(address)
      if (reps.get(key) !== project.groupId) {
        excluded.add(`${project.groupId} ${key}`)
        continue
      }
      reached = true
      const entry = byAddress.get(key) ?? { to: address, projects: [] }
      entry.projects.push(project)
      byAddress.set(key, entry)
    }
    if (reached) reachable.push(project)
    else orphans.set(project.groupName, (orphans.get(project.groupName) ?? 0) + 1)
  }
  const orphanText = orphans.size
    ? `Senza un rappresentante fra i referenti: ${[...orphans]
        .map(([name, count]) => `${name} (${projectsText(count)})`)
        .join(', ')}. Nella colonna «mail per la Riservata» di «Referenti» serve la mail del rappresentante del ` +
      'gruppo, la stessa che ha in «Persone della Riservata».'
    : ''
  const excludedNote = excludedText(excluded.size)
  // Ciò che si dice quando non c'è niente di nuovo da mandare, spento o acceso.
  const nothingNew = !due.length
    ? `Oggi nessun cantiere è arrivato a ${noticeDays} giorni.`
    : !pending.length
      ? `Nessun avviso nuovo: ${projectsText(already)} già ${already === 1 ? 'avvisato' : 'avvisati'}.`
      : ''

  if (!deps.enabled) {
    const would = byAddress.size
      ? `Oggi partirebbero ${mailsText(byAddress.size)}, per ${projectsText(reachable.length)}.`
      : nothingNew || 'Oggi non partirebbe nessuna mail.'
    const note = [OFF_TEXT, would, orphanText, ...problems, excludedNote].filter(Boolean).join(' ')
    return {
      kind: 'done',
      row: { piece, status: 'da collegare', note },
      line: `Avviso ai referenti, spento: ${would.charAt(0).toLowerCase()}${would.slice(1)}`,
    }
  }

  state.set(NOTICE_SENT_KEY, JSON.stringify(kept))
  if (byAddress.size && deps.remainingMailQuota() - byAddress.size < LINK_MAIL_MIN_QUOTA) {
    const note = [
      `Oggi restano poche mail a Google: le ${mailsText(byAddress.size)} dell’avviso aspettano domani.`,
      orphanText,
      ...problems,
      excludedNote,
    ]
      .filter(Boolean)
      .join(' ')
    return { kind: 'done', row: { piece, status: 'da guardare', note }, line: `Avviso ai referenti: ${note}` }
  }

  // Il segno prima della mail: se l'esecuzione si ferma a metà, meglio una mail in meno che due.
  const next = { ...kept }
  for (const project of reachable) next[project.id] = project.updatedOn
  state.set(NOTICE_SENT_KEY, JSON.stringify(next))
  let sent = 0
  let failed = 0
  const reached = new Set<string>()
  for (const { to, projects } of byAddress.values()) {
    const mail = noticeMail(to, projects, staleDays)
    try {
      deps.sendMail(mail)
    } catch {
      failed++
      continue
    }
    sent++
    for (const project of projects) reached.add(project.id)
    try {
      countMail(state, today, mail)
    } catch {
      // Il conto è un di più: la mail è partita.
    }
  }
  // Un cantiere senza nessuna mail partita si riprova domani.
  for (const project of reachable) if (!reached.has(project.id)) delete next[project.id]
  state.set(NOTICE_SENT_KEY, JSON.stringify(next))

  const done = sent
    ? `Oggi ${sent === 1 ? 'è partita' : 'sono partite'} ${mailsText(sent)}, per ${projectsText(reached.size)}.`
    : nothingNew || 'Oggi non è partita nessuna mail.'
  const failedText = failed
    ? `${mailsText(failed)} ${failed === 1 ? 'non è partita' : 'non sono partite'}: si riprova domani.`
    : ''
  const note = [done, failedText, orphanText, ...problems, excludedNote].filter(Boolean).join(' ')
  return {
    kind: 'done',
    row: {
      piece,
      status: failed || orphans.size || problems.length ? 'da guardare' : 'a posto',
      note,
      ...(sent ? { updated: true } : {}),
    },
    line: `Avviso ai referenti: ${note}`,
  }
}

/**
 * I cantieri nella finestra dell'avviso, le mail dei referenti per GdL, il gruppo di ogni rappresentante e ciò che non
 * torna nelle impostazioni.
 */
function readDue(workbook: Pick<Workbook, 'values'>, today: CalendarDate, toCalendarDate: ToCalendarDate) {
  const settingsTable = readTable(workbook, SHEETS.settings)
  // Gli avvisi su «giorni per fermo» li dice già la riga del Foglio contenuti, a ogni giro.
  const { staleDays } = readSettings(settingsTable, [])
  const notice = readNoticeDays(settingsTable)
  const problems = notice.problem ? [notice.problem] : []
  const groups = readGroups(readTable(workbook, SHEETS.groups))
  const names = new Map(groups.map((group) => [group.id, group.name]))
  const projects = readProjects(readTable(workbook, SHEETS.projects), toCalendarDate, [])
  if (notice.days >= staleDays)
    problems.push(
      `«giorni di preavviso» (${notice.days}) non viene prima di «giorni per fermo» (${staleDays}): l’avviso non ` +
        'parte. Correggi «Impostazioni».',
    )
  const due: Due[] =
    notice.days >= staleDays
      ? []
      : projects.flatMap((project) => {
          if (project.stage === 'closed' || project.updatedOn === null) return []
          const days = daysBetween(project.updatedOn, today)
          if (days < notice.days || days >= staleDays) return []
          return [
            {
              id: project.id,
              title: project.title || project.id,
              groupId: project.groupId,
              groupName: names.get(project.groupId) ?? project.groupId,
              updatedOn: project.updatedOn,
              days,
            },
          ]
        })
  // Per mail, il gruppo di chi lo rappresenta: nel sito «Aggiorna il tuo gruppo» c’è solo per il rappresentante. Gli
  // avvisi sulla scheda li dice già il giro, nella riga del Foglio contenuti.
  const reps = new Map<string, string>()
  for (const person of readPeople(readTable(workbook, SHEETS.people), [], groups))
    if (person.roles.includes('rep') && person.groupId) reps.set(normalizeEmail(person.email), person.groupId)
  return { due, emails: referentEmails(workbook, groups), reps, staleDays, noticeDays: notice.days, problems }
}
