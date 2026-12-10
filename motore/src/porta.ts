// La porta di servizio (ADR 0003): un progetto a parte, distribuito «Chiunque», che riceve dalla vetrina le richieste
// firmate. Da T9 «Mandami un nuovo link», che risponde solo `{"ok":true}` o `{"ok":false}`: la vetrina non deve poter
// dire a nessuno se una mail è di un socio. Da T10 «Mi candido» e «Voglio partecipare», che rispondono con l'esito
// (doorAnswerJson, in condiviso). Tutto sta in door.ts.
import { checkDoor, handleDoor } from './door.ts'
import { doorCheckDeps, doorDeps } from './google.ts'

const answer = (json: string) => ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON)

export function doPost(e?: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  try {
    const text = typeof e?.postData?.contents === 'string' ? e.postData.contents : ''
    return answer(handleDoor(text, doorDeps()))
  } catch {
    // Il messaggio d'errore di Google può contenere un indirizzo o un valore: nel registro va un testo fisso.
    console.log('porta: errore inatteso, la richiesta non è andata a buon fine')
    return answer(JSON.stringify({ ok: false }))
  }
}

/**
 * Da lanciare dall'editor della porta: la prima volta Google chiede di autorizzare i servizi (il Foglio, la posta, la
 * cache, il lucchetto, Cloudflare); poi dice cosa manca e cosa risponde, senza mostrare nessun valore.
 */
export function setupPorta(): string {
  const text = checkDoor(doorCheckDeps()).join('\n')
  console.log(text)
  return text
}
