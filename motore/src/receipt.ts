// La mail «Quota ricevuta, sei in regola» (flusso D, punto 3): parte al socio quando un pagamento è registrato e
// conta. Se il socio non è in regola nemmeno dopo, l'oggetto è solo «Quota ricevuta». Un pagamento in attesa del
// tesoriere la manda alla conferma. Da T9, a chi dopo il pagamento può entrare, porta anche un link personale nuovo
// col tasto «Apri la Bussola» (office.ts, sendReceipt).
import type { CalendarDate } from '@bussola/condiviso'
import { PRIVACY_URL } from './form.ts'
import { escapeHtml, mailButton, mailHtml } from './link-messages.ts'
import { OFFICE_ADDRESS } from './members.ts'
import type { OfficePayment } from './office-api.ts'

/**
 * Una mail di servizio. Parte dall'account della Bussola: `replyTo` porta le risposte dei soci alla segreteria.
 * `htmlBody`, quando c'è, è la stessa mail col tasto (la mail del link, T9); `body` resta per chi legge solo il testo.
 * `cc`, da T10, sono gli indirizzi in copia, separati da virgole: la segreteria, nelle candidature.
 */
export type Mail = {
  to: string
  cc?: string
  name: string
  replyTo: string
  subject: string
  body: string
  htmlBody?: string
}

export type ReceiptInput = {
  firstName: string
  email: string
  payment: Pick<OfficePayment, 'id' | 'amount' | 'validYear' | 'method' | 'reference'> & { date: CalendarDate | '' }
  /** «per i contanti, la mail fa da ricevuta». */
  cashReceipt: boolean
  /** Il socio è in regola dopo questo pagamento: una quota di un anno passato, o di un receduto, non lo mette. */
  inGoodStanding: boolean
  /** Da T9: un link personale nuovo, quando il socio dopo il pagamento può entrare. Senza, la mail è di solo testo. */
  url?: string
}

/** 30 → «30», 30,5 → «30,50». */
export const euro = (amount: number): string =>
  Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace('.', ',')

/** «2026-10-16» → «16/10/2026». */
export const italianDate = (date: CalendarDate | ''): string => date.split('-').reverse().join('/')

const LINK_TEXT =
  'Ecco il tuo link personale per la Bussola di RAMI. Tocca «Apri la Bussola», poi «Entra nella Bussola». ' +
  'Non serve nessuna password. Il link è solo tuo: non inoltrarlo.'

export function receiptMail({ firstName, email, payment, cashReceipt, inGoodStanding, url }: ReceiptInput): Mail {
  const how =
    payment.method === 'cash'
      ? `contanti del ${italianDate(payment.date)}`
      : `bonifico del ${italianDate(payment.date)}, rif. ${payment.reference}`
  const received = [
    `abbiamo ricevuto la tua quota di ${euro(payment.amount)} € per il ${payment.validYear}: ${how}.`,
    `Numero del pagamento: ${payment.id}.`,
  ]
  if (payment.method === 'cash' && cashReceipt) received.push('Questa mail vale come ricevuta.')
  const thanks = ['Grazie,', 'la segreteria di RAMI']
  const lines = [`Ciao ${firstName},`, '', ...received]
  // Il link su una riga sua, come nella mail del link: un segno attaccato ne rovinerebbe la chiave.
  if (url) lines.push('', LINK_TEXT, '', 'Apri la Bussola:', url)
  lines.push('', ...thanks, '', `Come usiamo i tuoi dati: ${PRIVACY_URL}`)
  const subject = inGoodStanding ? 'Quota ricevuta, sei in regola' : 'Quota ricevuta'
  const mail: Mail = { to: email, name: 'Segreteria RAMI', replyTo: OFFICE_ADDRESS, subject, body: lines.join('\n') }
  if (!url) return mail
  const paragraph = (rows: readonly string[]) => `<p>${rows.map(escapeHtml).join('<br>')}</p>`
  return {
    ...mail,
    htmlBody: mailHtml([
      paragraph([`Ciao ${firstName},`]),
      paragraph(received),
      paragraph([LINK_TEXT]),
      mailButton(url, 'Apri la Bussola'),
      paragraph(thanks),
    ]),
  }
}
