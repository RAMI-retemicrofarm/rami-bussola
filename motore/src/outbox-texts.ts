// Le parole di «Scrivi ai soci» (T5), tutte qui: l'oggetto e il testo di partenza del modulo per ogni tipo, e ciò che
// il motore aggiunge da sé a ogni mail e a ogni messaggio per WhatsApp (il saluto, «Come pagare», il link, la firma).
// Le ha scritte il designer (docs/design/flussi-critici.md, «I testi delle mail e di WhatsApp»): si cambiano qui,
// senza toccare la logica (outbox.ts). I testi di partenza vanno bene sia in una mail sia in un messaggio.
import type { SendKind } from './office-api.ts'

/** Il segnaposto dei testi di partenza: finché c'è, l'anteprima non parte (outbox.ts, `placeholderProblem`). */
export const PLACEHOLDER = '[DA SCRIVERE]'

/** Oggetto e testo di partenza del modulo, per tipo: la segreteria li cambia prima di mandare. */
export const DRAFTS: Record<SendKind, { subject: string; body: string }> = {
  reminder: {
    subject: 'Rinnova la tua quota di RAMI',
    body: [
      'È il momento di rinnovare la tua quota di RAMI. La quota è annuale: ti tiene socio della Rete e ti dà il voto ' +
        'in Assemblea.',
      'Il rinnovo si fa con un bonifico. Scrivi la causale come te la indichiamo: ci aiuta a riconoscere il tuo ' +
        'pagamento.',
      'Se hai già pagato, grazie: i bonifici possono metterci qualche giorno. Se qualcosa non torna, rispondi a ' +
        'questo messaggio.',
    ].join('\n\n'),
  },
  notice: {
    subject: "Convocazione dell'Assemblea dei soci di RAMI",
    body: [
      "Ti convochiamo all'Assemblea dei soci di RAMI.",
      'Prima convocazione: [DA SCRIVERE: giorno, ora e luogo]\nSeconda convocazione: [DA SCRIVERE: giorno, ora e luogo]',
      'Ordine del giorno:\n1. [DA SCRIVERE]\n2. [DA SCRIVERE]',
      'Se non puoi venire, puoi farti rappresentare da un altro socio con una delega scritta. Ogni socio può avere ' +
        'una sola delega.',
      'Se hai domande, rispondi a questo messaggio.',
    ].join('\n\n'),
  },
  message: {
    subject: '[DA SCRIVERE]',
    body: '[DA SCRIVERE: la comunicazione]\n\nSe hai domande, rispondi a questo messaggio.',
  },
  opening: {
    subject: 'La Bussola di RAMI è aperta: ecco il tuo link',
    body: [
      'La Bussola è la pagina dove vedi cosa succede in RAMI: i gruppi, i cantieri e gli impegni. Si apre dal ' +
        'telefono, senza installare niente.',
      'Per entrare tocca «Apri la Bussola». Non serve nessuna password. Il link è solo tuo: non inoltrarlo. Se non ' +
        'si apre, rispondi a questo messaggio.',
    ].join('\n\n'),
  },
}

/** Ciò che il motore aggiunge alle mail. */
export const MAIL_TEXTS = {
  /** Col solo nome di battesimo. */
  greeting: (firstName: string) => (firstName ? `Ciao ${firstName},` : 'Ciao,'),
  /** Un dato per riga, perché l'IBAN si possa selezionare con un dito. */
  payLines: ({ amount, year, iban, reason }: { amount: string; year: string; iban: string; reason: string }) => [
    'Come pagare',
    `Importo: ${amount} € (quota ${year})`,
    `IBAN: ${iban}`,
    `Causale: ${reason}`,
  ],
  linkButton: 'Apri la Bussola',
  /** Al posto del link, nell'anteprima: il link vero nasce solo quando la mail parte. */
  linkPlaceholder: '[il tuo link personale]',
  signature: ['Grazie,', 'la segreteria di RAMI'],
  privacy: (url: string) => `Come usiamo i tuoi dati: ${url}`,
}

/** Il messaggio per WhatsApp, che il motore compone per ogni persona: niente piè di pagina sui dati. */
export const WHATSAPP_TEXTS = {
  greeting: (firstName: string) =>
    firstName ? `Ciao ${firstName}, sono della segreteria di RAMI.` : 'Ciao, sono della segreteria di RAMI.',
  signature: 'Grazie, la segreteria di RAMI',
  /**
   * L'apertura: WhatsApp mostra da sé il riquadro del link («Entra nella Bussola»), e il messaggio non lo ripete. Il
   * link sta su una riga sua, senza segni attaccati: un punto preso dentro ne rovinerebbe la chiave.
   */
  opening: (firstName: string, url: string) =>
    [
      `Ciao${firstName ? ` ${firstName}` : ''}, sono della segreteria di RAMI. La Bussola è aperta: è la pagina dove ` +
        'vedi cosa succede in RAMI, dai gruppi ai cantieri. Questo è il tuo link:',
      url,
      'Toccalo per entrare. Il link è solo tuo: non girarlo ad altri. Se non si apre, rispondimi qui.',
    ].join('\n'),
}
