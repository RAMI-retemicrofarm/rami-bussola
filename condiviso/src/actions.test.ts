import { describe, expect, it } from 'vitest'
import {
  ACTIONS_VECTOR,
  applyPayload,
  checkSigned,
  cleanProgressText,
  confirmPayload,
  deliverPayload,
  DOOR_ACTIONS,
  DOOR_OUTCOMES,
  doorAnswerJson,
  isEmailShape,
  joinPayload,
  linkPayload,
  NONCE_SECONDS,
  parseApplyPayload,
  parseConfirmPayload,
  parseDeliverPayload,
  parseDoorAnswer,
  parseJoinPayload,
  parseLinkPayload,
  parseProgressPayload,
  parseSignedRequest,
  PROGRESS_MAX,
  progressPayload,
  sameHex,
  SECRET_MIN_LENGTH,
  signedRequestBody,
  signingInput,
  SIGNATURE_WINDOW_MS,
  type DoorAction,
  type SignedRequest,
} from './actions.ts'
import { contactIn } from './personal-data.ts'

// L'HMAC del vettore lo provano i due runtime che lo fanno: la vetrina con Web Crypto, la porta con il suo
// (`Utilities` in Google, `node:crypto` nelle prove). Qui si prova ciò che deve tornare uguale nei due.
const signed: SignedRequest = { ...ACTIONS_VECTOR.request, signature: ACTIONS_VECTOR.signature }
const now = ACTIONS_VECTOR.request.at

describe('signingInput', () => {
  it('mette in fila versione, azione, ora, nonce e contenuto: è il testo del vettore di prova', () => {
    expect(signingInput(ACTIONS_VECTOR.request)).toBe(ACTIONS_VECTOR.input)
    expect(ACTIONS_VECTOR.input.split('\n')).toEqual([
      'bussola-porta-v1',
      'link',
      '1795338000000',
      '000102030405060708090a0b0c0d0e0f',
      '{"email":"socia@example.org"}',
    ])
  })

  it('cambia se cambia l’azione, l’ora, il nonce o il contenuto: la firma li lega tutti e quattro', () => {
    const base = signingInput(ACTIONS_VECTOR.request)
    const other = (change: Partial<Omit<SignedRequest, 'signature'>>) =>
      signingInput({ ...ACTIONS_VECTOR.request, ...change })
    expect(other({ action: 'altra' as DoorAction })).not.toBe(base)
    expect(other({ at: now + 1 })).not.toBe(base)
    expect(other({ nonce: 'f'.repeat(32) })).not.toBe(base)
    expect(other({ payload: '{"email":"altra@example.org"}' })).not.toBe(base)
  })

  it('il contenuto sta in fondo: un a capo dentro non lo fa passare per un altro campo', () => {
    const moved = signingInput({ ...ACTIONS_VECTOR.request, nonce: 'a'.repeat(32), payload: 'b\nc' })
    const other = signingInput({ ...ACTIONS_VECTOR.request, nonce: 'a'.repeat(32) + '\nb', payload: 'c' })
    expect(moved).toBe(other)
    // Il secondo non è una richiesta: il nonce con un a capo non passa la forma.
    expect(parseSignedRequest(JSON.stringify({ ...signed, nonce: 'a'.repeat(32) + '\nb', payload: 'c' }))).toBeNull()
  })
})

