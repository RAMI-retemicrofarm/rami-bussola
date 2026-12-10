import { describe, expect, it } from 'vitest'
import { accessHealth, accessList, type AccessSeen } from './access.ts'
import type { PersonRow } from './content.ts'

const person = (email: string, roles: PersonRow['roles']): PersonRow => ({
  email,
  memberNumber: null,
  roles,
  groupId: null,
})

describe('accessList', () => {
  it('ha le mail delle persone con almeno un ruolo, compresa chi cura la Bussola, nell’ordine del Foglio', () => {
    const list = accessList([
      person('direttivo@example.org', ['board']),
      person('cura@example.org', ['keeper']),
      person('senza.ruolo@example.org', []),
    ])
    expect(list).toEqual(['direttivo@example.org', 'cura@example.org'])
  })

  it('normalizza le mail e toglie i doppioni', () => {
    const list = accessList([person(' Cura@Example.org ', ['keeper']), person('cura@example.org', ['board'])])
    expect(list).toEqual(['cura@example.org'])
  })
})

/** Il contesto di una prova: la lista che «Salute» ha mostrato l'ultima volta, e ciò che si sa di Cloudflare. */
const seen = (given: Partial<AccessSeen> = {}): AccessSeen => ({
  shown: null,
  aligned: null,
  alignedOn: null,
  written: '',
  ...given,
})
const TODAY = '2026-12-12'
const people = (count: number) => Array.from({ length: count }, (_, i) => `p${i}@example.org`)

