// Il segreto condiviso fra la vetrina e la porta dei soci (ADR 0003, T9): 32 byte casuali, in 64 cifre esadecimali,
// copiati negli appunti del Mac e mai stampati, perché non finiscano in un terminale, in un registro o in una chat. Si
// stampa solo il controllo, le prime 8 cifre dell'HMAC di un testo fisso (secretControl, in door.ts): setupPorta lo
// ricalcola dallo script della porta, e se torna uguale il segreto incollato è quello giusto. Si lancia con
// `npm run segreto -w motore`; le prove importano solo la parte pura.
import { createHmac, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { secretControl } from '../src/door.ts'

/** I byte del segreto: 32, cioè 256 bit, ben oltre il minimo di SECRET_MIN_LENGTH caratteri. */
const SECRET_BYTES = 32

/** L'HMAC-SHA256 di Node, in esadecimale minuscolo, come lo fanno la vetrina e la porta. */
export const nodeHmacHex = (secret: string, text: string) =>
  createHmac('sha256', secret).update(text, 'utf8').digest('hex')

/** Il testo che lo script stampa: il controllo e dove incollare il segreto, mai il segreto. */
export function secretMessage(control: string): string {
  return [
    'Segreto nuovo copiato negli appunti: 64 caratteri, qui non si vede.',
    `Controllo: ${control}`,
    'Incollalo in due posti, senza passarlo in chat: nella proprietà PORTA_SECRET dello script della porta e nel segreto PORTA_SECRET di Cloudflare.',
    'Poi lancia setupPorta dall’editor: deve stampare lo stesso controllo.',
    'Alla fine copia qualcos’altro, così il segreto non resta negli appunti.',
  ].join('\n')
}

/** Un segreto nuovo dal generatore che gli si passa, col suo controllo e il testo da stampare. */
export function createSecret(
  random: (size: number) => Uint8Array,
  hmacHex: (secret: string, text: string) => string,
): { secret: string; control: string; message: string } {
  const secret = Buffer.from(random(SECRET_BYTES)).toString('hex')
  const control = secretControl(hmacHex, secret)
  return { secret, control, message: secretMessage(control) }
}

if (import.meta.main) {
  const { secret, message } = createSecret((size) => randomBytes(size), nodeHmacHex)
  // Il segreto passa a pbcopy dall'ingresso, non dalla riga di comando: così non si vede nemmeno fra i processi.
  const copied = spawnSync('pbcopy', { input: secret })
  if (copied.error || copied.status !== 0) {
    console.log('Non riesco a copiare negli appunti (serve un Mac): niente creato.')
    process.exitCode = 1
  } else console.log(message)
}
