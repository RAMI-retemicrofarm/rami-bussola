import { describe, expect, it } from 'vitest'
import { CALLER_REFUSED, editorOnly, TRIGGER_RETRY_PAUSES_MS, triggerOrEditor, type Callers } from './callers.ts'

const BUSSOLA_ACCOUNT = 'amministratore.bussola@example.org'
/** L'errore del registro delle esecuzioni del 4/12/2026, quando Google non ha dato l'elenco dei trigger. */
const GOOGLE_ERROR = 'Impossibile discutere per attivare il servizio'

function callers(active: string, triggerIds: string[] = ['uid-1', 'uid-2']): Callers & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    activeEmail: () => (asked.push('active'), active),
    effectiveEmail: () => (asked.push('effective'), BUSSOLA_ACCOUNT),
    triggerIds: () => (asked.push('triggers'), triggerIds),
    pause: () => void asked.push('pause'),
    log: () => void asked.push('log'),
  }
}

/** Google non dà l'elenco dei trigger le prime `failures` volte, poi dà `ids`. Nessun account attivo, come un trigger. */
function failingTriggers(failures: number, ids: string[] = ['uid-1', 'uid-2']) {
  const seen = { requests: 0, pauses: [] as number[], lines: [] as string[] }
  const fake: Callers = {
    activeEmail: () => '',
    effectiveEmail: () => BUSSOLA_ACCOUNT,
    triggerIds: () => {
      seen.requests++
      if (seen.requests <= failures) throw new Error(GOOGLE_ERROR)
      return ids
    },
    pause: (ms) => void seen.pauses.push(ms),
    log: (line) => void seen.lines.push(line),
  }
  return { fake, seen }
}

describe('le funzioni dall’editor', () => {
  it('passano se chi le lancia è l’account effettivo, senza badare a maiuscole e spazi', () => {
    expect(() => editorOnly(callers(BUSSOLA_ACCOUNT))).not.toThrow()
    expect(() => editorOnly(callers('  Amministratore.Bussola@Example.org '))).not.toThrow()
  })

  it('si fermano con un altro account del dominio, anche quello della segreteria, e dicono con quale si lanciano', () => {
    expect(() => editorOnly(callers('socio@example.org'))).toThrow(CALLER_REFUSED)
    expect(() => editorOnly(callers('segreteria@example.org'))).toThrow(CALLER_REFUSED)
    expect(CALLER_REFUSED).toBe(
      'Questa funzione la lancia solo il motore, o chi cura la Bussola dall’editor, entrato con l’account della Bussola.',
    )
  })

  it('si fermano se Google non dice chi le lancia', () => {
    expect(() => editorOnly(callers(''))).toThrow(CALLER_REFUSED)
    expect(() => editorOnly(callers('   '))).toThrow(CALLER_REFUSED)
  })
})

describe('i gestori dei trigger', () => {
  it('passano con il triggerUid di un trigger del progetto, anche se l’account attivo è un altro', () => {
    expect(() => triggerOrEditor(callers('socio@example.org'), { triggerUid: 'uid-2' })).not.toThrow()
    expect(() => triggerOrEditor(callers(''), { triggerUid: 'uid-1' })).not.toThrow()
  })

  it('un triggerUid inventato non basta', () => {
    expect(() => triggerOrEditor(callers('socio@example.org'), { triggerUid: 'uid-3' })).toThrow(CALLER_REFUSED)
    expect(() => triggerOrEditor(callers('socio@example.org'), { triggerUid: '' })).toThrow(CALLER_REFUSED)
    expect(() => triggerOrEditor(callers('socio@example.org', []), { triggerUid: 'uid-1' })).toThrow(CALLER_REFUSED)
  })

  it('senza evento valgono le regole dell’editor, così si lanciano a mano', () => {
    expect(() => triggerOrEditor(callers(BUSSOLA_ACCOUNT), undefined)).not.toThrow()
    expect(() => triggerOrEditor(callers(BUSSOLA_ACCOUNT), 'qualcosa')).not.toThrow()
    expect(() => triggerOrEditor(callers('socio@example.org'), undefined)).toThrow(CALLER_REFUSED)
    expect(() => triggerOrEditor(callers('socio@example.org'), null)).toThrow(CALLER_REFUSED)
    expect(() => triggerOrEditor(callers('socio@example.org'), {})).toThrow(CALLER_REFUSED)
  })

  it('un triggerUid che non è una stringa non passa', () => {
    const ids = { toString: () => 'uid-1' }
    expect(() => triggerOrEditor(callers('socio@example.org'), { triggerUid: ids })).toThrow(CALLER_REFUSED)
  })

  it('non chiede i trigger al progetto se l’evento non ha un triggerUid', () => {
    const fake = callers(BUSSOLA_ACCOUNT)
    triggerOrEditor(fake, {})
    expect(fake.asked).not.toContain('triggers')
  })
})