describe('accessHealth', () => {
  it('la prima volta chiede di copiare in Cloudflare la lista intera, e di scrivere «fatto»: l’azione prima, l’elenco in fondo', () => {
    expect(accessHealth(['a@example.org', 'b@example.org'], seen(), TODAY)).toEqual({
      status: 'da guardare',
      note:
        'Da copiare in Cloudflare Access, nella regola della Bussola: le 2 mail dell’elenco in fondo. Poi scrivi ' +
        '«fatto» al posto di tutto questo testo. In tutto 2 persone su 50. Elenco: a@example.org, b@example.org.',
      changed: true,
      aligned: null,
      alignedOn: null,
    })
  })

  it('finché nessuno dice «fatto» la nota resta la lista intera, anche se la lista cambia', () => {
    const first = accessHealth(['a@example.org'], seen(), TODAY)
    const next = accessHealth(['a@example.org', 'b@example.org'], seen({ shown: ['a@example.org'] }), TODAY)
    expect(first.aligned).toBeNull()
    expect(next.note).toContain('le 2 mail dell’elenco in fondo.')
    expect(next.note).toContain('Elenco: a@example.org, b@example.org.')
    expect(next.changed).toBe(true)
    expect(next.aligned).toBeNull()
  })

  it('«fatto» chiude la nota: la lista che «Salute» mostrava diventa quella di Cloudflare', () => {
    const done = accessHealth(
      ['a@example.org', 'b@example.org'],
      seen({ shown: ['a@example.org', 'b@example.org'], written: 'fatto' }),
      TODAY,
    )
    expect(done).toEqual({
      status: 'a posto',
      note: 'Allineata il 12/12/2026. In tutto 2 persone su 50.',
      changed: false,
      aligned: ['a@example.org', 'b@example.org'],
      alignedOn: TODAY,
    })
  })

  it.each(['fatto', 'Fatto', 'FATTO!', ' fatto ', 'fatto il 12/12', 'Fatto, revocata la sessione'])(
    'vale scritto così: «%s»',
    (written) => {
      const done = accessHealth(['a@example.org'], seen({ shown: ['a@example.org'], written }), TODAY)
      expect(done.aligned).toEqual(['a@example.org'])
    },
  )

  it.each([
    '',
    'fattore',
    'non ho fatto',
    'ok',
    'Da copiare in Cloudflare Access, nella regola della Bussola: la mail dell’elenco in fondo. Poi scrivi «fatto» al ' +
      'posto di tutto questo testo. In tutto 1 persona su 50. Elenco: a@example.org.',
  ])('non vale: «%s»', (written) => {
    const health = accessHealth(['a@example.org'], seen({ shown: ['a@example.org'], written }), TODAY)
    expect(health.aligned).toBeNull()
    expect(health.status).toBe('da guardare')
  })

  it('dopo l’allineamento, quando la lista cambia dice cosa fare: chi aggiungere, chi togliere, e la revoca', () => {
    const health = accessHealth(
      ['a@example.org', 'c@example.org'],
      seen({
        shown: ['a@example.org', 'b@example.org'],
        aligned: ['a@example.org', 'b@example.org'],
        alignedOn: '2026-12-01',
      }),
      TODAY,
    )
    expect(health).toEqual({
      status: 'da guardare',
      note:
        'Da fare in Cloudflare Access: aggiungi c@example.org; togli b@example.org e revoca la sua sessione. Poi ' +
        'scrivi «fatto» al posto di tutto questo testo. In tutto 2 persone su 50.',
      changed: true,
      aligned: ['a@example.org', 'b@example.org'],
      alignedOn: '2026-12-01',
    })
  })

  it('dice solo le parti che servono', () => {
    const from = (aligned: string[], list: string[]) =>
      accessHealth(list, seen({ shown: aligned, aligned, alignedOn: '2026-12-01' }), TODAY).note
    expect(from(['a@example.org', 'b@example.org'], ['a@example.org'])).toBe(
      'Da fare in Cloudflare Access: togli b@example.org e revoca la sua sessione. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 1 persona su 50.',
    )
    expect(from(['a@example.org'], ['a@example.org', 'b@example.org'])).toBe(
      'Da fare in Cloudflare Access: aggiungi b@example.org. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 2 persone su 50.',
    )
    expect(from(['a@example.org', 'b@example.org', 'c@example.org'], ['a@example.org'])).toBe(
      'Da fare in Cloudflare Access: togli b@example.org, c@example.org e revoca le loro sessioni. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 1 ' +
        'persona su 50.',
    )
  })

  it('una mail sbagliata corretta dopo venti minuti non lascia «togli»: non era mai stata messa in Cloudflare', () => {
    const aligned = ['a@example.org']
    // Il giro con la mail sbagliata, e nessuno scrive «fatto».
    const wrong = accessHealth(
      ['a@example.org', 'sbagliata@example.org'],
      seen({ shown: aligned, aligned, alignedOn: '2026-12-01' }),
      TODAY,
    )
    expect(wrong.note).toContain('aggiungi sbagliata@example.org')
    // Il giro dopo la correzione.
    const right = accessHealth(
      ['a@example.org', 'giusta@example.org'],
      seen({ shown: ['a@example.org', 'sbagliata@example.org'], aligned, alignedOn: '2026-12-01' }),
      TODAY,
    )
    expect(right.note).toContain('aggiungi giusta@example.org')
    expect(right.note).not.toContain('sbagliata')
    expect(right.note).not.toContain('togli')
  })

  it('«fatto» vale per la lista mostrata, non per ciò che è cambiato dopo: il cambio resta da fare', () => {
    // «Salute» mostrava a e b; prima del «fatto» nel Foglio è entrata c, che nessuno ha ancora visto scritta.
    const health = accessHealth(
      ['a@example.org', 'b@example.org', 'c@example.org'],
      seen({ shown: ['a@example.org', 'b@example.org'], written: 'fatto' }),
      TODAY,
    )
    expect(health.aligned).toEqual(['a@example.org', 'b@example.org'])
    expect(health.note).toContain('aggiungi c@example.org')
    expect(health.status).toBe('da guardare')
  })

  it('se torna uguale a quella allineata, anche in un altro ordine, non c’è niente da fare', () => {
    const health = accessHealth(
      ['b@example.org', 'a@example.org'],
      seen({
        shown: ['a@example.org', 'b@example.org'],
        aligned: ['a@example.org', 'b@example.org'],
        alignedOn: '2026-12-01',
      }),
      TODAY,
    )
    expect(health).toMatchObject({
      status: 'a posto',
      note: 'Allineata il 01/12/2026. In tutto 2 persone su 50.',
      changed: false,
    })
  })

  it('i posti: 39 no, 40 (l’80%) sì, 41 sì, anche con la lista allineata', () => {
    const at = (count: number) => {
      const list = people(count)
      return accessHealth(list, seen({ shown: list, aligned: list, alignedOn: '2026-12-01' }), TODAY)
    }
    expect(at(39).status).toBe('a posto')
    expect(at(39).note).toBe('Allineata il 01/12/2026. In tutto 39 persone su 50.')
    expect(at(40).status).toBe('da guardare')
    expect(at(40).note).toBe(
      'Allineata il 01/12/2026. In tutto 40 persone su 50 (80%). Restano 10 posti gratuiti di Access: finiti quelli, ' +
        'chi è nuovo non entra. Niente da fare adesso.',
    )
    expect(at(41).status).toBe('da guardare')
    expect(at(41).note).toContain('In tutto 41 persone su 50 (82%). Restano 9 posti gratuiti di Access: finiti quelli')
    expect(at(49).note).toContain('In tutto 49 persone su 50 (98%). Resta 1 posto gratuito di Access: finito quello')
    expect(at(50).status).toBe('da guardare')
    expect(at(50).note).toBe(
      'Allineata il 01/12/2026. In tutto 50 persone su 50 (100%). I 50 posti gratuiti di Access sono tutti presi: chi ' +
        'è nuovo non entra. Niente da fare adesso.',
    )
    // Sotto l'80% «Niente da fare» non serve: la riga è già a posto.
    expect(at(39).note).not.toContain('Niente da fare')
  })

  it('da 40 posti in su la nota non dice mai «finiti» finché ne resta uno', () => {
    for (let count = 40; count < 50; count++) {
      const list = people(count)
      const note = accessHealth(list, seen({ shown: list, aligned: list, alignedOn: '2026-12-01' }), TODAY).note
      expect(note).not.toMatch(/[Ff]initi i|tutti presi/)
    }
  })

  it('con 40 persone e qualcosa da fare la nota dice prima cosa fare e il «fatto», poi i posti', () => {
    const list = people(40)
    const health = accessHealth(
      list,
      seen({ shown: list.slice(0, 39), aligned: list.slice(0, 39), alignedOn: '2026-12-01' }),
      TODAY,
    )
    expect(health.note).toBe(
      'Da fare in Cloudflare Access: aggiungi p39@example.org. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 40 persone su 50 (80%). ' +
        'Restano 10 posti gratuiti di Access: finiti quelli, chi è nuovo non entra.',
    )
  })

  it('con più di 50 persone lo dice, e resta da guardare', () => {
    const list = people(51)
    const health = accessHealth(
      list,
      seen({ shown: list.slice(0, 50), aligned: list.slice(0, 50), alignedOn: '2026-12-01' }),
      TODAY,
    )
    expect(health.status).toBe('da guardare')
    expect(health.note).toBe(
      'Da fare in Cloudflare Access: aggiungi p50@example.org. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 51 persone su 50 (102%). Sono più ' +
        'di 50: Access gratis ne tiene 50.',
    )
  })

  it('oltre 50 persone, anche allineata, niente «Niente da fare»', () => {
    const list = people(51)
    const health = accessHealth(list, seen({ shown: list, aligned: list, alignedOn: '2026-12-01' }), TODAY)
    expect(health.note).toBe(
      'Allineata il 01/12/2026. In tutto 51 persone su 50 (102%). Sono più di 50: Access gratis ne tiene 50.',
    )
  })

  it('la prima volta, con 40 persone: l’azione, i posti, e l’elenco in fondo', () => {
    const list = people(40)
    const note = accessHealth(list, seen(), TODAY).note
    expect(note).toBe(
      'Da copiare in Cloudflare Access, nella regola della Bussola: le 40 mail dell’elenco in fondo. Poi scrivi «fatto» al posto di tutto questo testo. In tutto ' +
        '40 persone su 50 (80%). Restano 10 posti gratuiti di Access: finiti quelli, chi è nuovo non entra. Elenco: ' +
        `${list.join(', ')}.`,
    )
  })

  it('la prima volta, con una persona sola', () => {
    expect(accessHealth(['a@example.org'], seen(), TODAY).note).toBe(
      'Da copiare in Cloudflare Access, nella regola della Bussola: la mail dell’elenco in fondo. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 1 ' +
        'persona su 50. Elenco: a@example.org.',
    )
  })

  it('una lista vuota dice che non c’è nessuno da copiare', () => {
    expect(accessHealth([], seen(), TODAY).note).toBe(
      'Da copiare in Cloudflare Access, nella regola della Bussola: nessuna mail, la lista è vuota. Poi scrivi «fatto» al posto di tutto questo testo. In tutto 0 ' +
        'persone su 50.',
    )
  })
})
