import { SECRET_MIN_LENGTH } from '@bussola/condiviso'
import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { secretControl } from '../src/door.ts'
import { createSecret, nodeHmacHex, secretMessage } from './door-secret.ts'

/** Un generatore finto: sempre gli stessi byte, 0, 1, 2… */
const counting = (size: number) => Uint8Array.from({ length: size }, (_, i) => i)

describe('il segreto della porta', () => {
  it('è di 32 byte casuali, in 64 cifre esadecimali: più lungo del minimo', () => {
    const sizes: number[] = []
    const { secret } = createSecret((size) => (sizes.push(size), counting(size)), nodeHmacHex)
    expect(sizes).toEqual([32])
    expect(secret).toMatch(/^[0-9a-f]{64}$/)
    expect(secret).toBe('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')
    expect(secret.length).toBeGreaterThanOrEqual(SECRET_MIN_LENGTH)
  })

  it('il controllo è quello che stampa setupPorta, con l’HMAC di Node', () => {
    const { secret, control } = createSecret(counting, nodeHmacHex)
    const hmac = (key: string, text: string) => createHmac('sha256', key).update(text, 'utf8').digest('hex')
    expect(control).toBe(secretControl(hmac, secret))
    expect(control).toMatch(/^[0-9a-f]{8}$/)
  })

  it('il testo da stampare dice il controllo e i due posti, e non contiene il segreto', () => {
    const { secret, control, message } = createSecret(counting, nodeHmacHex)
    expect(message).toBe(secretMessage(control))
    expect(message.split('\n')).toEqual([
      'Segreto nuovo copiato negli appunti: 64 caratteri, qui non si vede.',
      `Controllo: ${control}`,
      'Incollalo in due posti, senza passarlo in chat: nella proprietà PORTA_SECRET dello script della porta e nel segreto PORTA_SECRET di Cloudflare.',
      'Poi lancia setupPorta dall’editor: deve stampare lo stesso controllo.',
      'Alla fine copia qualcos’altro, così il segreto non resta negli appunti.',
    ])
    expect(message).not.toContain(secret)
    expect(message).not.toContain(secret.slice(0, 16))
  })
})