describe('parseSignedRequest', () => {
  const parse = (change: Record<string, unknown>) => parseSignedRequest(JSON.stringify({ ...signed, ...change }))

  it('rilegge ciò che signedRequestBody scrive', () => {
    expect(parseSignedRequest(signedRequestBody(signed))).toEqual(signed)
  })

  it('scarta ciò che non è un oggetto JSON', () => {
    for (const text of ['', 'pronta', '[]', 'null', '"link"', '{']) expect(parseSignedRequest(text)).toBeNull()
  })

  it('scarta un’azione che la porta non conosce', () => {
    expect(DOOR_ACTIONS).toEqual(['link', 'apply', 'join', 'progress', 'deliver', 'confirm'])
    expect(parse({ action: 'ritira' })).toBeNull()
    expect(parse({ action: 7 })).toBeNull()
  })

  it('scarta un’ora che non è un numero intero di millisecondi', () => {
    for (const at of ['1795338000000', 1795338000000.5, -1, 0, null, Number.MAX_VALUE]) {
      expect(parse({ at })).toBeNull()
    }
  })

  it('scarta un nonce o una firma con la forma sbagliata', () => {
    for (const nonce of ['', 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), 'g'.repeat(32), 12]) {
      expect(parse({ nonce })).toBeNull()
    }
    for (const signature of ['', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), null]) {
      expect(parse({ signature })).toBeNull()
    }
  })

  it('scarta un contenuto che non è un testo, o troppo lungo', () => {
    expect(parse({ payload: { email: 'socia@example.org' } })).toBeNull()
    expect(parse({ payload: 'x'.repeat(2001) })).toBeNull()
    expect(parse({ payload: 'x'.repeat(2000) })).not.toBeNull()
  })

  it('scarta un campo in più: ciò che non è firmato non viaggia', () => {
    expect(parse({ memberNumber: '101' })).toBeNull()
  })

  it('scarta un campo che manca', () => {
    for (const name of ['action', 'at', 'nonce', 'payload', 'signature'] as const) {
      const rest: Record<string, unknown> = { ...signed }
      delete rest[name]
      expect(parseSignedRequest(JSON.stringify(rest))).toBeNull()
    }
  })

  it('scarta un testo troppo lungo senza nemmeno leggerlo', () => {
    expect(parseSignedRequest(JSON.stringify({ ...signed, payload: 'x'.repeat(5000) }))).toBeNull()
  })
})

describe('checkSigned', () => {
  it('passa una richiesta con la firma giusta, fatta adesso', () => {
    expect(checkSigned(signed, ACTIONS_VECTOR.signature, now)).toBe('ok')
  })

  it('vale 5 minuti, prima e dopo: oltre è scaduta', () => {
    expect(SIGNATURE_WINDOW_MS).toBe(300_000)
    expect(checkSigned(signed, ACTIONS_VECTOR.signature, now + SIGNATURE_WINDOW_MS)).toBe('ok')
    expect(checkSigned(signed, ACTIONS_VECTOR.signature, now + SIGNATURE_WINDOW_MS + 1)).toBe('expired')
    expect(checkSigned(signed, ACTIONS_VECTOR.signature, now - SIGNATURE_WINDOW_MS)).toBe('ok')
    expect(checkSigned(signed, ACTIONS_VECTOR.signature, now - SIGNATURE_WINDOW_MS - 1)).toBe('expired')
  })

  it('rifiuta una firma diversa da quella rifatta', () => {
    expect(checkSigned(signed, 'f'.repeat(64), now)).toBe('signature')
    expect(checkSigned({ ...signed, signature: '0'.repeat(64) }, ACTIONS_VECTOR.signature, now)).toBe('signature')
  })

  it('il nonce si ricorda il doppio della finestra: una richiesta ancora valida non passa due volte', () => {
    expect(NONCE_SECONDS * 1000).toBe(2 * SIGNATURE_WINDOW_MS)
  })

  it('il segreto ha almeno 32 caratteri, e quello del vettore di prova li ha', () => {
    expect(SECRET_MIN_LENGTH).toBe(32)
    expect(ACTIONS_VECTOR.secret.length).toBeGreaterThanOrEqual(SECRET_MIN_LENGTH)
  })
})

describe('sameHex', () => {
  it('dice se due testi sono uguali, senza fermarsi alla prima differenza', () => {
    expect(sameHex('abc123', 'abc123')).toBe(true)
    expect(sameHex('abc123', 'abc124')).toBe(false)
    expect(sameHex('abc123', 'bbc123')).toBe(false)
    expect(sameHex('abc', 'abc1')).toBe(false)
    expect(sameHex('', '')).toBe(true)
  })
})

