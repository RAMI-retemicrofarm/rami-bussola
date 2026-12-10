// Le mail che la porta di servizio manda per le azioni dei soci di T10: «Mi candido» a chi ha proposto l'impegno, con
// la segreteria in copia, «Voglio partecipare» ai referenti del GdL; dalla seconda parte «Ho consegnato» a chi verifica
// e «Confermo la consegna» all'incaricato, tutte e due con la segreteria in copia. Partono come tutte le mail di servizio:
// dall'account della Bussola, col nome «Segreteria RAMI», le risposte alla segreteria e in fondo l'informativa. Solo
// testo, senza tasto: non portano un link personale. Chi le scrive e quando lo decide door.ts; qui ci sono le parole.
import type { CalendarDate } from '@bussola/condiviso'
import { BUSSOLA_URL, PRIVACY_URL } from './form.ts'
import { OFFICE_ADDRESS } from './members.ts'
import { italianDate, type Mail } from './receipt.ts'

/** Il socio che tocca il tasto, come sta in «Soci»: la mail è vuota se in «Soci» non c'è. */
export type DoorMember = { number: string; firstName: string; lastName: string; email: string }

/** La scheda di un impegno nella Riservata, dove chi propone e la segreteria lo leggono intero. */
export const commitmentUrl = (id: string): string => `${BUSSOLA_URL}/riservata/impegni/${encodeURIComponent(id)}`

const fullName = (member: Pick<DoorMember, 'firstName' | 'lastName'>) =>
  `${member.firstName} ${member.lastName}`.trim() || 'Una persona socia di RAMI'

const CLOSING = ['Grazie,', 'la segreteria di RAMI', '', `Come usiamo i tuoi dati: ${PRIVACY_URL}`]

/** Da T11b la usa anche l'avviso ai referenti (notice.ts): le mail di servizio hanno tutte lo stesso saluto. */
export const serviceMail = (to: string, subject: string, lines: readonly string[]): Mail => ({
  to,
  name: 'Segreteria RAMI',
  replyTo: OFFICE_ADDRESS,
  subject,
  body: ['Ciao,', '', ...lines, '', ...CLOSING].join('\n'),
})

export type ApplyMailInput = {
  commitment: { id: string; title: string }
  member: DoorMember
  /** Il giorno della candidatura. */
  on: CalendarDate
  /** La mail di chi ha proposto l'impegno; null se non c'è: allora la mail va alla sola segreteria. */
  proposerEmail: string | null
  /** Google ha rifiutato la mail a chi ha proposto: questa, la seconda, va alla sola segreteria e lo dice. */
  proposerRejected?: boolean
}

/** «Mi candido»: a chi ha proposto l'impegno, con la segreteria in copia; senza chi propone, alla sola segreteria. */
export function applyMail({ commitment, member, on, proposerEmail, proposerRejected = false }: ApplyMailInput): Mail {
  const name = fullName(member)
  const what = `«${commitment.title || commitment.id}» (${commitment.id})`
  const lines = [
    `${name} (numero socio ${member.number}) si candida per l’impegno ${what}. L’ha chiesto dalla Bussola il ` +
      `${italianDate(on)}, dopo aver letto la scheda.`,
    '',
    member.email
      ? `La sua mail: ${member.email}`
      : `${name} non ha una mail in «Soci»: la segreteria ha gli altri contatti.`,
    '',
    'Cosa succede adesso: chi prende l’impegno lo decide il Coordinamento. Poi la segreteria scrive l’incaricato ' +
      'nella scheda.',
    '',
    'La scheda dell’impegno, nella Riservata:',
    // Il link su una riga sua, come nelle altre mail: un segno attaccato lo romperebbe.
    commitmentUrl(commitment.id),
    '',
    proposerEmail
      ? 'Ti scriviamo perché hai proposto tu questo impegno. La segreteria è in copia.'
      : proposerRejected
        ? 'Questa mail arriva solo alla segreteria: quella a chi ha proposto l’impegno non è partita, perché Google ' +
          'l’ha rifiutata. Guarda la sua mail nelle Persone della Riservata, e passala tu a chi segue l’impegno.'
        : 'Questa mail arriva solo alla segreteria: nella scheda manca chi ha proposto l’impegno, o non è fra le ' +
          'persone della Riservata. Passala tu a chi segue l’impegno.',
  ]
  const mail = serviceMail(proposerEmail ?? OFFICE_ADDRESS, `Candidatura per l’impegno ${what}`, lines)
  return proposerEmail ? { ...mail, cc: OFFICE_ADDRESS } : mail
}

export type JoinMailInput = {
  groupName: string
  member: Pick<DoorMember, 'firstName' | 'lastName' | 'email'>
  /** Le mail dei referenti del GdL, da «mail per la Riservata»: almeno una. */
  referentEmails: readonly string[]
}

