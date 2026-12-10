// Le risposte del Modulo «Prossimo incontro» (T7): ognuna diventa una riga della scheda «Incontri». Il gruppo si
// riconosce dal codice, come per i cantieri: un codice sbagliato non pubblica niente, e la riga resta «da controllare».
// Funzione pura: il giro del motore scrive nel Foglio ciò che esce da qui.
import { isCalendarDate, isLocalDateTime, isMeetUrl } from '@bussola/condiviso'
import type { FormResponse, MeetingAnswer } from './form.ts'
import { NOT_APPLIED } from './updates.ts'

/**
 * I link di Meet col codice di tre lettere minuscole, quattro e tre (abc-defg-hij), non seguiti da lettere minuscole,
 * cifre o trattini: un invito con le righe attaccate dà «…hijOppure», e il link resta «…hij»; un codice più lungo, o
 * attaccato a una parola minuscola, non dà un link sbagliato. Il controllo del Modulo è più largo (form.ts,
 * `MEET_LINK_PATTERN`): quello che passa lì e non qui resta «da controllare».
 */
const MEET_CODE_LINK = /https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?![a-z0-9-])/g

/**
 * Il link di Meet da tenere (rammendo del 6/12/2026). Il campo intero, se è un link di Meet, com'era prima; se no,
 * l'unico link col codice (`MEET_CODE_LINK`) dentro un testo più lungo, come l'invito che Meet fa copiare, col
 * telefono e il PIN. Del testo si tiene solo il link, che va nel Foglio e poi sul sito: telefono e PIN no.
 * `isMeetUrl`, sul sito e nelle istantanee, resta la stessa.
 */
function meetLinkIn(text: string): { link: string } | { problem: string } {
  // Prima della guardia di `isMeetUrl`, che dopo un «no» lascia a TypeScript un `text` che non può essere niente.
  const links = new Set(text.match(MEET_CODE_LINK))
  if (isMeetUrl(text)) return { link: text }
  if (links.size > 1) return { problem: 'ci sono più link di Meet diversi' }
  const [link] = links
  return link && isMeetUrl(link) ? { link } : { problem: 'il link non è di Meet' }
}

export type MeetingOutcome = {
  response: FormResponse<MeetingAnswer>
  /** Le celle di «Incontri», per nome di colonna. */
  cells: Record<string, string>
  outcome: string
}

export function applyMeetingResponses(
  responses: FormResponse<MeetingAnswer>[],
  groups: readonly { id: string; formKey: string }[],
): MeetingOutcome[] {
  return responses.map((response) => {
    const { answer } = response
    const matching = answer.code ? groups.filter((group) => group.formKey === answer.code) : []
    const time = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(answer.time)
    const startsAt = time ? `${answer.day}T${(time[1] ?? '').padStart(2, '0')}:${time[2]}` : ''
    const meet = meetLinkIn(answer.meet)
    const problem = !matching.length
      ? 'codice del gruppo sbagliato'
      : matching.length > 1
        ? 'il codice del gruppo è di più gruppi'
        : !isCalendarDate(answer.day)
          ? `il giorno «${answer.day}» non lo leggo`
          : !isLocalDateTime(startsAt)
            ? `l’ora «${answer.time}» non la leggo`
            : 'problem' in meet
              ? meet.problem
              : null
    return {
      response,
      cells: {
        // Con un codice sbagliato resta ciò che è scritto, perché chi controlla capisca da dove viene.
        GdL: matching.length === 1 ? (matching[0]?.id ?? '') : answer.group,
        'data e ora': startsAt ? startsAt.replace('T', ' ') : `${answer.day} ${answer.time}`.trim(),
        // Il solo link, se c'è (anche quando un altro controllo ferma la risposta); se no ciò che è scritto, come sopra.
        'link Meet': 'link' in meet ? meet.link : answer.meet,
        'visibile ai soci': answer.visible.trim().toLowerCase() === 'sì' ? 'sì' : 'no',
      },
      outcome: problem ? `${NOT_APPLIED}: ${problem}` : 'aggiunto',
    }
  })
}