describe('il contenuto di «Mandami un nuovo link»', () => {
  it('porta solo la mail, normalizzata', () => {
    expect(linkPayload('  Socia@Example.ORG ')).toBe('{"email":"socia@example.org"}')
    expect(parseLinkPayload(linkPayload('  Socia@Example.ORG '))).toEqual({ email: 'socia@example.org' })
    expect(linkPayload('socia@example.org')).toBe(ACTIONS_VECTOR.request.payload)
  })

  it('scarta ciò che non ha la forma di una mail', () => {
    for (const email of [
      '',
      'socia',
      'socia@',
      '@example.org',
      'so cia@example.org',
      'a@b@c',
      'a'.repeat(250) + '@b.it',
    ]) {
      expect(isEmailShape(email)).toBe(false)
      expect(parseLinkPayload(JSON.stringify({ email }))).toBeNull()
    }
    expect(isEmailShape('socia@example.org')).toBe(true)
    expect(isEmailShape('a@b')).toBe(true)
  })

  it('scarta una mail non normalizzata, un campo in più o un testo che non è JSON', () => {
    expect(parseLinkPayload('{"email":"Socia@Example.org"}')).toBeNull()
    expect(parseLinkPayload('{"email":" socia@example.org"}')).toBeNull()
    expect(parseLinkPayload('{"email":"socia@example.org","memberNumber":"101"}')).toBeNull()
    expect(parseLinkPayload('{"email":7}')).toBeNull()
    expect(parseLinkPayload('socia@example.org')).toBeNull()
    expect(parseLinkPayload('null')).toBeNull()
  })
})

describe('il contenuto di «Mi candido»', () => {
  const request = { memberNumber: '34', commitmentId: 'IMP-0006' }

  it('porta il numero socio e l’impegno, e si rilegge com’è', () => {
    expect(applyPayload(request)).toBe('{"memberNumber":"34","commitmentId":"IMP-0006"}')
    expect(parseApplyPayload(applyPayload(request))).toEqual(request)
    expect(parseApplyPayload(applyPayload({ memberNumber: 'RM-2026-07', commitmentId: 'IMP-12' }))).toEqual({
      memberNumber: 'RM-2026-07',
      commitmentId: 'IMP-12',
    })
  })

  it('scarta un numero socio che non è un numero socio', () => {
    for (const memberNumber of ['', 'Mario', 'socia@example.org', '3 4', 34, null]) {
      expect(parseApplyPayload(JSON.stringify({ ...request, memberNumber }))).toBeNull()
    }
  })

  it('scarta un impegno che non ha la forma IMP-0001', () => {
    for (const commitmentId of ['', 'IMP-', 'imp-0006', 'IMP-0006 ', 'CAN-0001', 6, null]) {
      expect(parseApplyPayload(JSON.stringify({ ...request, commitmentId }))).toBeNull()
    }
  })

  it('scarta un campo in più, uno che manca o un testo che non è un oggetto JSON', () => {
    expect(parseApplyPayload(JSON.stringify({ ...request, email: 'socia@example.org' }))).toBeNull()
    expect(parseApplyPayload(JSON.stringify({ memberNumber: '34' }))).toBeNull()
    expect(parseApplyPayload(JSON.stringify({ memberNumber: '34', groupId: 'GDL-orti' }))).toBeNull()
    for (const text of ['', 'null', '[]', '"IMP-0006"', '{']) expect(parseApplyPayload(text)).toBeNull()
  })
})