// Il 4/12/2026 alle 01:46 Google non ha dato l'elenco dei trigger e la guardia ha fermato il lavoro di notte: con le
// pause richiede l'elenco, e senza l'elenco non passa mai niente (rammendo, docs/sviluppo.md).
describe('quando Google non dà l’elenco dei trigger', () => {
  it('le pause approvate dal titolare sono due: 10 secondi, poi 30', () => {
    expect(TRIGGER_RETRY_PAUSES_MS).toEqual([10_000, 30_000])
  })

  it('con le pause, se Google risponde al secondo tentativo il trigger passa, dopo 10 secondi e una riga nel registro', () => {
    const { fake, seen } = failingTriggers(1)
    expect(() => triggerOrEditor(fake, { triggerUid: 'uid-1' }, TRIGGER_RETRY_PAUSES_MS)).not.toThrow()
    expect(seen).toEqual({
      requests: 2,
      pauses: [10_000],
      lines: [`Google non dà l’elenco dei trigger (${GOOGLE_ERROR}): riprovo fra 10 secondi.`],
    })
  })

  it('con le pause, se Google risponde al terzo tentativo il trigger passa, dopo 10 e 30 secondi', () => {
    const { fake, seen } = failingTriggers(2)
    expect(() => triggerOrEditor(fake, { triggerUid: 'uid-2' }, TRIGGER_RETRY_PAUSES_MS)).not.toThrow()
    expect(seen.requests).toBe(3)
    expect(seen.pauses).toEqual([10_000, 30_000])
  })

  it('se Google non lo dà mai, dopo l’ultima pausa si ferma con l’errore di Google, come prima', () => {
    const { fake, seen } = failingTriggers(Infinity)
    expect(() => triggerOrEditor(fake, { triggerUid: 'uid-1' }, TRIGGER_RETRY_PAUSES_MS)).toThrow(GOOGLE_ERROR)
    expect(seen.requests).toBe(3)
    expect(seen.pauses).toEqual([10_000, 30_000])
  })

  it('una richiesta riuscita dopo la pausa non fa passare un triggerUid inventato', () => {
    const { fake, seen } = failingTriggers(1)
    expect(() => triggerOrEditor(fake, { triggerUid: 'uid-3' }, TRIGGER_RETRY_PAUSES_MS)).toThrow(CALLER_REFUSED)
    expect(seen.pauses).toEqual([10_000])
  })

  it('senza pause si ferma subito con l’errore di Google, come prima', () => {
    const { fake, seen } = failingTriggers(1)
    expect(() => triggerOrEditor(fake, { triggerUid: 'uid-1' })).toThrow(GOOGLE_ERROR)
    expect(seen).toEqual({ requests: 1, pauses: [], lines: [] })
  })

  it('senza triggerUid non chiede i trigger e non aspetta, anche con le pause', () => {
    const { fake, seen } = failingTriggers(Infinity)
    expect(() => triggerOrEditor(fake, {}, TRIGGER_RETRY_PAUSES_MS)).toThrow(CALLER_REFUSED)
    expect(seen).toEqual({ requests: 0, pauses: [], lines: [] })
  })
})