/**
 * «Voglio partecipare»: una mail sola a tutti i referenti del GdL con una mail, col nome e la mail del socio. Niente
 * numero socio: ai referenti non serve. La mail del socio la passa il consenso che ha spuntato sul sito.
 */
export function joinMail({ groupName, member, referentEmails }: JoinMailInput): Mail {
  return serviceMail(referentEmails.join(', '), `Una persona vuole partecipare a «${groupName}»`, [
    `${fullName(member)} vuole partecipare al GdL «${groupName}»: l’ha chiesto dalla Bussola, e chiede che qualcuno ` +
      'del gruppo si faccia sentire.',
    '',
    `La sua mail: ${member.email}`,
    'Ha dato il consenso a passare la sua mail ai referenti del gruppo, solo per questo.',
    '',
    'Scrivi tu a questa mail, per dire come si partecipa: per esempio il prossimo incontro, o la chat del gruppo. ' +
      'Non rispondere a questo messaggio: la risposta arriva alla segreteria.',
    '',
    'Ti scriviamo perché sei fra i referenti del GdL nella Bussola.',
  ])
}

export type DeliverMailInput = {
  commitment: { id: string; title: string; deliverables: string; assigneeRole: string }
  /** Il giorno di «Ho consegnato». */
  on: CalendarDate
  /** Le mail di chi verifica, dalle Persone della Riservata; nessuna: la mail va alla sola segreteria. */
  verifierEmails: readonly string[]
}

/**
 * «Ho consegnato»: a chi verifica, con la segreteria in copia; senza la sua mail, alla sola segreteria (scelta s3).
 * Dell'incaricato niente nome né numero: al più il ruolo della scheda. Chi verifica legge il resto nella Riservata.
 */
export function deliverMail({ commitment, on, verifierEmails }: DeliverMailInput): Mail {
  const what = `«${commitment.title || commitment.id}» (${commitment.id})`
  const who = commitment.assigneeRole ? `chi lo ha preso (${commitment.assigneeRole})` : 'chi lo ha preso'
  const toVerifier = verifierEmails.length > 0
  const lines = [
    `L’impegno ${what} è segnato come consegnato: ${who} l’ha detto dalla Bussola il ${italianDate(on)}.`,
    '',
    commitment.deliverables
      ? `Le consegne previste dalla scheda: ${commitment.deliverables}`
      : 'La scheda non dice quali consegne sono previste.',
    '',
    'La scheda dell’impegno, nella Riservata:',
    commitmentUrl(commitment.id),
    '',
    'Se va bene, apri la scheda e tocca «Confermo la consegna». Se manca qualcosa, rispondi a questa mail: arriva ' +
      'alla segreteria.',
    '',
    toVerifier
      ? 'Ti scriviamo perché nella scheda sei tu a verificare la consegna. La segreteria è in copia.'
      : 'Questa mail arriva solo alla segreteria: nella scheda manca chi verifica, o non ha una mail nelle Persone ' +
        'della Riservata. Passala tu a chi verifica la consegna.',
  ]
  const mail = serviceMail(
    toVerifier ? verifierEmails.join(', ') : OFFICE_ADDRESS,
    `Consegna dell’impegno ${what}`,
    lines,
  )
  return toVerifier ? { ...mail, cc: OFFICE_ADDRESS } : mail
}

export type ConfirmMailInput = {
  commitment: { id: string; title: string }
  /** Il giorno della conferma. */
  on: CalendarDate
  /** La mail dell'incaricato in «Soci»; null se non c'è: allora la mail va alla sola segreteria (scelta s4). */
  assigneeEmail: string | null
}

/** «Confermo la consegna»: all'incaricato, con la segreteria in copia; senza la sua mail, alla sola segreteria. */
export function confirmMail({ commitment, on, assigneeEmail }: ConfirmMailInput): Mail {
  const what = `«${commitment.title || commitment.id}» (${commitment.id})`
  const mail = serviceMail(assigneeEmail ?? OFFICE_ADDRESS, `Consegna confermata: ${what}`, [
    `Chi verifica ha confermato la consegna dell’impegno ${what}, il ${italianDate(on)}. L’impegno è chiuso, con ` +
      'esito «completato».',
    '',
    assigneeEmail
      ? 'Ti scriviamo perché hai preso tu questo impegno. La segreteria è in copia.'
      : 'Questa mail arriva solo alla segreteria: chi ha preso l’impegno non ha una mail in «Soci». Faglielo sapere tu.',
  ])
  return assigneeEmail ? { ...mail, cc: OFFICE_ADDRESS } : mail
}