describe('il contenuto di «Voglio partecipare»', () => {
  const request = { memberNumber: '34', groupId: 'GDL-orti' }

  it('porta il numero socio e il GdL, e si rilegge com’è', () => {
    expect(joinPayload(request)).toBe('{"memberNumber":"34","groupId":"GDL-orti"}')
    expect(parseJoinPayload(joinPayload(request))).toEqual(request)
  })

  it('il GdL è un testo senza spazi, di al più 40 caratteri: gli id della scheda «GdL» non hanno altra forma', () => {
    expect(parseJoinPayload(joinPayload({ ...request, groupId: 'g'.repeat(40) }))).not.toBeNull()
    for (const groupId of ['', 'g'.repeat(41), 'GDL orti', ' GDL-orti', 'GDL-orti\n', 7, null]) {
      expect(parseJoinPayload(JSON.stringify({ ...request, groupId }))).toBeNull()
    }
  })

  it('scarta un numero socio sbagliato, un campo in più o uno che manca', () => {
    expect(parseJoinPayload(JSON.stringify({ ...request, memberNumber: 'Lia' }))).toBeNull()
    expect(parseJoinPayload(JSON.stringify({ ...request, commitmentId: 'IMP-0006' }))).toBeNull()
    expect(parseJoinPayload(JSON.stringify({ groupId: 'GDL-orti' }))).toBeNull()
    expect(parseJoinPayload('GDL-orti')).toBeNull()
  })
})

describe('il testo di «A che punto sono»', () => {
  it('toglie gli spazi ai bordi, fa degli a capo e delle tabulazioni uno spazio, e comprime gli spazi ripetuti', () => {
    expect(cleanProgressText('  Fatte le prime due mappe.  ')).toBe('Fatte le prime due mappe.')
    expect(cleanProgressText('Prima riga\nseconda\r\nterza\tquarta')).toBe('Prima riga seconda terza quarta')
    expect(cleanProgressText('Due   spazi \n\n e un a capo')).toBe('Due spazi e un a capo')
  })

  it('da 3 a 500 caratteri, contati dopo la pulizia', () => {
    expect(PROGRESS_MAX).toBe(500)
    expect(cleanProgressText('Sì.')).toBe('Sì.')
    expect(cleanProgressText('ok')).toBeNull()
    expect(cleanProgressText('  ok \n ')).toBeNull()
    expect(cleanProgressText('')).toBeNull()
    expect(cleanProgressText('a'.repeat(500))).toBe('a'.repeat(500))
    expect(cleanProgressText('a'.repeat(501))).toBeNull()
    expect(cleanProgressText(` ${'a'.repeat(500)}\n`)).toBe('a'.repeat(500))
  })

  it('niente chiocciole: una mail non finisce sul sito', () => {
    expect(cleanProgressText('Scrivimi a socia@example.org')).toBeNull()
    expect(cleanProgressText('@orti')).toBeNull()
  })

  it('niente numeri di telefono, col riconoscimento delle istantanee; le date e le ore restano', () => {
    expect(cleanProgressText('Chiamami al 333 123 4567')).toBeNull()
    expect(cleanProgressText('Per dubbi: 0544.123456')).toBeNull()
    expect(cleanProgressText('Mappe consegnate il 12/11/2026 alle 18:30, la prossima il 3.12')).toBe(
      'Mappe consegnate il 12/11/2026 alle 18:30, la prossima il 3.12',
    )
    expect(contactIn('Chiamami al 333 123 4567')).toBe('c’è un numero di telefono')
  })

  it('niente caratteri di controllo', () => {
    for (const control of ['\u0000', '\u0007', '\u001b', '\u007f', '\u0085', '\u009f', '\v', '\f'])
      expect(cleanProgressText(`A metà${control}strada`), JSON.stringify(control)).toBeNull()
  })

  it('un valore che non è un testo non passa', () => {
    for (const value of [null, undefined, 7, ['testo']])
      expect(cleanProgressText(value as unknown as string)).toBeNull()
  })
})

