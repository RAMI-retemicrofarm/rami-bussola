// Le parole con cui un link personale arriva al socio (flusso A, T9): la mail «Il tuo link per la Bussola di RAMI»,
// col tasto «Apri la Bussola», e il messaggio che la segreteria copia per WhatsApp. Sono gli unici due posti dove la
// chiave del link esiste in chiaro: nel Foglio, in KV e nei registri c'è solo la sua impronta (member-links.ts).
import { memberLinkUrl } from '@bussola/condiviso'
import { MEMBERS_URL, PRIVACY_URL } from './form.ts'
import { OFFICE_ADDRESS } from './members.ts'
import type { Mail } from './receipt.ts'

/** Il link da dare al socio: la chiave sta dopo il `#`, e non arriva a chi apre il link al posto della persona. */
export const memberLink = (key: string): string => memberLinkUrl(MEMBERS_URL, key)

const TEXT =
  'ecco il tuo link personale per la Bussola. Tocca «Apri la Bussola», poi «Entra nella Bussola». ' +
  'Non serve nessuna password. Il link è solo tuo: non inoltrarlo. Se non si apre, rispondi a questa mail.'

/** I nomi vengono dal Foglio: nell'HTML della mail entrano come testo. */
export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Lo stile sta nelle righe, perché i programmi di posta tolgono i fogli di stile. Colori e forme sono quelli di casa,
// come nella vetrina e nella pagina della segreteria (TSc): il tasto pisello col contorno a inchiostro, l'ombra netta e
// gli angoli da 6 px, alto e largo come prima; il testo a inchiostro, il piede in terra chiara. Il fondo resta quello
// del programma di posta: il contorno fa vedere il tasto anche dove l'ombra non arriva. Il carattere è quello del
// telefono, come nella pagina della segreteria: i caratteri della vetrina vivono nel sito.
const INK = '#4a3428'
const INK_LIGHT = '#725c4e'
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const BUTTON =
  `display:inline-block;padding:14px 30px;background:#bfd8a5;color:${INK};border:2px solid ${INK};` +
  `box-shadow:3px 3px 0 0 ${INK};font-size:18px;font-weight:bold;text-decoration:none;border-radius:6px`

/** Un tasto della mail: il link e la scritta, tutti e due come testo. */
export const mailButton = (url: string, label: string): string =>
  `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="${BUTTON}">${escapeHtml(label)}</a></p>`

/** L'HTML di una mail col tasto: i paragrafi già pronti, poi il piede con l'informativa. */
export const mailHtml = (paragraphs: readonly string[]): string =>
  [
    `<div style="font-family:${FONT};font-size:16px;line-height:1.5;color:${INK}">`,
    ...paragraphs,
    `<p style="font-size:13px;color:${INK_LIGHT}">Come usiamo i tuoi dati: <a href="${PRIVACY_URL}" style="color:${INK_LIGHT}">${PRIVACY_URL}</a></p>`,
    '</div>',
  ].join('\n')

const SUBJECT = 'Il tuo link per la Bussola di RAMI'

export function linkMail({ firstName, email, url }: { firstName: string; email: string; url: string }): Mail {
  const body = [
    `Ciao ${firstName},`,
    '',
    TEXT,
    '',
    'Apri la Bussola:',
    url,
    '',
    `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
  ].join('\n')
  const htmlBody = mailHtml([
    `<p>Ciao ${escapeHtml(firstName)},</p>`,
    `<p>${TEXT}</p>`,
    mailButton(url, 'Apri la Bussola'),
  ])
  return { to: email, name: 'Segreteria RAMI', replyTo: OFFICE_ADDRESS, subject: SUBJECT, body, htmlBody }
}

const MANY_TEXT =
  'a questa mail risultano iscritte più persone: ecco un link personale per ciascuna. ' +
  'Tocca il tasto col tuo nome, poi «Entra nella Bussola». Non serve nessuna password. ' +
  'Ogni link è personale: non inoltrarlo. Se non si apre, rispondi a questa mail.'

/**
 * Una mail sola per più soci iscritti con la stessa mail (una famiglia, un'azienda): un link per ciascuno, ognuno col
 * suo tasto «Entra come …». Chi chiede il link dal sito scrive la mail, non il nome: la porta manda i link di tutti.
 * I nomi li sceglie chi chiama, con il cognome quando due si chiamano uguale.
 */
export function linksMail({
  email,
  people,
}: {
  email: string
  people: readonly { name: string; url: string }[]
}): Mail {
  const body = [
    'Ciao,',
    '',
    MANY_TEXT,
    '',
    ...people.flatMap(({ name, url }) => [`Entra come ${name}:`, url, '']),
    `Come usiamo i tuoi dati: ${PRIVACY_URL}`,
  ].join('\n')
  const htmlBody = mailHtml([
    '<p>Ciao,</p>',
    `<p>${MANY_TEXT}</p>`,
    ...people.map(({ name, url }) => mailButton(url, `Entra come ${name}`)),
  ])
  return { to: email, name: 'Segreteria RAMI', replyTo: OFFICE_ADDRESS, subject: SUBJECT, body, htmlBody }
}

/**
 * Il messaggio da mandare in privato su WhatsApp a chi non usa la mail sul telefono. Il link sta su una riga sua,
 * senza punteggiatura attaccata: un punto preso dentro il link ne rovinerebbe la chiave.
 */
export function whatsAppLinkText({ firstName, url }: { firstName: string; url: string }): string {
  return (
    `Ciao ${firstName}, sono della segreteria di RAMI. Ecco il tuo link personale per la Bussola:\n${url}\n` +
    'Toccalo e poi tocca «Entra nella Bussola». Non serve nessuna password. ' +
    'Il link è solo tuo, non girarlo ad altri. Se non si apre, rispondimi qui.'
  )
}