describe('il contenuto di «A che punto sono»', () => {
  const request = { memberNumber: '7', commitmentId: 'IMP-0003', text: 'Fatte le prime due mappe.' }

  it('porta il numero socio, l’impegno e il testo, e si rilegge com’è', () => {
    expect(progressPayload(request)).toBe(
      '{"memberNumber":"7","commitmentId":"IMP-0003","text":"Fatte le prime due mappe."}',
    )
    expect(parseProgressPayload(progressPayload(request))).toEqual(request)
  })

  it('accetta solo un testo già pulito: chi firma lo pulisce, chi riceve non lo riscrive', () => {
    for (const text of [' Fatte le mappe.', 'Fatte\nle mappe.', 'Fatte  le mappe.', 'ok', 'a'.repeat(501)]) {
      expect(parseProgressPayload(JSON.stringify({ ...request, text })), JSON.stringify(text)).toBeNull()
    }
    expect(parseProgressPayload(JSON.stringify({ ...request, text: 'a'.repeat(500) }))).not.toBeNull()
    expect(parseProgressPayload(JSON.stringify({ ...request, text: 'Scrivi a socia@example.org' }))).toBeNull()
    expect(parseProgressPayload(JSON.stringify({ ...request, text: 7 }))).toBeNull()
  })

  it('scarta un numero socio o un impegno sbagliati, un campo in più o uno che manca', () => {
    expect(parseProgressPayload(JSON.stringify({ ...request, memberNumber: 'Lia' }))).toBeNull()
    expect(parseProgressPayload(JSON.stringify({ ...request, commitmentId: 'imp-0003' }))).toBeNull()
    expect(parseProgressPayload(JSON.stringify({ ...request, email: 'socia@example.org' }))).toBeNull()
    expect(parseProgressPayload(JSON.stringify({ memberNumber: '7', commitmentId: 'IMP-0003' }))).toBeNull()
    for (const text of ['', 'null', '[]', '{']) expect(parseProgressPayload(text)).toBeNull()
  })

  it('il testo più lungo, coi caratteri che JSON allunga, sta dentro il contenuto che la porta accetta', () => {
    const payload = progressPayload({ ...request, memberNumber: 'RM-2026-0007', text: '"'.repeat(PROGRESS_MAX) })
    expect(parseProgressPayload(payload)).not.toBeNull()
    expect(payload.length).toBeLessThanOrEqual(2000)
  })
})

describe('il contenuto di «Ho consegnato»', () => {
  const request = { memberNumber: '7', commitmentId: 'IMP-0003' }

  it('porta il numero socio e l’impegno, e si rilegge com’è', () => {
    expect(deliverPayload(request)).toBe('{"memberNumber":"7","commitmentId":"IMP-0003"}')
    expect(parseDeliverPayload(deliverPayload(request))).toEqual(request)
  })

  it('scarta un numero socio o un impegno sbagliati, un campo in più o uno che manca', () => {
    expect(parseDeliverPayload(JSON.stringify({ ...request, memberNumber: 'socia@example.org' }))).toBeNull()
    expect(parseDeliverPayload(JSON.stringify({ ...request, commitmentId: 'IMP-' }))).toBeNull()
    expect(parseDeliverPayload(JSON.stringify({ ...request, text: 'Fatto.' }))).toBeNull()
    expect(parseDeliverPayload(JSON.stringify({ commitmentId: 'IMP-0003' }))).toBeNull()
    for (const text of ['', 'null', '[]', '"IMP-0003"']) expect(parseDeliverPayload(text)).toBeNull()
  })
})

describe('il contenuto di «Confermo la consegna»', () => {
  it('porta la mail di chi verifica, normalizzata, e l’impegno; niente numero socio', () => {
    const payload = confirmPayload({ email: '  Verifica@Example.ORG ', commitmentId: 'IMP-0003' })
    expect(payload).toBe('{"email":"verifica@example.org","commitmentId":"IMP-0003"}')
    expect(parseConfirmPayload(payload)).toEqual({ email: 'verifica@example.org', commitmentId: 'IMP-0003' })
  })

  it('scarta una mail non normalizzata o senza la forma, un impegno sbagliato, un numero socio o un campo che manca', () => {
    const request = { email: 'verifica@example.org', commitmentId: 'IMP-0003' }
    expect(parseConfirmPayload(JSON.stringify({ ...request, email: 'Verifica@example.org' }))).toBeNull()
    expect(parseConfirmPayload(JSON.stringify({ ...request, email: 'verifica' }))).toBeNull()
    expect(parseConfirmPayload(JSON.stringify({ ...request, commitmentId: 'CAN-0003' }))).toBeNull()
    expect(parseConfirmPayload(JSON.stringify({ ...request, memberNumber: '12' }))).toBeNull()
    expect(parseConfirmPayload(JSON.stringify({ email: 'verifica@example.org' }))).toBeNull()
    for (const text of ['', 'null', '[]', '{']) expect(parseConfirmPayload(text)).toBeNull()
  })
})

describe('la risposta della porta a «Mi candido» e «Voglio partecipare»', () => {
  const parse = (text: string) => parseDoorAnswer(JSON.parse(text))

  it('dice l’esito; «ok» è vero solo se la richiesta c’è, fatta adesso o già prima', () => {
    expect(DOOR_OUTCOMES).toEqual(['done', 'already', 'refused', 'noReferent', 'noEmail', 'full'])
    expect(doorAnswerJson({ outcome: 'done' })).toBe('{"ok":true,"outcome":"done"}')
    expect(doorAnswerJson({ outcome: 'already', on: '2026-11-20' })).toBe(
      '{"ok":true,"outcome":"already","on":"2026-11-20"}',
    )
    for (const outcome of ['refused', 'noReferent', 'noEmail', 'full'] as const) {
      expect(doorAnswerJson({ outcome })).toBe(`{"ok":false,"outcome":"${outcome}"}`)
    }
  })

  it('si rilegge com’è, per ogni esito', () => {
    for (const outcome of DOOR_OUTCOMES) {
      const answer = outcome === 'already' ? { outcome, on: '2026-11-20' } : { outcome }
      expect(parse(doorAnswerJson(answer))).toEqual(answer)
    }
  })

  it('il giorno della richiesta di prima va solo con «already», e lì non manca', () => {
    expect(doorAnswerJson({ outcome: 'done', on: '2026-11-20' })).toBe('{"ok":true,"outcome":"done"}')
    expect(parse('{"ok":true,"outcome":"done","on":"2026-11-20"}')).toBeNull()
    expect(parse('{"ok":false,"outcome":"full","on":"2026-11-20"}')).toBeNull()
    expect(parse('{"ok":true,"outcome":"already"}')).toBeNull()
    expect(parse('{"ok":true,"outcome":"already","on":"20/11/2026"}')).toBeNull()
    expect(parse('{"ok":true,"outcome":"already","on":"2026-02-30"}')).toBeNull()
  })

  it('scarta un esito sconosciuto, un «ok» che non torna con l’esito, o un campo in più', () => {
    expect(parse('{"ok":true,"outcome":"maybe"}')).toBeNull()
    expect(parse('{"ok":true}')).toBeNull()
    expect(parse('{"ok":false,"outcome":"done"}')).toBeNull()
    expect(parse('{"ok":true,"outcome":"refused"}')).toBeNull()
    expect(parse('{"outcome":"done"}')).toBeNull()
    expect(parse('{"ok":"true","outcome":"done"}')).toBeNull()
    expect(parse('{"ok":true,"outcome":"done","memberNumber":"34"}')).toBeNull()
    for (const value of [null, 'done', ['done'], 7]) expect(parseDoorAnswer(value)).toBeNull()
  })

  it('il rifiuto di firma e forma resta {"ok":false}: non è un esito', () => {
    expect(parse('{"ok":false}')).toBeNull()
  })
})
