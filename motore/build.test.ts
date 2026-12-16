import {
  ACTIONS_VECTOR,
  applyPayload,
  normalizeEmail,
  romeDate,
  romeDateTime,
  signedRequestBody,
  signingInput,
} from '@bussola/condiviso'
import { createHash, createHmac } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { bundle } from './build.ts'
import type { BounceReport } from './src/bounces.ts'
import { CALLER_REFUSED } from './src/callers.ts'
import { CLEANUP_STATE_KEY, monthsBefore } from './src/cleanup.ts'
import { SHEETS, type SheetSpec } from './src/content.ts'
import { BEAT_KEY, OPEN_PREFIX, UNFINISHED_KEY } from './src/cycle-trace.ts'
import { DEMO_CODES, DEMO_COMMITMENT_ANSWER, DEMO_EMAILS, demoSheets } from './src/demo.ts'
import { DEMO_OFFICE, DEMO_SHARED_ACCOUNT, DEMO_SOCI_NOW, demoSociSheets } from './src/demo-soci.ts'
import {
  BUSSOLA_URL,
  COMMITMENT_FORM,
  MEET_LINK_MESSAGE,
  MEET_LINK_PATTERN,
  MEETING_FORM,
  NO_COMMITMENT_ROW,
  UPDATE_FORM,
} from './src/form.ts'
import { MANUAL_LIMITS } from './src/limits.ts'
import { MEASURES } from './src/measures.ts'
import { ANSWER_BUTTONS, CHANNELS_START, OFFICE_SETTINGS, SOCI_SHEETS } from './src/members.ts'
import { OFFICE_CALLS, type PaymentInput } from './src/office-api.ts'
import { officePageHtml } from './src/office-page.ts'
import { NOTICE_DAY_KEY } from './src/notice.ts'
import { SITE_STATE_KEY } from './src/site-check.ts'

describe('il file unito per Apps Script', () => {
  it('dichiara in cima ciò che il runtime chiama da fuori', async () => {
    const { code, globals } = await bundle('motore')
    expect([...globals].sort()).toEqual([
      'checkBounces',
      'checkOfficeSharing',
      'checkSharing',
      'closeUsage',
      'doGet',
      'everyTenMinutes',
      'migrateMemberRegister',
      'officeAssignMember',
      'officeCancelPayment',
      'officeCashReceived',
      'officeChangeYear',
      'officeConfirmPayment',
      'officeDeadlineDone',
      'officeIgnoreBankLine',
      'officeImportBank',
      'officeOpen',
      'officePreview',
      'officeRecordPayment',
      'officeRetireLinks',
      'officeSaveRegister',
      'officeSendLink',
      'officeWhatsAppLink',
      'officeWriteMarked',
      'officeWritePreview',
      'officeWriteSend',
      'officeWriteStop',
      'officeWriteWhatsApp',
      'onAccessEdit',
      'onCommitmentFormSubmit',
      'onContentEdit',
      'onMeetingFormSubmit',
      'onUpdateFormSubmit',
      'previewMemberRegister',
      'publishHello',
      'publishReferents',
      'setupBussola',
      'setupSoci',
    ])
    for (const name of globals) expect(code).toMatch(new RegExp(`^function ${name}\\(`, 'm'))
    // Le chiamate della pagina della segreteria sono tutte funzioni globali.
    for (const call of OFFICE_CALLS) expect(globals).toContain(call)
  })

  it('la porta dichiara doPost e setupPorta', async () => {
    const { code, globals } = await bundle('porta')
    expect([...globals].sort()).toEqual(['doPost', 'setupPorta'])
    for (const name of globals) expect(code).toMatch(new RegExp(`^function ${name}\\(`, 'm'))
    // Lo script che crea il segreto gira solo in Node, sul Mac del titolare: nella porta non entra.
    expect(code).not.toContain('node:crypto')
    expect(code).not.toContain('Segreto nuovo copiato')
    expect(code).not.toContain('pbcopy')
    // Da T11a il motore legge Gmail: nella porta non entra, o Google le chiederebbe il permesso di leggere la posta.
    expect(code).not.toContain('GmailApp')
  })

  /** I servizi della porta finti: il Foglio soci, se qualcuno lo apre, lancia. */
  const doorGlobals = (properties: Record<string, string>, log: string[]) => ({
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({ setMimeType: (mime: string) => ({ text, mime }) }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name: string) => properties[name] ?? null }) },
    SpreadsheetApp: {
      openById: () => {
        throw new Error('la porta ha aperto il Foglio')
      },
    },
    console: { log: (line: string) => void log.push(line) },
  })

  it('la porta rifiuta una POST qualsiasi senza aprire il Foglio, girando come in Apps Script', async () => {
    const { code } = await bundle('porta')
    for (const call of ['doPost({ postData: { contents: \'{"ciao":1}\' } })', 'doPost({})', 'doPost()']) {
      const log: string[] = []
      // Con tutti e due i Fogli configurati: né il Foglio soci né quello contenuti si aprono (T10).
      const globals = doorGlobals(
        { PORTA_SECRET: 'segreto-inventato-lungo-almeno-32-caratteri', SOCI_SHEET_ID: 'id', CONTENT_SHEET_ID: 'id2' }, // gitleaks:allow
        log,
      )
      const output = runInNewContext(`${code}\n${call}`, globals) as { text: string; mime: string }
      expect(output.mime).toBe('application/json')
      expect(JSON.parse(output.text)).toEqual({ ok: false })
      // Qui non c'è la cache: il conto non si fa, e la porta risponde lo stesso.
      expect(log).toEqual([
        'porta: il rifiuto non si è contato: la cache non risponde',
        'porta: richiesta rifiutata (forma)',
      ])
    }
  })

  it('la porta conta il rifiuto nella cache e apre il Foglio solo per il conto, una volta al minuto (T9c)', async () => {
    const { code } = await bundle('porta')
    const at = Date.parse('2026-11-22T13:00:00Z')
    /** L'ora ferma, come la vede il file unito: le tre richieste cadono nello stesso minuto. */
    class Frozen extends Date {
      constructor(...args: unknown[]) {
        super(...((args.length ? args : [at]) as [number]))
      }
      static override now() {
        return at
      }
    }
    const cache = new Map<string, string>()
    const ttls = new Map<string, number>()
    const tries: number[] = []
    const events: string[] = []
    const opened: string[] = []
    const sheets: string[] = []
    const rows: unknown[][] = [[...SOCI_SHEETS.doorRefusals.columns]]
    const refusals = {
      getDataRange: () => ({ getValues: () => rows.map((row) => [...row]) }),
      appendRow: (values: unknown[]) => void rows.push([...values]),
      getRange: () => ({ setValue: () => undefined }),
    }
    for (const call of ['doPost({ postData: { contents: \'{"ciao":1}\' } })', 'doPost({})', 'doPost()']) {
      const log: string[] = []
      const globals = {
        ...doorGlobals({ PORTA_SECRET: 'segreto-inventato-lungo-almeno-32-caratteri', SOCI_SHEET_ID: 'id' }, log), // gitleaks:allow
        Date: Frozen,
        Utilities: { formatDate: (instant: Date) => romeDate(instant) },
        CacheService: {
          getScriptCache: () => ({
            get: (key: string) => cache.get(key) ?? null,
            put: (key: string, value: string, seconds: number) => void (cache.set(key, value), ttls.set(key, seconds)),
          }),
        },
        LockService: {
          getScriptLock: () => ({
            tryLock: (ms: number) => (tries.push(ms), events.push('preso'), true),
            releaseLock: () => void events.push('lasciato'),
          }),
        },
        SpreadsheetApp: {
          openById: (id: string) => {
            opened.push(id)
            return {
              getSheetByName: (name: string) => (sheets.push(name), name === 'Rifiuti della porta' ? refusals : null),
            }
          },
          flush: () => void events.push('salvato'),
        },
      }
      const output = runInNewContext(`${code}\n${call}`, globals) as { text: string; mime: string }
      expect(JSON.parse(output.text)).toEqual({ ok: false })
      expect(log).toEqual(['porta: richiesta rifiutata (forma)'])
    }
    expect(opened).toEqual(['id'])
    expect(new Set(sheets)).toEqual(new Set(['Rifiuti della porta']))
    expect(tries).toEqual([0])
    // Il conto si salva dentro il lucchetto, prima di lasciarlo.
    expect(events).toEqual(['preso', 'salvato', 'lasciato'])
    expect(rows).toHaveLength(2)
    expect(rows[1]?.slice(0, 4)).toEqual(['2026-11-22', 0, 0, 1])
    // Gli altri due rifiuti restano nella cache, per il minuto dopo: il giorno, il motivo, il numero, 6 ore.
    expect(cache.get('porta:conto:rifiuti:2026-11-22:shape')).toBe('2')
    expect(ttls.get('porta:conto:rifiuti:2026-11-22:shape')).toBe(21_600)
  })

  it('«Mi candido» nel file unito: i due Fogli, la riga, poi la mail con la segreteria in copia (T10)', async () => {
    const { code } = await bundle('porta')
    const secret = 'segreto-inventato-lungo-almeno-32-caratteri' // gitleaks:allow
    const at = Date.parse('2026-11-05T10:00:00Z')
    class Frozen extends Date {
      constructor(...args: unknown[]) {
        super(...((args.length ? args : [at]) as [number]))
      }
      static override now() {
        return at
      }
    }
    const row = (columns: readonly string[], values: Record<string, unknown>) =>
      columns.map((name) => values[name] ?? '')
    const { people, commitments, applications } = SHEETS
    const content: Sheets = {
      [people.name]: [[...people.columns], row(people.columns, { mail: 'ugo@example.org', 'numero socio': 3 })],
      [commitments.name]: [
        [...commitments.columns],
        row(commitments.columns, {
          id: 'IMP-0001',
          anno: 2026,
          titolo: 'Curare la newsletter',
          stato: 'aperto',
          'ratifica del Direttivo il': '2026-10-01',
          'proposto da (numero socio)': 3,
        }),
      ],
      [applications.name]: [[...applications.columns]],
    }
    const request = {
      action: 'apply' as const,
      at,
      nonce: 'c'.repeat(32),
      payload: applyPayload({ memberNumber: '1', commitmentId: 'IMP-0001' }),
    }
    const signature = createHmac('sha256', secret).update(signingInput(request), 'utf8').digest('hex')
    const body = signedRequestBody({ ...request, signature })
    const cache = new Map<string, string>()
    const opened: string[] = []
    const events: string[] = []
    const mails: Record<string, unknown>[] = []
    const log: string[] = []
    const globals = {
      ...doorGlobals({ PORTA_SECRET: secret, SOCI_SHEET_ID: 'soci', CONTENT_SHEET_ID: 'contenuti' }, log),
      Date: Frozen,
      Utilities: {
        ...Utilities,
        computeHmacSha256Signature: (value: string, key: string) => [
          ...new Int8Array(createHmac('sha256', key).update(value, 'utf8').digest()),
        ],
      },
      CacheService: {
        getScriptCache: () => ({
          get: (key: string) => cache.get(key) ?? null,
          put: (key: string, value: string) => void cache.set(key, value),
        }),
      },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      SpreadsheetApp: {
        openById: (id: string) => (opened.push(id), fakeSpreadsheet(id === 'soci' ? demoSociSheets() : content)),
        flush: () => void events.push('salvato'),
      },
      MailApp: {
        sendEmail: (mail: Record<string, unknown>) => void (mails.push(mail), events.push('mail')),
        getRemainingDailyQuota: () => 1500,
      },
    }
    const output = runInNewContext(`${code}\ndoPost({ postData: { contents: ${JSON.stringify(body)} } })`, globals) as {
      text: string
    }
    expect(output.text).toBe('{"ok":true,"outcome":"done"}')
    expect(opened).toEqual(['soci', 'contenuti'])
    const written = content[applications.name]?.[1] ?? []
    expect(written.slice(0, 2)).toEqual(['IMP-0001', 1])
    expect((written[2] as Date).getTime()).toBe(at)
    // La riga si salva prima della mail.
    expect(events.slice(0, 2)).toEqual(['salvato', 'mail'])
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({
      to: 'ugo@example.org',
      cc: 'segreteria@retemicrofarm.it',
      replyTo: 'segreteria@retemicrofarm.it',
      name: 'Segreteria RAMI',
      subject: 'Candidatura per l’impegno «Curare la newsletter» (IMP-0001)',
    })
    expect(log.join('\n')).not.toContain('@')
  })

  it('setupPorta rifà la firma del vettore con Utilities, in UTF-8, e non mostra nessun valore', async () => {
    const { code } = await bundle('porta')
    const log: string[] = []
    const calls: unknown[][] = []
    const cache = new Map<string, string>()
    const globals = {
      ...doorGlobals({ PORTA_SECRET: 'valore-da-non-mostrare' }, log),
      Utilities: {
        Charset: { UTF_8: 'UTF-8' },
        // Come in Apps Script: byte col segno, e il valore prima della chiave.
        computeHmacSha256Signature(value: string, key: string, charset: unknown) {
          calls.push([value, key, charset])
          return [...new Int8Array(createHmac('sha256', key).update(value, 'utf8').digest())]
        },
        getUuid: () => '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
      },
      MailApp: { getRemainingDailyQuota: () => 99 },
      // La cache dello script, che ricorda: la memoria delle richieste la prova con lo stesso nonce due volte.
      CacheService: {
        getScriptCache: () => ({
          get: (key: string) => cache.get(key) ?? null,
          put: (key: string, value: string) => void cache.set(key, value),
        }),
      },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    }
    const text = runInNewContext(`${code}\nsetupPorta()`, globals) as string
    expect(text).toContain(
      'proprietà che mancano: SOCI_SHEET_ID, CONTENT_SHEET_ID, CF_ACCOUNT_ID, CF_KV_NAMESPACE_ID, CF_API_TOKEN.',
    )
    expect(text).toContain('mail: oggi Google ne lascia mandare ancora 99.')
    expect(text).toContain(
      'PORTA_SECRET: troppo corto, la porta rifiuta tutto: servono almeno 32 caratteri. Uno nuovo lo crea `npm run segreto -w motore`.',
    )
    expect(text).toContain('memoria delle richieste: a posto.')
    expect(text).toContain('lucchetto: a posto.')
    expect(text).toContain('firma: a posto.')
    expect([...cache.keys()]).toEqual(['porta:nonce:0f1e2d3c4b5a69788796a5b4c3d2e1f0'])
    expect(calls).toEqual([[ACTIONS_VECTOR.input, ACTIONS_VECTOR.secret, 'UTF-8']])
    expect(log.join('\n')).toBe(text)
    expect(text).not.toContain('valore-da-non-mostrare')
  })
})

/** Dove il sito rimanda chi non è entrato: la pagina di Access, con un nome di squadra inventato. */
const ACCESS_LOGIN = 'https://esempio.cloudflareaccess.com/cdn-cgi/access/login/anteprima.rami-bussola.pages.dev'

// I servizi di Google finti, con le firme che usa il motore. Le date si passano alla vm col `Date` di Node, perché
// in Apps Script le date del Foglio e quelle del codice sono dello stesso mondo.
type Sheets = Record<string, unknown[][]>

/**
 * Ciò che la preparazione scrive oltre ai valori: le convalide per scheda e colonna, i formati per cella; le schede
 * protette e il registro delle chiamate alla protezione.
 */
type Extras = {
  validations: Record<string, unknown>
  formats: Record<string, string>
  protected?: string[]
  log?: string[]
  maxRows?: (name: string) => number
}

function fakeSpreadsheet(sheets: Sheets, extras: Extras = { validations: {}, formats: {} }) {
  const sheet = (name: string) => ({
    getName: () => name,
    // Come in Google, l'apostrofo davanti dice al Foglio «è testo» (cellValue) e non torna nel valore che si rilegge:
    // «'2026-12-13 18:00» si rilegge «2026-12-13 18:00» (rammendo del 6/12/2026). In `sheets` resta, com'è scritto.
    getDataRange: () => ({
      getValues: () =>
        (sheets[name] ?? []).map((row) =>
          row.map((value) => (typeof value === 'string' && value.startsWith("'") ? value.slice(1) : value)),
        ),
    }),
    // Come in Apps Script, i metodi di una cella che la cambiano restituiscono la cella.
    getRange(row: number, column: number) {
      const cells = () => {
        const rows = sheets[name] ?? []
        return rows[row - 1] ?? (rows[row - 1] = [])
      }
      const range = {
        setValue(value: unknown) {
          cells()[column - 1] = value
          return range
        },
        // La formula si scrive nella cella, come la mostrerebbe la barra delle formule.
        setFormulaR1C1(formula: string) {
          cells()[column - 1] = formula
          return range
        },
        setNumberFormat(format: string) {
          extras.formats[`${name}!R${row}C${column}`] = format
          return range
        },
        setDataValidation(rule: unknown) {
          extras.validations[`${name}!C${column}`] = rule
          return range
        },
      }
      return range
    },
    appendRow: (values: unknown[]) => void (sheets[name] ?? []).push(values),
    clear: () => void (sheets[name] = []),
    setFrozenRows: () => undefined,
    getFrozenRows: () => 1,
    getMaxRows: () => extras.maxRows?.(name) ?? 1000,
    getMaxColumns: () => 26,
    insertRowAfter: (row: number) => void extras.log?.push(`${name}: riga nuova dopo la ${row}`),
    deleteRows(row: number, count: number) {
      extras.log?.push(`${name}: via ${count} dalla ${row}`)
      sheets[name]?.splice(row - 1, count)
    },
    getProtections: () => (extras.protected?.includes(name) ? ['protezione'] : []),
    protect() {
      extras.protected?.push(name)
      return recorder(extras.log ?? [], `protezione ${name}`, {
        getEditors: ['editore@example.org'],
        canDomainEdit: true,
      })
    },
  })
  return {
    getId: () => 'foglio',
    getSheetByName: (name: string) => (sheets[name] ? sheet(name) : null),
    insertSheet: (name: string) => {
      sheets[name] = []
      return sheet(name)
    },
  }
}

function fakeProperties(values: Record<string, string>) {
  return {
    getScriptProperties: () => ({
      getProperty: (name: string) => values[name] ?? null,
      setProperty: (name: string, value: string) => void (values[name] = value),
      deleteProperty: (name: string) => void delete values[name],
      getKeys: () => Object.keys(values),
    }),
  }
}

const Utilities = {
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  Charset: { UTF_8: 'UTF_8' },
  // Apps Script dà i byte con il segno.
  computeDigest: (_: string, text: string) =>
    [...createHash('sha256').update(text, 'utf8').digest()].map((byte) => (byte > 127 ? byte - 256 : byte)),
  formatDate: (date: Date, _: string, format: string) => (format.includes('HH') ? romeDateTime(date) : romeDate(date)),
  getUuid: () => '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
}

/** Un oggetto che accetta ogni chiamata, la scrive nel registro e restituisce sé stesso, salvo le risposte date. */
function recorder(log: string[], name: string, answers: Record<string, unknown> = {}): unknown {
  const self: unknown = new Proxy(
    {},
    {
      get: (_, method) => {
        if (method === 'then') return undefined
        return (...args: unknown[]) => {
          log.push(`${name}.${String(method)}(${args.map((arg) => JSON.stringify(arg)).join(', ')})`)
          const answer = answers[String(method)]
          return answer === undefined ? self : typeof answer === 'function' ? answer(...args) : answer
        }
      },
    },
  )
  return self
}

/** L'account che fa girare lo script (ADR 0004): web app e trigger sono «Esegui come: io» dell'account della Bussola. */
const BUSSOLA_ACCOUNT = 'amministratore.bussola@example.org'

/** Session: dall'editor l'account attivo è quello della Bussola; da `google.script.run` o da un trigger un altro. */
function fakeSession(active: string = BUSSOLA_ACCOUNT) {
  return {
    getActiveUser: () => ({ getEmail: () => active }),
    getEffectiveUser: () => ({ getEmail: () => BUSSOLA_ACCOUNT }),
  }
}

/** I trigger del progetto, coi loro id; un evento vero porta l'id del suo trigger in `triggerUid`. */
function fakeTriggers(handlers: string[]) {
  return handlers.map((name) => ({ getHandlerFunction: () => name, getUniqueId: () => `uid-${name}` }))
}

/**
 * `work` con l'orologio fermo a `instant`: lo leggono la prova e il file unito, che riceve `Date` dal contesto. Per le
 * prove coi soci di esempio, fermi al 2026: lo stato di un socio dipende dall'anno di oggi (`memberStatus`), e col
 * giorno vero dal 1/1/2027 andavano in rosso da sé (trovato il 10/12/2026).
 */
async function frozenAt<T>(instant: Date, work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(instant)
  try {
    return await work()
  } finally {
    vi.useRealTimers()
  }
}

describe('chi può lanciare le funzioni globali', () => {
  // La pagina della segreteria e le sue chiamate rifanno il controllo di «Accessi»: le apre chiunque nel dominio.
  const OPEN = ['doGet', ...OFFICE_CALLS]
  // I gestori dei trigger creati da setupBussola e setupSoci: passano col `triggerUid` giusto, o dall'editor.
  const TRIGGERS = [
    'checkOfficeSharing',
    'closeUsage',
    'everyTenMinutes',
    'onAccessEdit',
    'onCommitmentFormSubmit',
    'onContentEdit',
    'onMeetingFormSubmit',
    'onUpdateFormSubmit',
    'publishReferents',
  ]
  // Le funzioni che si lanciano solo dall'editor, con l'account della Bussola.
  const EDITOR = [
    'checkBounces',
    'checkSharing',
    'migrateMemberRegister',
    'previewMemberRegister',
    'publishHello',
    'setupBussola',
    'setupSoci',
  ]
  const PASSED = 'oltre la guardia'

  /** Ogni servizio di Google fuori da Session e dai trigger cade con PASSED: la guardia o ferma prima, o è passata. */
  const beyond = new Proxy(
    {},
    {
      get: () => {
        throw new Error(PASSED)
      },
    },
  )
  const SERVICES = ['SpreadsheetApp', 'PropertiesService', 'DriveApp', 'GmailApp', 'FormApp', 'UrlFetchApp']

  // Il motore unito si fa una volta per tutto il gruppo: rifatto a ogni chiamata, sulla macchina della CI di GitHub
  // la prova delle globali passava i 5 secondi (l'11/12/2026).
  let joined: ReturnType<typeof bundle> | undefined
  const joinedEngine = () => (joined ??= bundle('motore'))

  /** `fields` diventa l'evento, con la cella e il Foglio di onEdit che cadono oltre la guardia; senza, nessun evento. */
  async function call(name: string, active: string, fields?: Record<string, unknown>) {
    const { code } = await joinedEngine()
    const context: Record<string, unknown> = {
      event: fields && { ...fields, range: beyond, source: beyond },
      Session: fakeSession(active),
      ScriptApp: {
        getProjectTriggers: () => fakeTriggers(TRIGGERS),
        newTrigger: () => beyond,
        deleteTrigger: () => {
          throw new Error(PASSED)
        },
      },
      ...Object.fromEntries(
        [...SERVICES, 'LockService', 'HtmlService', 'MailApp', 'Utilities', 'console'].map((name) => [name, beyond]),
      ),
    }
    try {
      runInNewContext(`${code}\n${name}(event)`, context)
      return 'nessun errore'
    } catch (error) {
      return (error as Error).message
    }
  }

  it('ogni globale è classificata: aperta, gestore di un trigger o solo dall’editor', async () => {
    const { globals } = await bundle('motore')
    expect([...globals].sort()).toEqual([...OPEN, ...TRIGGERS, ...EDITOR].sort())
  })

  it('da `google.script.run`, con un altro account del dominio, si fermano tutte tranne la pagina', async () => {
    const { globals } = await joinedEngine()
    for (const name of globals) {
      if (OPEN.includes(name)) continue
      expect([name, await call(name, 'socio@example.org')]).toEqual([name, CALLER_REFUSED])
      expect([name, await call(name, 'socio@example.org', { triggerUid: 'uid-inventato' })]).toEqual([
        name,
        CALLER_REFUSED,
      ])
      expect([name, await call(name, '')]).toEqual([name, CALLER_REFUSED])
    }
  })

  it('i gestori dei trigger passano col `triggerUid` del loro trigger, anche con un altro account attivo', async () => {
    for (const name of TRIGGERS)
      expect([name, await call(name, 'socio@example.org', { triggerUid: `uid-${name}` })]).toEqual([name, PASSED])
    // Le funzioni dell'editor non guardano il triggerUid.
    for (const name of EDITOR)
      expect([name, await call(name, 'socio@example.org', { triggerUid: 'uid-everyTenMinutes' })]).toEqual([
        name,
        CALLER_REFUSED,
      ])
  })

  it('dall’editor, con l’account della Bussola, passano tutte', async () => {
    for (const name of [...TRIGGERS, ...EDITOR])
      expect([name, await call(name, ' Amministratore.Bussola@Example.org', {})]).toEqual([name, PASSED])
  })

  // Rammendo del 4/12/2026: Google non ha dato l'elenco dei trigger e il lavoro di notte si è fermato. Lo richiedono
  // solo i trigger di una volta al giorno e il registro di «Accessi»; gli altri si fermano subito, come prima.
  const PATIENT = ['checkOfficeSharing', 'closeUsage', 'onAccessEdit']
  const GOOGLE_ERROR = 'Impossibile discutere per attivare il servizio'

  /**
   * Come `call`, col `triggerUid` giusto e un altro account attivo; Google non dà i trigger le prime `failures` volte.
   * Si guarda se la chiamata ha toccato un servizio oltre la guardia, non il messaggio con cui finisce: il lavoro di
   * notte va avanti dopo un lavoro caduto, e il suo errore finale ha un'altra forma.
   */
  async function callWhenTriggersFail(name: string, failures: number) {
    const { code } = await bundle('motore')
    let requests = 0
    let crossed = false
    const pauses: number[] = []
    const past = new Proxy(
      {},
      {
        get: () => {
          crossed = true
          throw new Error(PASSED)
        },
      },
    )
    const context: Record<string, unknown> = {
      event: { triggerUid: `uid-${name}`, range: past, source: past },
      Session: fakeSession('socio@example.org'),
      ScriptApp: {
        getProjectTriggers: () => {
          requests++
          if (requests <= failures) throw new Error(GOOGLE_ERROR)
          return fakeTriggers(TRIGGERS)
        },
        newTrigger: () => past,
        deleteTrigger: () => {
          crossed = true
          throw new Error(PASSED)
        },
      },
      // La pausa si conta e basta; ogni altro servizio di Utilities è oltre la guardia.
      Utilities: new Proxy(
        {},
        {
          get: (_, method) => {
            if (method === 'sleep') return (ms: number) => void pauses.push(ms)
            crossed = true
            throw new Error(PASSED)
          },
        },
      ),
      console: { log: () => undefined },
      ...Object.fromEntries([...SERVICES, 'LockService', 'HtmlService', 'MailApp'].map((name) => [name, past])),
    }
    let outcome = 'nessun errore'
    try {
      runInNewContext(`${code}\n${name}(event)`, context)
    } catch (error) {
      outcome = (error as Error).message
    }
    return { outcome: crossed ? PASSED : outcome, pauses }
  }

  it('se Google non dà i trigger una volta, li richiedono dopo 10 secondi solo il lavoro di notte, il controllo del mattino e il registro di «Accessi»', async () => {
    for (const name of TRIGGERS)
      expect([name, ...Object.values(await callWhenTriggersFail(name, 1))]).toEqual(
        PATIENT.includes(name) ? [name, PASSED, [10_000]] : [name, GOOGLE_ERROR, []],
      )
  })

  it('se Google non dà mai i trigger, nessun gestore passa la guardia: resta l’errore di Google', async () => {
    for (const name of TRIGGERS)
      expect([name, ...Object.values(await callWhenTriggersFail(name, Infinity))]).toEqual([
        name,
        GOOGLE_ERROR,
        PATIENT.includes(name) ? [10_000, 30_000] : [],
      ])
  })
})

describe('un giro del motore nel file unito', () => {
  const now = new Date('2026-10-31T17:50:00Z')
  const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

  /** `call`: la globale da lanciare, coi trigger del progetto che la fanno passare. */
  async function run(
    call = "everyTenMinutes({ triggerUid: 'uid-everyTenMinutes' })",
    triggers = ['everyTenMinutes'],
    withCommitmentForm = false,
    moreProperties: Record<string, string> = {},
    /** Il Foglio soci, nello stesso Foglio finto: i nomi delle schede non si toccano. */
    sociSheets: Sheets = {},
    /** I servizi che la prova vuole diversi, o in più; una funzione, se devono guardare le proprietà del giro. */
    services: Record<string, unknown> | ((properties: Record<string, string>) => Record<string, unknown>) = {},
    /** Rammendo del 6/12/2026: una risposta del Modulo «Prossimo incontro», che allora è collegato. */
    meetingAnswers: [string, string][] | null = null,
  ) {
    const { code } = await bundle('motore')
    /** I trigger creati e cancellati dal giro. */
    const log: string[] = []
    const sheets = { ...demoSheets(now), ...sociSheets }
    const properties: Record<string, string> = {
      ...(meetingAnswers ? { MEETING_FORM_ID: 'modulo-incontri' } : {}),
      CONTENT_SHEET_ID: 'foglio',
      UPDATE_FORM_ID: 'modulo',
      CF_ACCOUNT_ID: 'acc123',
      CF_KV_NAMESPACE_ID: 'ns456',
      CF_API_TOKEN: 'token-segreto',
      // Il sito si è appena controllato, e l'avviso ai referenti è già partito oggi: le prove che li vogliono tolgono
      // l'ora e il giorno (T11b).
      [SITE_STATE_KEY]: new Date().toISOString(),
      [NOTICE_DAY_KEY]: romeDate(new Date()),
      ...moreProperties,
    }
    const answers: [string, string][] = [
      ['Gruppo', 'Orti e Suoli'],
      ['Cantiere', 'Rete dei mercati contadini (CAN-0001)'],
      ['Codice del gruppo: non cambiarlo', DEMO_CODES['GDL-orti']],
      ['Chi sei?', 'Giulia Verdi'],
      ['A che punto è?', 'In chiusura'],
      ["Cosa è successo dall'ultima volta?", '=IMPORTXML("https://example.org")'],
      ['Qual è il prossimo passo?', 'la festa'],
      ['Per quando?', '2026-11-20'],
    ]
    const formResponse = {
      getId: () => 'risposta-1',
      getTimestamp: () => new Date('2026-10-31T17:42:00Z'),
      getItemResponses: () =>
        answers.map(([title, response]) => ({
          getItem: () => ({ getTitle: () => title }),
          getResponse: () => response,
        })),
    }
    const prefilled: string[] = []
    const form = {
      getResponses: () => [formResponse],
      getItems: () =>
        UPDATE_FORM.questions.map((question) => ({
          getTitle: () => question.title,
          asTextItem: () => ({ createResponse: (value: string) => value }),
        })),
      createResponse() {
        const builder = {
          withItemResponse: (value: string) => (prefilled.push(value), builder),
          toPrefilledUrl: () =>
            'https://docs.google.com/forms/d/e/abc/viewform?usp=pp_url&' +
            prefilled.map((value, i) => `entry.${1001 + i}=${value}`).join('&'),
        }
        return builder
      },
    }
    // Il Modulo «Proponi un impegno», con la stesura di prova della scheda e l'elenco delle righe che si riscrive.
    let rowChoices = [NO_COMMITMENT_ROW]
    const choiceWrites: string[][] = []
    const commitmentForm = {
      getResponses: () => [
        {
          getId: () => 'proposta-1',
          getTimestamp: () => new Date('2026-10-31T17:45:00Z'),
          getItemResponses: () =>
            COMMITMENT_FORM.questions
              .filter((question) => DEMO_COMMITMENT_ANSWER[question.field])
              .map((question) => ({
                getItem: () => ({ getTitle: () => question.title }),
                getResponse: () => DEMO_COMMITMENT_ANSWER[question.field],
              })),
        },
      ],
      getItems: () =>
        COMMITMENT_FORM.questions.map((question) => ({
          getTitle: () => question.title,
          asListItem: () => ({
            getChoices: () => rowChoices.map((value) => ({ getValue: () => value })),
            setChoiceValues: (values: string[]) => void choiceWrites.push((rowChoices = values)),
          }),
        })),
      getPublishedUrl: () => 'https://docs.google.com/forms/d/e/impegni/viewform',
    }
    if (withCommitmentForm) properties.COMMITMENT_FORM_ID = 'modulo-impegni'
    // Il Modulo «Prossimo incontro», come quello del cantiere: la risposta della prova e il link precompilato.
    const meetingPrefilled: string[] = []
    const meetingForm = {
      getResponses: () =>
        (meetingAnswers ? [meetingAnswers] : []).map((items) => ({
          getId: () => 'incontro-1',
          getTimestamp: () => new Date('2026-10-31T17:44:00Z'),
          getItemResponses: () =>
            items.map(([title, response]) => ({
              getItem: () => ({ getTitle: () => title }),
              getResponse: () => response,
            })),
        })),
      getItems: () =>
        MEETING_FORM.questions.map((question) => ({
          getTitle: () => question.title,
          asTextItem: () => ({ createResponse: (value: string) => value }),
        })),
      createResponse() {
        const builder = {
          withItemResponse: (value: string) => (meetingPrefilled.push(value), builder),
          toPrefilledUrl: () =>
            'https://docs.google.com/forms/d/e/incontri/viewform?usp=pp_url&' +
            meetingPrefilled.map((value, i) => `entry.${2001 + i}=${value}`).join('&'),
        }
        return builder
      },
    }
    const puts: { url: string; payload: string }[] = []
    const sites: string[] = []
    const context = {
      Date,
      console: { log: () => undefined },
      SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets) },
      FormApp: {
        openById: (id: string) =>
          id === 'modulo-impegni' ? commitmentForm : id === 'modulo-incontri' ? meetingForm : form,
      },
      PropertiesService: fakeProperties(properties),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      // Il trigger dei 10 minuti: nessun account attivo, il suo triggerUid.
      Session: fakeSession(''),
      ScriptApp: {
        getProjectTriggers: () => fakeTriggers(triggers),
        newTrigger: (name: string) => recorder(log, `trigger ${name}`),
        deleteTrigger: (trigger: { getHandlerFunction(): string }) =>
          void log.push(`cancellato ${trigger.getHandlerFunction()}`),
      },
      UrlFetchApp: {
        fetch: (url: string, params: { payload: string }) => {
          // Il sito (T11b) risponde come Access a chi non è entrato; il resto è l'API di Cloudflare.
          if (url.startsWith(BUSSOLA_URL)) {
            sites.push(url)
            return { getResponseCode: () => 302, getHeaders: () => ({ Location: ACCESS_LOGIN }) }
          }
          puts.push({ url, payload: params.payload })
          return { getResponseCode: () => 200, getContentText: () => '{}' }
        },
      },
      Utilities,
      ...(typeof services === 'function' ? services(properties) : services),
    }
    runInNewContext(`${code}\n${call}`, context)
    return { sheets, puts, properties, log, choiceWrites, sites }
  }

  /**
   * Un sollecito in corso nelle proprietà dello script, a 2 Bellini: lo riprende il giro (T5). Bellini è da rinnovare
   * solo nel 2026 (l'ultima quota è del 2025): le prove che aspettano la sua mail fermano l'orologio a `now`.
   */
  const sending = {
    SOCI_SHEET_ID: 'foglio-soci',
    'segreteria:invio': '1',
    'segreteria:invio:0': JSON.stringify({
      key: 'anteprima-1',
      sendKind: 'reminder',
      ref: '2026',
      subject: 'La quota',
      body: 'ti ricordiamo la quota.',
      startedAt: '2026-10-31T17:00:00.000Z',
      sender: DEMO_OFFICE.secretary,
      recipients: ['2'],
      failed: [],
      whatsApp: [],
      stopped: false,
      done: false,
      pausedBecause: '',
      deadlineId: '',
      deadlineDone: false,
    }),
  }

  it('dopo il giro, nello stesso lucchetto, riprende l’invio ai soci in corso', async () => {
    const mails: { to: string }[] = []
    let locks = 0
    const { sheets, properties } = await frozenAt(now, () =>
      run(undefined, undefined, false, { ...sending }, demoSociSheets(), {
        MailApp: { sendEmail: (mail: { to: string }) => void mails.push(mail), getRemainingDailyQuota: () => 1500 },
        LockService: { getScriptLock: () => ({ tryLock: () => (locks++, true), releaseLock: () => undefined }) },
      }),
    )
    expect(mails.map((mail) => mail.to)).toEqual(['marco.bellini@example.org'])
    // «2026» va nel Foglio come testo, con l'apostrofo di `cellValue` che Google non mostra.
    expect(sheets[SOCI_SHEETS.dispatch.name]?.slice(1).map((row) => row.slice(0, 4))).toEqual([
      [2, 'sollecito', "'2026", 'mail'],
    ])
    expect(locks).toBe(1)
    expect(JSON.parse(properties['segreteria:invio:0'] ?? '{}').done).toBe(true)
  })

  it('se il giro va in errore, l’invio ai soci riprende lo stesso, prima di lasciare il lucchetto', async () => {
    const mails: { to: string }[] = []
    const events: string[] = []
    const services = {
      MailApp: {
        sendEmail: (mail: { to: string }) => void (mails.push(mail), events.push('mail')),
        getRemainingDailyQuota: () => 1500,
      },
      LockService: {
        getScriptLock: () => ({ tryLock: () => true, releaseLock: () => void events.push('rilasciato') }),
      },
    }
    // Senza il Foglio contenuti il giro si ferma con un errore.
    await expect(
      frozenAt(now, () =>
        run(undefined, undefined, false, { ...sending, CONTENT_SHEET_ID: '' }, demoSociSheets(), services),
      ),
    ).rejects.toThrow('CONTENT_SHEET_ID')
    expect(mails.map((mail) => mail.to)).toEqual(['marco.bellini@example.org'])
    expect(events).toEqual(['mail', 'rilasciato'])
  })

  it('un errore nella ripresa dell’invio non ferma il giro: pubblica, e lo scrive nel registro', async () => {
    const lines: string[] = []
    // Il Foglio soci senza «Soci»: il lotto si ferma con un errore.
    const { puts } = await run(
      undefined,
      undefined,
      false,
      { ...sending },
      {},
      {
        console: { log: (line: string) => void lines.push(line) },
      },
    )
    expect(puts.map((put) => decodeURIComponent(put.url.split('/values/')[1] ?? ''))).toContain('v1/sito.json')
    expect(lines.some((line) => line.startsWith('L’invio ai soci non è ripreso:'))).toBe(true)
  })

  /**
   * Da T11a: Gmail finto, coi soli metodi che leggono. Una conversazione con la mail della Bussola e il suo rimbalzo
   * per Marco Bellini, socio 2, di mezz'ora fa: il giro gira con l'ora vera.
   */
  function fakeGmail(searches: string[], fails = false) {
    const at = new Date(Date.now() - 30 * 60_000)
    const message = (id: string, from: string, header: string, text: string) => ({
      getId: () => id,
      getDate: () => at,
      getFrom: () => from,
      getHeader: (name: string) => (name === 'X-Failed-Recipients' ? header : ''),
      getPlainBody: () => text,
    })
    return {
      search: (query: string, start: number, max: number) => {
        searches.push(`${query} ${start} ${max}`)
        if (fails) throw new Error('Gmail non risponde')
        return ['conversazione-1']
      },
      getMessagesForThreads: (threads: string[]) =>
        threads.map(() => [
          message('18c2f3a4b5d6e7f8', 'Bussola <bussola@example.org>', '', 'La quota, marco.bellini@example.org'),
          message(
            '18c2f3a4b5d6e7f9',
            'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
            'marco.bellini@example.org',
            'Status: 5.1.1',
          ),
        ]),
    }
  }

  it('dopo il giro cerca in Gmail le mail tornate indietro e salva il riassunto, senza indirizzi e senza mandare mail', async () => {
    const searches: string[] = []
    const mails: unknown[] = []
    const { properties } = await run(undefined, undefined, false, { SOCI_SHEET_ID: 'foglio-soci' }, demoSociSheets(), {
      GmailApp: fakeGmail(searches),
      MailApp: { sendEmail: (mail: unknown) => void mails.push(mail), getRemainingDailyQuota: () => 1500 },
    })
    expect(searches).toEqual(['from:(mailer-daemon OR postmaster) newer_than:8d 0 100'])
    const saved = properties['segreteria:rimbalzi'] ?? ''
    expect((JSON.parse(saved) as BounceReport).bounces.map((b) => [b.status, b.members])).toEqual([['5.1.1', ['2']]])
    expect(saved).not.toContain('@')
    expect(mails).toEqual([])
  })

  it('entro l’ora dall’ultimo tentativo il giro non cerca di nuovo in Gmail', async () => {
    const searches: string[] = []
    const triedAt = new Date(Date.now() - 10 * 60_000).toISOString()
    const before = JSON.stringify({ checkedAt: triedAt, triedAt, failed: false, capped: false, bounces: [] })
    await run(
      undefined,
      undefined,
      false,
      { SOCI_SHEET_ID: 'foglio-soci', 'segreteria:rimbalzi': before },
      demoSociSheets(),
      { GmailApp: fakeGmail(searches) },
    )
    expect(searches).toEqual([])
  })

  it('se Gmail non risponde l’invio ai soci riprende lo stesso, e il riassunto segna il controllo non riuscito', async () => {
    const mails: { to: string }[] = []
    const lines: string[] = []
    const { properties } = await frozenAt(now, () =>
      run(undefined, undefined, false, { ...sending }, demoSociSheets(), {
        GmailApp: fakeGmail([], true),
        MailApp: { sendEmail: (mail: { to: string }) => void mails.push(mail), getRemainingDailyQuota: () => 1500 },
        console: { log: (line: string) => void lines.push(line) },
      }),
    )
    expect(mails.map((mail) => mail.to)).toEqual(['marco.bellini@example.org'])
    expect((JSON.parse(properties['segreteria:rimbalzi'] ?? '{}') as BounceReport).failed).toBe(true)
    // L'errore del Gmail finto nasce fuori dalla vm, e lì dentro non è un Error: la riga lo scrive intero.
    const line = lines.find((text) => text.startsWith('Le mail tornate indietro non si sono cercate:'))
    expect(line).toContain('Gmail non risponde')
  })

  it('se il giro va in errore le mail tornate si cercano lo stesso, prima dell’invio ai soci e del lucchetto', async () => {
    const events: string[] = []
    const lines: string[] = []
    // Le mail del Gmail finto sono di mezz'ora prima di `now`, l'ora del giro.
    const gmail = await frozenAt(now, async () => fakeGmail([]))
    const services = {
      GmailApp: {
        ...gmail,
        search: (query: string, start: number, max: number) => (events.push('cerca'), gmail.search(query, start, max)),
      },
      MailApp: { sendEmail: () => void events.push('mail'), getRemainingDailyQuota: () => 1500 },
      LockService: {
        getScriptLock: () => ({ tryLock: () => true, releaseLock: () => void events.push('rilasciato') }),
      },
      console: { log: (line: string) => void lines.push(line) },
    }
    // Senza il Foglio contenuti il giro si ferma con un errore.
    await expect(
      frozenAt(now, () =>
        run(undefined, undefined, false, { ...sending, CONTENT_SHEET_ID: '' }, demoSociSheets(), services),
      ),
    ).rejects.toThrow('CONTENT_SHEET_ID')
    expect(events).toEqual(['cerca', 'mail', 'rilasciato'])
    expect(
      lines.some((line) => line.startsWith('Mail tornate indietro negli ultimi 7 giorni: 1, di cui 1 di un socio.')),
    ).toBe(true)
  })

  it('checkBounces dall’editor scrive nel registro quante sono, da dove è venuto l’indirizzo e la scorta', async () => {
    const lines: string[] = []
    await run('checkBounces()', [], false, { SOCI_SHEET_ID: 'foglio-soci' }, demoSociSheets(), {
      GmailApp: fakeGmail([]),
      MailApp: { sendEmail: () => undefined, getRemainingDailyQuota: () => 1500 },
      Session: fakeSession(),
      console: { log: (line: string) => void lines.push(line) },
    })
    expect(lines).toEqual([
      'Mail tornate indietro negli ultimi 7 giorni: 1, di cui 1 di un socio. In questo controllo l’indirizzo è venuto ' +
        'dall’intestazione: 1; da «Final-Recipient»: 0; dal testo: 0; senza indirizzo: 0. Mail che Google lascia ' +
        'mandare oggi: 1500 prima, 1500 dopo.',
    ])
  })

  /** L'evento onEdit del Foglio contenuti, su una cella della scheda data. */
  const edit = (sheet: string) =>
    `onContentEdit({ triggerUid: 'uid-onContentEdit', range: { getSheet: () => ({ getName: () => ${JSON.stringify(sheet)} }) } })`

  it('un cambio in «Referenti» prepara un giro fra un minuto; un’altra scheda aspetta i 10 minuti', async () => {
    const referents = await run(edit('Referenti'), ['onContentEdit'])
    expect(referents.puts).toHaveLength(0)
    expect(referents.log).toContain('trigger publishReferents.after(60000)')
    expect(referents.log).toContain('trigger publishReferents.create()')
    const other = await run(edit('Cantieri'), ['onContentEdit'])
    expect(other.log).toEqual([])
  })

  it('con un giro già in attesa, un altro cambio in «Referenti» non ne prepara un secondo', async () => {
    const { log } = await run(edit('Referenti'), ['onContentEdit', 'publishReferents'])
    expect(log).toEqual([])
  })

  it('il giro preparato cancella il suo trigger e pubblica le due istantanee', async () => {
    const { puts, log } = await run("publishReferents({ triggerUid: 'uid-publishReferents' })", ['publishReferents'])
    expect(log).toEqual(['cancellato publishReferents'])
    expect(puts.map((put) => decodeURIComponent(put.url.split('/values/')[1] ?? ''))).toEqual([
      'v1/riservata.json',
      'v1/sito.json',
    ])
  })

  it('applica la risposta del Modulo e pubblica le istantanee riservata e del sito su KV', async () => {
    const { sheets, puts } = await run()
    const projects = sheets[SHEETS.projects.name] ?? []
    expect(projects[1]?.[3]).toBe('in chiusura')
    expect(puts).toHaveLength(2)
    expect(puts[0]?.url).toMatch(/\/accounts\/acc123\/storage\/kv\/namespaces\/ns456\/values\/v1%2Friservata\.json$/)
    expect(puts[1]?.url).toMatch(/\/values\/v1%2Fsito\.json$/)
    const site = JSON.parse(puts[1]?.payload ?? '{}')
    expect(site.groups.find((group: { id: string }) => group.id === 'GDL-orti').referents[0]).toEqual({
      name: 'Lia Prova',
      role: 'referente',
    })
    const snapshot = JSON.parse(puts[0]?.payload ?? '{}')
    expect(snapshot.projects[0]).toMatchObject({ id: 'CAN-0001', stage: 'closing', updatedOn: '2026-10-31' })
    expect(snapshot.projects[0].updateUrl).toContain(`entry.1003=${DEMO_CODES['GDL-orti']}`)
  })

  // Rammendo del 6/12/2026, il sintomo vero nel file che gira su Google: tutto l'invito di Meet nel campo del link, e
  // l'incontro restava «da controllare». L'invito è inventato: link, telefono e PIN finti. Il giorno è fra una
  // settimana, perché il file unito legge l'ora vera.
  it('una risposta di «Prossimo incontro» con tutto l’invito di Meet esce sul sito col solo link', async () => {
    const link = 'https://meet.google.com/abc-defg-hij'
    const invite =
      'Informazioni per partecipare a Google Meet\n' +
      `Link alla videochiamata: ${link}\n` +
      'Oppure componi: (IT) +39 02 0000 0000 PIN: 000 000 000#\n' +
      'Altri numeri di telefono: https://tel.meet/abc-defg-hij?pin=0000000000'
    const day = romeDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000))
    const { sheets, puts } = await run(
      "onMeetingFormSubmit({ triggerUid: 'uid-onMeetingFormSubmit' })",
      ['onMeetingFormSubmit'],
      false,
      {},
      {},
      {},
      [
        ['Gruppo', 'Semi e Biodiversità'],
        ['Codice del gruppo: non cambiarlo', DEMO_CODES['GDL-semi']],
        ['Che giorno?', day],
        ['A che ora comincia?', '18:00'],
        ['Il link di Meet', invite],
        ['È visibile ai soci?', 'Sì'],
      ],
    )
    const [header = [], ...rows] = sheets[SHEETS.meetings.name] ?? []
    const row = rows.find((candidate) => candidate.includes('incontro-1')) ?? []
    expect(row[header.indexOf('esito del controllo')]).toBe('aggiunto')
    expect(row[header.indexOf('link Meet')]).toBe(link)
    const site = JSON.parse(puts.find((put) => /\/values\/v1%2Fsito\.json$/.test(put.url))?.payload ?? '{}')
    expect(site.meetings).toContainEqual({ groupId: 'GDL-semi', startsAt: `${day}T18:00`, meetUrl: link })
    expect(JSON.stringify(puts)).not.toMatch(/PIN|tel\.meet|0000 0000/)
  })

  it('le impronte delle mail, coi byte con il segno di Apps Script, sono quelle della vetrina', async () => {
    const { puts } = await run()
    const snapshot = JSON.parse(puts[0]?.payload ?? '{}')
    const fingerprints = snapshot.people.map((person: { fingerprint: string }) => person.fingerprint)
    expect(fingerprints).toContain(sha256Hex(normalizeEmail(DEMO_EMAILS.rep)))
  })

  it('una risposta che comincia con «=» si scrive come testo, non come formula', async () => {
    const { sheets } = await run()
    const updates = sheets[SHEETS.updates.name] ?? []
    expect(updates[1]?.[7]).toBe('\'=IMPORTXML("https://example.org")')
  })

  it('ricorda cosa ha pubblicato nelle proprietà dello script, per KV', async () => {
    const { properties } = await run()
    expect(Object.keys(properties)).toContain('pubblicato:ns456:v1/riservata.json')
  })

  it('il Modulo «Proponi un impegno»: la risposta completa la riga, l’elenco perde la riga, la Riservata ha la scheda', async () => {
    const { sheets, puts, choiceWrites } = await run(
      "onCommitmentFormSubmit({ triggerUid: 'uid-onCommitmentFormSubmit' })",
      ['onCommitmentFormSubmit'],
      true,
    )
    const rows = sheets[SHEETS.commitments.name] ?? []
    const column = (name: string) => SHEETS.commitments.columns.indexOf(name)
    const row = rows.find((cells) => cells[0] === 'IMP-0001') ?? []
    expect(row[column('stato')]).toBe('proposto')
    expect(row[column('giornate')]).toBe(12)
    // «1.200» si scrive come testo nel Modulo; nella riga va il numero.
    expect(row[column('compenso')]).toBe(1200)
    expect(rows.filter((cells) => cells[2] === 'La cura della Bussola')).toHaveLength(1)
    expect(choiceWrites).toEqual([['La newsletter del mese (IMP-0002)']])
    const snapshot = JSON.parse(puts[0]?.payload ?? '{}')
    expect(snapshot.commitmentFormUrl).toBe('https://docs.google.com/forms/d/e/impegni/viewform')
    expect(snapshot.commitments.find((item: { id: string }) => item.id === 'IMP-0001')).toMatchObject({
      status: 'proposed',
      proposedOn: '2026-10-31',
    })
  })

  it('scrive «Salute»', async () => {
    const { sheets } = await run()
    expect((sheets[SHEETS.health.name] ?? []).slice(1).map((row) => row[0])).toEqual([
      'Foglio «Bussola · contenuti»',
      'Modulo «Aggiorna il cantiere»',
      'Modulo «Prossimo incontro»',
      'Modulo «Proponi un impegno»',
      'Istantanea riservata (v1/riservata.json)',
      'Istantanea del sito (v1/sito.json)',
      'Pagina della segreteria (OFFICE_PAGE_URL)',
      'Istantanea dei soci (v1/soci.json)',
      'Mail del giorno',
      'Lista di Access (Persone della Riservata)',
      'Foglio «Bussola · soci»',
      'Richieste al sito nel giorno peggiore (a mano)',
      'Scritture sul sito nel giorno peggiore (a mano)',
      'Spazio della copia su Backblaze (a mano)',
      'Minuti di GitHub del mese (a mano)',
      'Copia di ogni notte',
      'Dominio e certificato (bussola.retemicrofarm.it)',
      'Giri del motore',
    ])
  })

  describe('il controllo del sito, dopo il giro (T11b)', () => {
    const due = { [SITE_STATE_KEY]: '' }
    const siteRow = (sheets: Sheets) =>
      (sheets[SHEETS.health.name] ?? []).find((row) => row[0] === 'Sito della Bussola')
    /** Il lucchetto, il sito e Cloudflare in un registro solo, nell'ordine. */
    const watched = (answer: () => unknown) => {
      const events: string[] = []
      const asked: unknown[] = []
      const services = {
        LockService: {
          getScriptLock: () => ({
            tryLock: () => (events.push('preso'), true),
            releaseLock: () => void events.push('lasciato'),
          }),
        },
        UrlFetchApp: {
          fetch: (url: string, params: unknown) => {
            if (!url.startsWith(BUSSOLA_URL)) return { getResponseCode: () => 200, getContentText: () => '{}' }
            events.push('sito')
            asked.push([url, params])
            return answer()
          },
        },
      }
      return { events, asked, services }
    }

    it('una volta all’ora chiede il sito senza seguire il rinvio, fuori dal lucchetto, e scrive la riga', async () => {
      const { events, asked, services } = watched(() => ({
        getResponseCode: () => 302,
        getHeaders: () => ({ Location: ACCESS_LOGIN }),
      }))
      const { sheets, properties } = await run(undefined, undefined, false, due, {}, services)
      expect(asked).toEqual([[BUSSOLA_URL, { method: 'get', followRedirects: false, muteHttpExceptions: true }]])
      // Il giro prende e lascia il suo lucchetto; il sito si chiede dopo, e il lucchetto torna solo per la riga.
      expect(events).toEqual(['preso', 'lasciato', 'sito', 'preso', 'lasciato'])
      expect(siteRow(sheets)?.slice(1, 3)).toEqual(['a posto', expect.any(Date)])
      expect(siteRow(sheets)?.[4]).toBe('anteprima.rami-bussola.pages.dev risponde, e Access chiede chi sei.')
      expect(Date.parse(properties[SITE_STATE_KEY] ?? '')).toBeGreaterThan(0)
    })

    it('legge il rinvio anche con l’intestazione scritta in minuscolo', async () => {
      const { services } = watched(() => ({
        getResponseCode: () => 302,
        getHeaders: () => ({ location: ACCESS_LOGIN }),
      }))
      const { sheets } = await run(undefined, undefined, false, due, {}, services)
      expect(siteRow(sheets)?.[1]).toBe('a posto')
    })

    it('entro l’ora non chiede niente, e non scrive la riga', async () => {
      const { sheets, sites } = await run()
      expect(sites).toEqual([])
      expect(siteRow(sheets)).toBeUndefined()
    })

    it('se il sito non risponde, la riga lo dice e il giro è andato lo stesso', async () => {
      const { services } = watched(() => {
        throw new Error('Address unavailable: https://anteprima.rami-bussola.pages.dev')
      })
      const { sheets, puts } = await run(undefined, undefined, false, due, {}, services)
      expect(puts).toEqual([])
      expect(siteRow(sheets)?.[1]).toBe('da guardare')
      // Nella vm l'errore viene da un altro mondo di JavaScript, e arriva col suo nome davanti: in Apps Script no.
      expect(String(siteRow(sheets)?.[4])).toContain('non risponde: ')
      expect(String(siteRow(sheets)?.[4])).toContain('Address unavailable')
      // La risposta del Modulo è applicata: il giro non si è accorto di niente.
      expect((sheets[SHEETS.projects.name] ?? [])[1]?.[3]).toBe('in chiusura')
    })

    it('anche col giro in errore il sito si controlla, e l’errore del giro esce lo stesso', async () => {
      const sheets: Sheets = demoSheets(now)
      delete sheets[SHEETS.deadlines.name]
      const { asked, services } = watched(() => ({ getResponseCode: () => 502, getHeaders: () => ({}) }))
      await expect(
        run(
          undefined,
          undefined,
          false,
          due,
          {},
          { ...services, SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets) } },
        ),
      ).rejects.toThrow('Manca la scheda «Scadenze».')
      expect(asked).toHaveLength(1)
      expect(siteRow(sheets)?.slice(1, 2)).toEqual(['da guardare'])
      expect(String(siteRow(sheets)?.[4])).toContain('ha risposto 502')
    })
  })

  describe('l’avviso ai referenti, dopo il giro (T11b)', () => {
    /**
     * I cantieri dei dati inventati, con «Scambio di semi autunnale» (GdL Semi) fermo da 25 giorni; il suo referente
     * è anche fra le Persone della Riservata, rappresentante di Semi: nel sito solo chi rappresenta ha «Aggiorna il
     * tuo gruppo». I dati inventati non si toccano: lì le mail di «Referenti» non sono fra le Persone.
     */
    const quiet = () => {
      const sheets = demoSheets(now)
      const projects = (sheets[SHEETS.projects.name] ?? []).map((row) => [...row])
      const updated = SHEETS.projects.columns.indexOf('aggiornato il')
      const semi = projects.find((row) => row[0] === 'CAN-0002')
      if (semi) semi[updated] = new Date(now.getTime() - 25 * 86_400_000)
      const people = [
        ...(sheets[SHEETS.people.name] ?? []),
        SHEETS.people.columns.map((column) =>
          column === 'mail'
            ? 'teo.finto@example.org'
            : column === 'ruoli'
              ? 'rappresentante'
              : column === 'GdL'
                ? 'GDL-semi'
                : '',
        ),
      ]
      return { [SHEETS.projects.name]: projects, [SHEETS.people.name]: people }
    }
    const noticeRow = (sheets: Sheets) =>
      (sheets[SHEETS.health.name] ?? []).find((row) => row[0] === 'Avviso ai referenti dei cantieri da aggiornare')
    const at = async <T>(work: () => Promise<T>) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(now)
      try {
        return await work()
      } finally {
        vi.useRealTimers()
      }
    }

    it('spento, com’è di partenza: nessuna mail, e in «Salute» quante ne partirebbero', async () => {
      const mails: unknown[] = []
      const { sheets, properties } = await at(() =>
        run(undefined, undefined, false, { [NOTICE_DAY_KEY]: '' }, quiet(), {
          MailApp: {
            sendEmail: (mail: unknown) => void mails.push(mail),
            getRemainingDailyQuota: () => 1500,
          },
        }),
      )
      expect(mails).toEqual([])
      expect(noticeRow(sheets)?.[1]).toBe('da collegare')
      expect(String(noticeRow(sheets)?.[4])).toContain('Oggi partirebbero 1 mail, per 1 cantiere.')
      // Segnato da spento: chi accende dopo le 9 vede partire le mail al giro dopo.
      expect(properties[NOTICE_DAY_KEY]).toBe('2026-10-31:spento')
    })

    it('il giorno già fatto, come lo fissa `run()`, ferma l’avviso acceso e spento', async () => {
      for (const switched of [{}, { NOTICE_ENABLED: 'sì' }] as Record<string, string>[]) {
        const mails: unknown[] = []
        const { sheets, properties } = await at(() =>
          run(undefined, undefined, false, { [NOTICE_DAY_KEY]: '2026-10-31', ...switched }, quiet(), {
            MailApp: {
              sendEmail: (mail: unknown) => void mails.push(mail),
              getRemainingDailyQuota: () => 1500,
            },
          }),
        )
        expect(mails).toEqual([])
        expect(noticeRow(sheets)).toBeUndefined()
        expect(properties[NOTICE_DAY_KEY]).toBe('2026-10-31')
      }
    })

    it('un errore di Google nell’aprire il Foglio: la riga lo dice, il giorno non si segna, il giro dopo riprova', async () => {
      // Il Foglio finto del giro, con le aperture contate: solo quella dell'avviso va in errore, e l'avviso lo riapre
      // per scrivere la sua riga in «Salute».
      const mine: Sheets = { ...demoSheets(now), ...quiet() }
      const opens: number[] = []
      const failing = { at: 0 }
      const services = {
        SpreadsheetApp: {
          openById: () => {
            opens.push(opens.length + 1)
            if (opens.length === failing.at) throw new Error('Service Spreadsheets timed out: foglio.')
            return fakeSpreadsheet(mine)
          },
        },
        MailApp: { sendEmail: () => undefined, getRemainingDailyQuota: () => 1500 },
      }
      // Prima, senza errori, per sapere quale apertura è dell'avviso: l'ultima, perché l'avviso tiene il Foglio aperto
      // anche per scrivere la riga. Il giro ne ha almeno una prima.
      await at(() => run(undefined, undefined, false, { [NOTICE_DAY_KEY]: '', NOTICE_ENABLED: 'sì' }, {}, services))
      const noticeOpen = opens.length
      expect(noticeOpen).toBeGreaterThan(1)
      for (const sheet of Object.keys(mine)) delete mine[sheet]
      Object.assign(mine, demoSheets(now), quiet())
      opens.length = 0
      failing.at = noticeOpen
      const lines: string[] = []
      const { properties } = await at(() =>
        run(
          undefined,
          undefined,
          false,
          { [NOTICE_DAY_KEY]: '', NOTICE_ENABLED: 'sì' },
          {},
          {
            ...services,
            console: { log: (line: string) => void lines.push(line) },
          },
        ),
      )
      expect(noticeRow(mine)?.[1]).toBe('da guardare')
      // Il messaggio senza «Error: » davanti, anche se l'errore viene da un altro mondo JavaScript.
      expect(noticeRow(mine)?.[4]).toBe('Non è partito: Service Spreadsheets timed out: foglio. Riprovo al giro dopo.')
      expect(properties[NOTICE_DAY_KEY]).toBe('')
      expect(lines).toContain(
        'Avviso ai referenti: Non è partito: Service Spreadsheets timed out: foglio. Riprovo al giro dopo.',
      )
    })

    it('acceso con «sì» in NOTICE_ENABLED: la mail al referente di Semi, dalla segreteria, contata', async () => {
      const mails: { to: string; name: string; replyTo: string; subject: string }[] = []
      const { sheets, properties } = await at(() =>
        run(undefined, undefined, false, { [NOTICE_DAY_KEY]: '', NOTICE_ENABLED: 'Sì' }, quiet(), {
          MailApp: {
            sendEmail: (mail: { to: string; name: string; replyTo: string; subject: string }) => void mails.push(mail),
            getRemainingDailyQuota: () => 1500,
          },
        }),
      )
      expect(mails.map(({ to, name, replyTo, subject }) => ({ to, name, replyTo, subject }))).toEqual([
        {
          to: 'teo.finto@example.org',
          name: 'Segreteria RAMI',
          replyTo: 'segreteria@retemicrofarm.it',
          subject: 'Bussola di RAMI: aggiorna «Scambio di semi autunnale»',
        },
      ])
      expect(noticeRow(sheets)?.slice(1, 2)).toEqual(['a posto'])
      expect(noticeRow(sheets)?.[4]).toBe('Oggi è partita 1 mail, per 1 cantiere.')
      expect(JSON.parse(properties['mail:giorno'] ?? '{}')).toEqual({ day: '2026-10-31', sent: 1 })
      expect(JSON.parse(properties['avviso:mandati'] ?? '{}')).toEqual({ 'CAN-0002': '2026-10-06' })
    })

    it('se Google non manda la mail, il giro è andato lo stesso e la riga lo dice', async () => {
      const { sheets } = await at(() =>
        run(undefined, undefined, false, { [NOTICE_DAY_KEY]: '', NOTICE_ENABLED: 'sì' }, quiet(), {
          MailApp: {
            sendEmail: () => {
              throw new Error('Service invoked too many times for one day: email.')
            },
            getRemainingDailyQuota: () => 1500,
          },
        }),
      )
      expect(noticeRow(sheets)?.[1]).toBe('da guardare')
      expect(String(noticeRow(sheets)?.[4])).toContain('1 mail non è partita: si riprova domani.')
      expect((sheets[SHEETS.projects.name] ?? [])[1]?.[3]).toBe('in chiusura')
    })
  })

  it('l’indirizzo della pagina della segreteria va nell’istantanea riservata dalla proprietà OFFICE_PAGE_URL; se manca, null', async () => {
    const page = 'https://script.google.com/macros/s/AKfycbx-prova_123/exec'
    const withPage = await run(undefined, undefined, false, { OFFICE_PAGE_URL: page })
    expect(JSON.parse(withPage.puts[0]?.payload ?? '{}').officePageUrl).toBe(page)
    const without = await run()
    expect(JSON.parse(without.puts[0]?.payload ?? '{}').officePageUrl).toBeNull()
    const health = (without.sheets[SHEETS.health.name] ?? []).find((row) => String(row[0]).includes('OFFICE_PAGE_URL'))
    expect(health?.[1]).toBe('da collegare')
  })

  it('pubblica le scadenze, le delibere, le questioni e il budget, con le date di Roma', async () => {
    // Le delibere di prova hanno le date contate da `now`, e il giro tiene quelle dell'ultimo anno dal giorno in cui
    // gira: col giorno vero, dal 6/12/2026 la più vecchia (5/12/2025) usciva e la prova si faceva rossa da sé.
    // L'orologio fermo a `now`, come nell'avviso ai referenti (deciso dal titolare il 6/12/2026).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    try {
      const { puts } = await run()
      const snapshot = JSON.parse(puts[0]?.payload ?? '{}')
      expect(snapshot.deadlines).toHaveLength(10)
      expect(snapshot.resolutions).toHaveLength(7)
      expect(snapshot.resolutions[0]).toMatchObject({ date: '2026-10-21', body: 'Coordinamento' })
      expect(snapshot.issues).toHaveLength(3)
      expect(snapshot.budget).toMatchObject({ updatedOn: '2026-10-22' })
    } finally {
      vi.useRealTimers()
    }
  })

  describe('i giri che restano a metà (rammendo del 7/12/2026)', () => {
    const SERVER_ERROR = 'Spiacenti. Si è verificato un errore del server. Attendi e riprova.'
    const CLOUDFLARE = 'la scrittura su Cloudflare della Riservata e del sito'
    const WHERE = 'Cosa guardare: istruzioni «Il motore della Bussola», «Un giro è rimasto a metà».'
    type Properties = Record<string, string>
    const signs = (properties: Properties) => Object.keys(properties).filter((name) => name.startsWith(OPEN_PREFIX))
    /** I passi scritti nei segni che ci sono in questo momento. */
    const steps = (properties: Properties) =>
      signs(properties).map((name) => (JSON.parse(properties[name] ?? '{}') as { step?: string }).step)
    const cyclesRow = (sheets: Sheets) => (sheets[SHEETS.health.name] ?? []).find((row) => row[0] === 'Giri del motore')
    /** L'orologio fermo a un istante: lo leggono il banco e il giro. */
    const at = async <T>(instant: string, work: () => Promise<T>): Promise<T> => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(instant))
      try {
        return await work()
      } finally {
        vi.useRealTimers()
      }
    }

    it('un giro che arriva in fondo toglie il suo segno, e «Salute» ha la riga «Giri del motore» a posto', async () => {
      const { sheets, properties } = await run()
      expect(signs(properties)).toEqual([])
      expect(properties[UNFINISHED_KEY]).toBeUndefined()
      expect(cyclesRow(sheets)?.slice(0, 2)).toEqual(['Giri del motore', 'a posto'])
      expect(cyclesRow(sheets)?.[4]).toBe('')
    })

    it('scrive un segno per passo, dall’attesa del turno ai lavori di dopo il giro', async () => {
      const written: string[] = []
      await run(undefined, undefined, false, {}, {}, (live: Properties) => ({
        PropertiesService: {
          getScriptProperties: () => ({
            ...fakeProperties(live).getScriptProperties(),
            setProperty: (name: string, value: string) => {
              if (name.startsWith(OPEN_PREFIX)) written.push((JSON.parse(value) as { step: string }).step)
              live[name] = value
            },
          }),
        },
      }))
      // Il sito si è appena controllato: dopo il giro non c'è nessun segno in più.
      expect(written).toEqual([
        'l’attesa del turno',
        'l’apertura dei Fogli e dei Moduli',
        'la lettura di «Salute» e dei gruppi',
        'le risposte del Modulo «Aggiorna il cantiere»',
        'gli incontri e le risposte del Modulo «Prossimo incontro»',
        'la lettura di persone, impostazioni, cantieri e impegni',
        'i link precompilati dei Moduli',
        'la chiusura degli impegni e l’elenco del Modulo «Proponi un impegno»',
        'la lettura delle altre schede del Foglio contenuti',
        CLOUDFLARE,
        'la scrittura di «Salute»',
        'le mail tornate indietro',
        'l’invio ai soci',
        'l’avviso ai referenti',
      ])
    })

    it('un giro che resta appeso mentre scrive su Cloudflare lascia il segno, e il giro dopo lo scrive in «Salute»', async () => {
      // Ciò che c'è nelle proprietà quando Cloudflare smette di rispondere: se l'esecuzione muore lì, resta questo.
      const photos: Properties[] = []
      const hanging = (live: Properties) => ({
        // Il giro lavora da 32 secondi quando comincia a scrivere su Cloudflare: l'orologio va avanti al passo prima.
        PropertiesService: {
          getScriptProperties: () => ({
            ...fakeProperties(live).getScriptProperties(),
            setProperty: (name: string, value: string) => {
              live[name] = value
              if (value.includes('la lettura delle altre schede del Foglio contenuti'))
                vi.setSystemTime(new Date('2026-12-06T19:24:31Z'))
            },
          }),
        },
        UrlFetchApp: {
          fetch: () => {
            photos.push({ ...live })
            return { getResponseCode: () => 200, getContentText: () => '{}' }
          },
        },
      })
      await at('2026-12-06T19:23:59Z', () => run(undefined, undefined, false, {}, {}, hanging))
      const left = photos[0] ?? {}
      expect(steps(left)).toEqual([CLOUDFLARE])

      // Dieci minuti dopo parte il giro seguente, da quelle proprietà.
      const { sheets, properties } = await at('2026-12-06T19:33:59Z', () => run(undefined, undefined, false, left))
      expect(signs(properties)).toEqual([])
      expect(JSON.parse(properties[UNFINISHED_KEY] ?? '[]')).toHaveLength(1)
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
      // L'ora di partenza del giro, per ritrovarlo in «Esecuzioni», e quella del passo.
      expect(cyclesRow(sheets)?.[4]).toBe(
        `Il giro del 06/12/2026 alle 20:23:59 è rimasto a metà: l’ultimo passo cominciato è ${CLOUDFLARE}, alle ` +
          `20:24:31. Negli ultimi 7 giorni è l’unico. ${WHERE}`,
      )
    })

    it('un giro fermato dall’errore del server di Google: il registro dice il passo, e il giro dopo lo scrive in «Salute»', async () => {
      const lines: string[] = []
      let stopped: Properties = {}
      const failing = (live: Properties) => {
        stopped = live
        return {
          console: { log: (line: string) => void lines.push(line) },
          FormApp: {
            openById: () => {
              throw new Error(SERVER_ERROR)
            },
          },
        }
      }
      await expect(at('2026-12-06T19:23:59Z', () => run(undefined, undefined, false, {}, {}, failing))).rejects.toThrow(
        SERVER_ERROR,
      )
      expect(lines).toContain('Il giro si è fermato con un errore durante l’apertura dei Fogli e dei Moduli.')
      expect(steps(stopped)).toEqual(['l’apertura dei Fogli e dei Moduli'])

      const { sheets, properties } = await at('2026-12-06T19:33:59Z', () => run(undefined, undefined, false, stopped))
      expect(signs(properties)).toEqual([])
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
      // Nella vm l'errore del servizio finto viene da un altro mondo di JavaScript: il messaggio esce lo stesso pulito.
      expect(cyclesRow(sheets)?.[4]).toBe(
        'Il giro del 06/12/2026 alle 20:23:59 si è fermato con un errore durante l’apertura dei Fogli e dei Moduli: ' +
          `${SERVER_ERROR} Negli ultimi 7 giorni è l’unico. ${WHERE}`,
      )
    })

    it('un errore del server mentre il giro aspetta il turno lascia il segno lo stesso, e il giro dopo lo dice', async () => {
      let stopped: Properties = {}
      const failing = (live: Properties) => {
        stopped = live
        return {
          LockService: {
            getScriptLock: () => ({
              tryLock: () => {
                throw new Error(SERVER_ERROR)
              },
              releaseLock: () => undefined,
            }),
          },
        }
      }
      await expect(at('2026-12-06T19:23:59Z', () => run(undefined, undefined, false, {}, {}, failing))).rejects.toThrow(
        SERVER_ERROR,
      )
      expect(steps(stopped)).toEqual(['l’attesa del turno'])

      const { sheets, properties } = await at('2026-12-06T19:33:59Z', () => run(undefined, undefined, false, stopped))
      expect(signs(properties)).toEqual([])
      expect(cyclesRow(sheets)?.[4]).toBe(
        `Il giro del 06/12/2026 alle 20:23:59 si è fermato con un errore durante l’attesa del turno: ${SERVER_ERROR} ` +
          `Negli ultimi 7 giorni è l’unico. ${WHERE}`,
      )
    })

    it('due giri partiti nello stesso millisecondo non si confondono: quello fermato da un errore si vede', async () => {
      let stopped: Properties = {}
      const failing = (live: Properties) => {
        stopped = live
        return {
          FormApp: {
            openById: () => {
              throw new Error(SERVER_ERROR)
            },
          },
        }
      }
      await expect(at('2026-12-06T19:23:59Z', () => run(undefined, undefined, false, {}, {}, failing))).rejects.toThrow(
        SERVER_ERROR,
      )
      const { sheets, properties } = await at('2026-12-06T19:23:59Z', () => run(undefined, undefined, false, stopped))
      expect(signs(properties)).toEqual([])
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
    })

    it('il segno si toglie prima di lasciare il lucchetto: il giro che aspetta il turno non lo trova', async () => {
      const atRelease: (string | undefined)[][] = []
      const { properties } = await run(undefined, undefined, false, {}, {}, (live: Properties) => ({
        LockService: {
          getScriptLock: () => ({
            tryLock: () => true,
            releaseLock: () => void atRelease.push(steps(live)),
          }),
        },
      }))
      expect(atRelease).toEqual([[]])
      expect(signs(properties)).toEqual([])
    })

    it('se togliere il segno fallisce per un errore passeggero di Google, il giro riprova e non lo lascia', async () => {
      const lines: string[] = []
      let failures = 1
      const { properties } = await run(undefined, undefined, false, {}, {}, (live: Properties) => ({
        console: { log: (line: string) => void lines.push(line) },
        PropertiesService: {
          getScriptProperties: () => ({
            ...fakeProperties(live).getScriptProperties(),
            deleteProperty: (name: string) => {
              if (name.startsWith(OPEN_PREFIX) && failures-- > 0) throw new Error(SERVER_ERROR)
              delete live[name]
            },
          }),
        },
      }))
      expect(signs(properties)).toEqual([])
      expect(lines.filter((line) => line.includes('Il segno del giro'))).toEqual([])
    })

    it('un contenuto sbagliato ferma il giro di proposito: non è un giro rimasto a metà', async () => {
      const sheets: Sheets = demoSheets(now)
      delete sheets[SHEETS.deadlines.name]
      let stopped: Properties = {}
      const atRelease: (string | undefined)[][] = []
      await expect(
        run(undefined, undefined, false, {}, {}, (live: Properties) => {
          stopped = live
          return {
            SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets) },
            LockService: {
              getScriptLock: () => ({
                tryLock: () => true,
                releaseLock: () => void atRelease.push(steps(live)),
              }),
            },
          }
        }),
      ).rejects.toThrow('Manca la scheda «Scadenze».')
      expect(signs(stopped)).toEqual([])
      // Anche qui il segno è già tolto quando il giro lascia il lucchetto.
      expect(atRelease).toEqual([[]])
    })

    it('un giro che trova il motore occupato si salta, e toglie il suo segno', async () => {
      const waiting: (string | undefined)[] = []
      const { properties, puts } = await run(undefined, undefined, false, {}, {}, (live: Properties) => ({
        LockService: {
          getScriptLock: () => ({
            tryLock: () => {
              waiting.push(...steps(live))
              return false
            },
            releaseLock: () => undefined,
          }),
        },
      }))
      expect(waiting).toEqual(['l’attesa del turno'])
      expect(puts).toEqual([])
      expect(signs(properties)).toEqual([])
    })

    it('la prova del sito ha il suo segno, e la riga del sito il suo', async () => {
      const seen: (string | undefined)[] = []
      const due = { [SITE_STATE_KEY]: '' }
      const { properties } = await run(undefined, undefined, false, due, {}, (live: Properties) => ({
        LockService: {
          getScriptLock: () => ({
            tryLock: () => {
              seen.push(...steps(live))
              return true
            },
            releaseLock: () => undefined,
          }),
        },
        UrlFetchApp: {
          fetch: (url: string) => {
            if (!url.startsWith(BUSSOLA_URL)) return { getResponseCode: () => 200, getContentText: () => '{}' }
            seen.push(...steps(live))
            return { getResponseCode: () => 302, getHeaders: () => ({ Location: ACCESS_LOGIN }) }
          },
        },
      }))
      expect(seen).toEqual(['l’attesa del turno', 'la prova del sito', 'la riga del sito in «Salute»'])
      expect(signs(properties)).toEqual([])
    })
    it('i segni di prima si raccolgono appena il giro ha il turno: se poi si ferma anche lui, non si accumulano', async () => {
      const photos: Properties[] = []
      const hanging = (live: Properties) => ({
        UrlFetchApp: {
          fetch: () => {
            photos.push({ ...live })
            return { getResponseCode: () => 200, getContentText: () => '{}' }
          },
        },
      })
      await at('2026-12-06T19:23:59Z', () => run(undefined, undefined, false, {}, {}, hanging))
      // Il giro dopo trova il segno, poi si ferma con l'errore del server prima di arrivare a «Salute».
      let stopped: Properties = {}
      const failing = (live: Properties) => {
        stopped = live
        return {
          FormApp: {
            openById: () => {
              throw new Error(SERVER_ERROR)
            },
          },
        }
      }
      await expect(
        at('2026-12-06T19:33:59Z', () => run(undefined, undefined, false, photos[0] ?? {}, {}, failing)),
      ).rejects.toThrow(SERVER_ERROR)
      expect(steps(stopped)).toEqual(['l’apertura dei Fogli e dei Moduli'])
      expect(JSON.parse(stopped[UNFINISHED_KEY] ?? '[]')).toMatchObject([{ step: CLOUDFLARE }])

      // Il terzo arriva in fondo, e la riga li conta tutti e due.
      const { sheets, properties } = await at('2026-12-06T19:43:59Z', () => run(undefined, undefined, false, stopped))
      expect(signs(properties)).toEqual([])
      expect(String(cyclesRow(sheets)?.[4])).toContain(
        'Il giro del 06/12/2026 alle 20:33:59 si è fermato con un errore durante l’apertura dei Fogli e dei Moduli: ',
      )
      expect(String(cyclesRow(sheets)?.[4])).toContain('Negli ultimi 7 giorni è successo 2 volte.')
    })
  })

  describe('i giri che non arrivano al primo passo (rammendo del 16/12/2026)', () => {
    const WHERE = 'Cosa guardare: istruzioni «Il motore della Bussola», «Manca un giro».'
    const STARTED = 'Il giro dei 10 minuti è partito.'
    // Il 9/12/2026, ora di Roma: il giro delle 12:53:59, quello delle 13:03:59 e quello delle 13:13:59.
    const FIRST = '2026-12-09T11:53:59Z'
    const SECOND = '2026-12-09T12:03:59Z'
    const THIRD = '2026-12-09T12:13:59Z'
    const MISSING =
      'Fra il giro del 09/12/2026 alle 12:53:59 e quello delle 13:13:59 ne manca uno: non ha cominciato a lavorare. ' +
      `Negli ultimi 7 giorni è l’unica volta. ${WHERE}`
    type Properties = Record<string, string>
    const signs = (properties: Properties) => Object.keys(properties).filter((name) => name.startsWith(OPEN_PREFIX))
    const cyclesRow = (sheets: Sheets) => (sheets[SHEETS.health.name] ?? []).find((row) => row[0] === 'Giri del motore')
    /** Il giro dei 10 minuti a quell'ora, dalle proprietà lasciate dal giro di prima. */
    const cycleAt = (instant: string, left: Properties = {}, services: Parameters<typeof run>[5] = {}) =>
      frozenAt(new Date(instant), () => run(undefined, undefined, false, left, {}, services))

    it('un giro che Google chiude senza far partire il codice: il giro dopo lo scrive in «Salute»', async () => {
      // Il 9/12/2026: il giro delle 12:53:59 di Roma va, quello delle 13:03:59 Google lo chiude dopo 32 minuti con
      // l'errore del server, senza una riga nel registro e senza segno. Nelle proprietà non cambia niente.
      const before = await cycleAt(FIRST)
      expect(cyclesRow(before.sheets)?.slice(0, 2)).toEqual(['Giri del motore', 'a posto'])
      expect(cyclesRow(before.sheets)?.[4]).toBe('')

      // Il giro delle 13:13:59 parte da ciò che ha lasciato quello delle 12:53:59.
      const { sheets, properties } = await cycleAt(THIRD, before.properties)
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
      expect(cyclesRow(sheets)?.[4]).toBe(MISSING)
      // Il segno dei giri che mancano è passato nell'elenco, e la partenza è quella di questo giro.
      expect(signs(properties)).toEqual([])
      expect(JSON.parse(properties[UNFINISHED_KEY] ?? '[]')).toMatchObject([{ step: 'la partenza', missed: 1 }])
      expect(properties[BEAT_KEY]).toBe(String(Date.parse(THIRD)))
    })

    it('dieci minuti dopo un giro arrivato in fondo non manca niente: la riga resta a posto', async () => {
      const before = await cycleAt(FIRST)
      expect(before.properties[BEAT_KEY]).toBe(String(Date.parse(FIRST)))
      const { sheets, properties } = await cycleAt(SECOND, before.properties)
      expect(cyclesRow(sheets)?.slice(0, 2)).toEqual(['Giri del motore', 'a posto'])
      expect(cyclesRow(sheets)?.[4]).toBe('')
      expect(properties[BEAT_KEY]).toBe(String(Date.parse(SECOND)))
      expect(properties[UNFINISHED_KEY]).toBeUndefined()
    })

    it('un giro fermato dalla guardia, come l’8/12/2026, non lascia niente: il giro dopo lo scrive in «Salute»', async () => {
      const before = await cycleAt(FIRST)
      // Google non dà l'elenco dei trigger: il giro delle 13:03:59 si ferma prima di cominciare a lavorare.
      const NO_TRIGGERS = 'Impossibile discutere per attivare il servizio'
      let stopped: Properties = {}
      const lines: string[] = []
      const refused = (live: Properties) => {
        stopped = live
        return {
          console: { log: (line: string) => void lines.push(line) },
          ScriptApp: {
            getProjectTriggers: () => {
              throw new Error(NO_TRIGGERS)
            },
          },
        }
      }
      await expect(cycleAt(SECOND, before.properties, refused)).rejects.toThrow(NO_TRIGGERS)
      // Nel registro niente, perché la guardia viene prima di tutto; nelle proprietà, la partenza del giro di prima.
      expect(lines).toEqual([])
      expect(signs(stopped)).toEqual([])
      expect(stopped[BEAT_KEY]).toBe(String(Date.parse(FIRST)))

      const { sheets } = await cycleAt(THIRD, stopped)
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
      expect(cyclesRow(sheets)?.[4]).toBe(MISSING)
    })

    it('un giro che si ferma mentre scrive il suo primo segno non ha ancora lasciato la partenza: il giro dopo lo dice', async () => {
      const before = await cycleAt(FIRST)
      // Ciò che c'è nelle proprietà quando il giro delle 13:03:59 comincia a scrivere il primo segno: se l'esecuzione
      // resta appesa lì e la scrittura non arriva, resta questo.
      const photos: Properties[] = []
      const hanging = (live: Properties) => ({
        PropertiesService: {
          getScriptProperties: () => ({
            ...fakeProperties(live).getScriptProperties(),
            setProperty: (name: string, value: string) => {
              if (name.startsWith(OPEN_PREFIX) && photos.length === 0) photos.push({ ...live })
              live[name] = value
            },
          }),
        },
      })
      await cycleAt(SECOND, before.properties, hanging)
      const left = photos[0] ?? {}
      expect(signs(left)).toEqual([])
      expect(left[BEAT_KEY]).toBe(String(Date.parse(FIRST)))

      const { sheets } = await cycleAt(THIRD, left)
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
      expect(cyclesRow(sheets)?.[4]).toBe(MISSING)
    })

    it('un giro che si ferma dopo aver lasciato la partenza è un giro rimasto a metà, e non conta anche come giro che manca', async () => {
      const before = await cycleAt(FIRST)
      // Ciò che c'è quando il giro delle 13:03:59 chiede il lucchetto: il suo segno e la sua partenza. Se si fermasse
      // fra le due scritture comparirebbe due volte, e le istruzioni del motore lo dicono («Manca un giro»).
      const photos: Properties[] = []
      const hanging = (live: Properties) => ({
        LockService: {
          getScriptLock: () => ({
            tryLock: () => {
              photos.push({ ...live })
              return true
            },
            releaseLock: () => undefined,
          }),
        },
      })
      await cycleAt(SECOND, before.properties, hanging)
      const left = photos[0] ?? {}
      expect(signs(left)).toHaveLength(1)
      expect(left[BEAT_KEY]).toBe(String(Date.parse(SECOND)))

      const { sheets, properties } = await cycleAt(THIRD, left)
      expect(JSON.parse(properties[UNFINISHED_KEY] ?? '[]')).toHaveLength(1)
      expect(cyclesRow(sheets)?.[4]).toBe(
        'Il giro del 09/12/2026 alle 13:03:59 è rimasto a metà: l’ultimo passo cominciato è l’attesa del turno, alle ' +
          '13:03:59. Negli ultimi 7 giorni è l’unico. Cosa guardare: istruzioni «Il motore della Bussola», «Un giro è ' +
          'rimasto a metà».',
      )
    })

    it('un giro che trova il motore occupato si salta, ma è partito: lascia la sua partenza, e dopo non manca niente', async () => {
      const before = await cycleAt(FIRST)
      const busy = {
        LockService: { getScriptLock: () => ({ tryLock: () => false, releaseLock: () => undefined }) },
      }
      const skipped = await cycleAt(SECOND, before.properties, busy)
      expect(skipped.puts).toEqual([])
      expect(skipped.properties[BEAT_KEY]).toBe(String(Date.parse(SECOND)))

      const { sheets } = await cycleAt(THIRD, skipped.properties)
      expect(cyclesRow(sheets)?.slice(0, 2)).toEqual(['Giri del motore', 'a posto'])
      expect(cyclesRow(sheets)?.[4]).toBe('')
    })

    it('se il giro che si accorge del buco trova il motore occupato, il segno aspetta: lo scrive il giro dopo', async () => {
      const before = await cycleAt(FIRST)
      const busy = {
        LockService: { getScriptLock: () => ({ tryLock: () => false, releaseLock: () => undefined }) },
      }
      // Il giro delle 13:03:59 manca; quello delle 13:13:59 se ne accorge, ma si salta.
      const skipped = await cycleAt(THIRD, before.properties, busy)
      expect(signs(skipped.properties)).toEqual([`${OPEN_PREFIX}${Date.parse(SECOND)}:mancati`])
      expect(skipped.properties[UNFINISHED_KEY]).toBeUndefined()

      const { sheets, properties } = await cycleAt('2026-12-09T12:23:59Z', skipped.properties)
      expect(signs(properties)).toEqual([])
      expect(cyclesRow(sheets)?.[1]).toBe('da guardare')
      expect(cyclesRow(sheets)?.[4]).toBe(MISSING)
    })

    it('la partenza la lasciano solo i giri del trigger dei 10 minuti: non quelli lanciati a mano né quelli dei Moduli', async () => {
      const byHand = await run('everyTenMinutes()', undefined, false, {}, {}, { Session: fakeSession() })
      expect(byHand.puts.length).toBeGreaterThan(0)
      expect(byHand.properties[BEAT_KEY]).toBeUndefined()

      const fromForm = await run("onUpdateFormSubmit({ triggerUid: 'uid-onUpdateFormSubmit' })", ['onUpdateFormSubmit'])
      expect(fromForm.puts.length).toBeGreaterThan(0)
      expect(fromForm.properties[BEAT_KEY]).toBeUndefined()
    })

    it('un giro lanciato a mano fra due giri del trigger non nasconde un giro che manca', async () => {
      const before = await cycleAt(FIRST)
      // Alle 13:10 qualcuno lancia il giro dall'editor: gira, ma non sposta la partenza.
      const byHand = await frozenAt(new Date('2026-12-09T12:10:00Z'), () =>
        run('everyTenMinutes()', undefined, false, before.properties, {}, { Session: fakeSession() }),
      )
      expect(byHand.properties[BEAT_KEY]).toBe(String(Date.parse(FIRST)))

      const { sheets } = await cycleAt(THIRD, byHand.properties)
      expect(cyclesRow(sheets)?.[4]).toBe(MISSING)
    })

    it('la partenza costa a ogni giro una lettura e una scrittura in più nelle proprietà, e nient’altro', async () => {
      /** Ogni chiamata alle proprietà, in ordine. Dal nome del segno si toglie l'id del giro, che cambia ogni volta. */
      const counting = (calls: string[]) => (live: Properties) => {
        const real = fakeProperties(live).getScriptProperties()
        const note = (call: string, name = '') =>
          void calls.push(`${call} ${name.replace(/^(giro:aperto:\d+:).*$/, '$1…')}`.trim())
        return {
          PropertiesService: {
            getScriptProperties: () => ({
              getProperty: (name: string) => (note('legge', name), real.getProperty(name)),
              setProperty: (name: string, value: string) => (note('scrive', name), real.setProperty(name, value)),
              deleteProperty: (name: string) => (note('toglie', name), real.deleteProperty(name)),
              getKeys: () => (note('elenca'), real.getKeys()),
            }),
          },
        }
      }
      const before = await cycleAt(FIRST)
      // Lo stesso giro, dalle stesse proprietà e alla stessa ora: una volta dal trigger, una a mano dall'editor.
      const fromTrigger: string[] = []
      const byHand: string[] = []
      await cycleAt(SECOND, { ...before.properties }, counting(fromTrigger))
      await frozenAt(new Date(SECOND), () =>
        run('everyTenMinutes()', undefined, false, { ...before.properties }, {}, (live: Properties) => ({
          ...counting(byHand)(live),
          Session: fakeSession(),
        })),
      )
      // A mano la partenza non si lascia: il giro del trigger fa le stesse chiamate, più due subito dopo il primo segno.
      const firstSign = byHand.findIndex((call) => call.startsWith(`scrive ${OPEN_PREFIX}`))
      expect(firstSign).toBeGreaterThanOrEqual(0)
      expect(byHand.filter((call) => call.endsWith(BEAT_KEY))).toEqual([])
      expect(fromTrigger).toEqual([
        ...byHand.slice(0, firstSign + 1),
        `legge ${BEAT_KEY}`,
        `scrive ${BEAT_KEY}`,
        ...byHand.slice(firstSign + 1),
      ])
    })

    it('la prima riga del registro dice che il giro è partito, appena passata la guardia: chi è rifiutato non scrive niente', async () => {
      const lines: string[] = []
      const listening = { console: { log: (line: string) => void lines.push(line) } }
      await cycleAt(FIRST, {}, listening)
      expect(lines[0]).toBe(STARTED)
      expect(lines.filter((line) => line === STARTED)).toHaveLength(1)

      // La guardia resta il primo atto: prima di lei non si tocca nemmeno il registro.
      lines.length = 0
      const stranger = { ...listening, Session: fakeSession('socio@example.org') }
      await expect(run('everyTenMinutes()', undefined, false, {}, {}, stranger)).rejects.toThrow(CALLER_REFUSED)
      expect(lines).toEqual([])
    })

    it('la riga del registro c’è già quando il giro scrive il suo primo segno: se si ferma lì, dice che era partito', async () => {
      const seen: string[][] = []
      const lines: string[] = []
      await cycleAt(FIRST, {}, (live: Properties) => ({
        console: { log: (line: string) => void lines.push(line) },
        PropertiesService: {
          getScriptProperties: () => ({
            ...fakeProperties(live).getScriptProperties(),
            setProperty: (name: string, value: string) => {
              if (name.startsWith(OPEN_PREFIX) && seen.length === 0) seen.push([...lines])
              live[name] = value
            },
          }),
        },
      }))
      expect(seen).toEqual([[STARTED]])
    })
  })
})

describe('il lavoro di notte quando Google non dà i trigger (rammendo del 4/12/2026)', () => {
  it('li richiede dopo 10 secondi, lo scrive nel registro e fa i suoi lavori: «Uso» e la sua riga di «Salute»', async () => {
    const { code } = await bundle('motore')
    const sheets = demoSheets(new Date())
    const keys = [`uso:2026-09:coordinamento:${'0'.repeat(63)}1`, 'uso-sale:2026-09']
    const UrlFetchApp = {
      fetch: (url: string, params: { method: string }) => {
        const prefix = decodeURIComponent(/prefix=([^&]+)/.exec(url)?.[1] ?? '')
        const body =
          params.method === 'get'
            ? { result: keys.filter((key) => key.startsWith(prefix)).map((name) => ({ name })), result_info: {} }
            : { success: true }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) }
      },
    }
    let requests = 0
    const pauses: number[] = []
    const log: string[] = []
    const context = {
      Date,
      JSON,
      // Su Google l'errore di un servizio è un Error dello script: qui lo è quello della prova, come Date e JSON.
      Error,
      console: { log: (line: unknown) => void log.push(String(line)) },
      SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets) },
      PropertiesService: fakeProperties({
        CONTENT_SHEET_ID: 'foglio',
        CF_ACCOUNT_ID: 'acc123',
        CF_KV_NAMESPACE_ID: 'ns456',
        CF_API_TOKEN: 'token-segreto',
      }),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      // Come il 4/12/2026 alle 01:46: la prima volta Google non dà l'elenco.
      ScriptApp: {
        getProjectTriggers: () => {
          if (++requests === 1) throw new Error('Impossibile discutere per attivare il servizio')
          return fakeTriggers(['closeUsage'])
        },
      },
      UrlFetchApp,
      Utilities: { ...Utilities, sleep: (ms: number) => void pauses.push(ms) },
    }
    runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    expect([requests, pauses]).toEqual([2, [10_000]])
    expect(log[0]).toBe(
      'Google non dà l’elenco dei trigger (Impossibile discutere per attivare il servizio): riprovo fra 10 secondi.',
    )
    expect((sheets[SHEETS.usage.name] ?? []).slice(1)).toEqual([["'2026-09", 'coordinamento', 1, 4, '']])
    const health = (sheets[SHEETS.health.name] ?? []).find((row) => row[0] === 'Uso della Bussola (scheda «Uso»)')
    expect(health?.[1]).toBe('a posto')
  })
})

describe('la chiusura del mese dell’uso nel file unito', () => {
  it('scrive «Uso», cancella le impronte del mese chiuso col sale e prepara il sale del mese dopo', async () => {
    const { code } = await bundle('motore')
    const sheets = demoSheets(new Date())
    const fingerprint = (n: number) => n.toString(16).padStart(64, '0')
    const keys = [
      `uso:2026-09:coordinamento:${fingerprint(1)}`,
      `uso:2026-09:coordinamento:${fingerprint(2)}`,
      'uso-sale:2026-09',
    ]
    const calls: { method: string; url: string; payload?: string }[] = []
    const UrlFetchApp = {
      fetch: (url: string, params: { method: string; payload?: string }) => {
        calls.push({ method: params.method, url, payload: params.payload })
        const prefix = decodeURIComponent(/prefix=([^&]+)/.exec(url)?.[1] ?? '')
        const body =
          params.method === 'get'
            ? { result: keys.filter((key) => key.startsWith(prefix)).map((name) => ({ name })), result_info: {} }
            : { success: true }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) }
      },
    }
    const context = {
      Date,
      JSON,
      console: { log: () => undefined },
      SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets) },
      PropertiesService: fakeProperties({
        CONTENT_SHEET_ID: 'foglio',
        CF_ACCOUNT_ID: 'acc123',
        CF_KV_NAMESPACE_ID: 'ns456',
        CF_API_TOKEN: 'token-segreto',
      }),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['closeUsage']) },
      UrlFetchApp,
      Utilities,
    }
    runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    // Il mese si scrive come testo, con l'apostrofo: il Foglio ne farebbe una data.
    expect((sheets[SHEETS.usage.name] ?? []).slice(1)).toEqual([["'2026-09", 'coordinamento', 2, 4, '']])
    const deleted = calls.find((call) => call.url.endsWith('/bulk/delete'))
    expect(JSON.parse(deleted?.payload ?? '[]')).toEqual(keys)
    const salt = calls.find((call) => call.method === 'put')
    expect(salt?.url).toMatch(/\/values\/uso-sale%3A\d{4}-\d{2}\?expiration_ttl=6048000$/)
    expect(salt?.payload).toMatch(/^[0-9a-f]{64}$/)
    const health = (sheets[SHEETS.health.name] ?? []).find((row) => row[0] === 'Uso della Bussola (scheda «Uso»)')
    expect(health?.[1]).toBe('a posto')
  })

  it('col Foglio soci collegato scrive anche «su quante» dei soci', async () => {
    const { code } = await bundle('motore')
    const sheets = demoSheets(new Date())
    const soci = demoSociSheets()
    const keys = [`uso:2026-09:soci:${'0'.repeat(63)}9`, 'uso-sale:2026-09']
    const UrlFetchApp = {
      fetch: (url: string, params: { method: string }) => {
        const prefix = decodeURIComponent(/prefix=([^&]+)/.exec(url)?.[1] ?? '')
        const body =
          params.method === 'get'
            ? { result: keys.filter((key) => key.startsWith(prefix)).map((name) => ({ name })), result_info: {} }
            : { success: true }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) }
      },
    }
    const context = {
      Date,
      JSON,
      console: { log: () => undefined },
      SpreadsheetApp: {
        openById: (id: string) => fakeSpreadsheet(id === 'foglio-soci' ? soci : sheets),
        flush: () => undefined,
      },
      PropertiesService: fakeProperties({
        CONTENT_SHEET_ID: 'foglio',
        SOCI_SHEET_ID: 'foglio-soci',
        CF_ACCOUNT_ID: 'acc123',
        CF_KV_NAMESPACE_ID: 'ns456',
        CF_API_TOKEN: 'token-segreto',
      }),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['closeUsage']) },
      UrlFetchApp,
      Utilities,
    }
    runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    const row = (sheets[SHEETS.usage.name] ?? []).find((cells) => cells[1] === 'soci')
    expect(row?.slice(0, 3)).toEqual(["'2026-09", 'soci', 1])
    // Quanti entrano dipende dal giorno in cui gira la prova: è un numero, minore dei venti soci del Foglio di prova.
    expect(row?.[3]).toEqual(expect.any(Number))
    expect(row?.[3]).toBeLessThan(20)
  })
})

describe('l’automatismo mensile nel file unito', () => {
  it('la notte del primo crea la scadenza «misura» e il libro soci nel Drive, in sola lettura, nella cartella «Libro soci»', async () => {
    const { code } = await bundle('motore')
    const content = demoSheets(new Date())
    const soci = demoSociSheets()
    const created: Record<string, unknown[][]> = {}
    const log: string[] = []
    const properties: Record<string, string> = {
      CONTENT_SHEET_ID: 'foglio-contenuti',
      SOCI_SHEET_ID: 'foglio-soci',
      CF_ACCOUNT_ID: 'acc123',
      CF_KV_NAMESPACE_ID: 'ns456',
      CF_API_TOKEN: 'token-segreto',
    }
    const SpreadsheetApp = {
      openById: (id: string) => fakeSpreadsheet(id === 'foglio-contenuti' ? content : soci),
      flush: () => undefined,
      create: (name: string) => {
        created[name] = []
        const sheet = {
          setName: () => sheet,
          getRange: (row: number, column: number, rows: number, columns: number) => ({
            setValues: (values: unknown[][]) => {
              log.push(`valori ${name} ${row},${column} ${rows}x${columns}`)
              created[name] = values
            },
          }),
          setFrozenRows: () => undefined,
          protect: () => recorder(log, `protezione ${name}`, { getEditors: ['x@example.org'], canDomainEdit: true }),
        }
        return {
          getSheets: () => [sheet],
          insertSheet: () => sheet,
          getId: () => `id-${name}`,
          getUrl: () => `https://docs.google.com/spreadsheets/d/id-${name}/edit`,
        }
      },
      ProtectionType: { SHEET: 'SHEET' },
    }
    // Il Cloudflare finto è giù: le esportazioni guardano la loro cartella, vuota, e si fermano lì.
    const folder = recorder(log, 'cartella', { getId: 'cartella-libro', getFolders: { hasNext: () => false } })
    const CalendarApp = {
      getCalendarsByName: () => [],
      createCalendar: (name: string) =>
        recorder(log, `calendario ${name}`, {
          getEvents: [],
          createAllDayEvent: (title: string) => recorder(log, `evento «${title}»`),
        }),
    }
    const DriveApp = {
      getFileById: (id: string) =>
        id === 'foglio-soci'
          ? {
              getParents: () => ({
                next: () => ({ createFolder: (name: string) => (log.push(`crea ${name}`), folder) }),
              }),
            }
          : recorder(log, `file ${id}`),
      getFolderById: () => folder,
    }
    const context = {
      Date,
      JSON,
      console: { log: () => undefined },
      SpreadsheetApp,
      DriveApp,
      CalendarApp,
      PropertiesService: fakeProperties(properties),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['closeUsage']) },
      UrlFetchApp: { fetch: () => ({ getResponseCode: () => 503, getContentText: () => 'giù' }) },
      Utilities,
    }
    runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    const today = romeDate(new Date())
    const name = `Libro soci al ${today}`
    expect(Object.keys(created)).toEqual([name])
    expect(created[name]?.[0]).toEqual(expect.arrayContaining(['numero', 'cognome', 'nome', 'delibera', 'receduto il']))
    expect(created[name]?.[0]).not.toContain('mail')
    expect(created[name]).toHaveLength(21)
    expect(log).toContain('crea Libro soci')
    expect(log).toContain(`protezione ${name}.removeEditors(["x@example.org"])`)
    expect(log).toContain(`protezione ${name}.setDomainEdit(false)`)
    expect(log).toContain(`file id-${name}.setShareableByEditors(false)`)
    expect(log).toContain(`file id-${name}.moveTo(${JSON.stringify(folder)})`.replace(JSON.stringify(folder), '{}'))
    expect(properties['LIBRO_SOCI_FOLDER_ID']).toBe('cartella-libro')
    expect(properties['segreteria:libro']).toContain(`"savedOn":"${today}"`)
    expect(properties['segreteria:mensile']).toBe(today.slice(0, 7))
    const ids = (content[SHEETS.deadlines.name] ?? []).map((row) => row[0])
    expect(ids).toContain(`MIS-O9-${today.slice(0, 7)}`)
    // Il calendario «Scadenze RAMI» nasce con un evento per ogni scadenza aperta, misura del mese compresa.
    expect(log.filter((line) => line.startsWith('calendario Scadenze RAMI.createAllDayEvent('))).toHaveLength(
      ids.length - 2,
    )
    expect(log).toContain(
      `evento «Quota annuale all'ente di normazione · segue: il tesoriere».setTag("scadenza", "SCA-0001")`,
    )
    expect(log).toContain(`evento «Quota annuale all'ente di normazione · segue: il tesoriere».addPopupReminder(10080)`)
    expect(log.some((line) => line.includes('SCA-0006'))).toBe(false)
  })
})

describe('il calendario in «Salute», nella notte (T11b)', () => {
  async function night(CalendarApp: unknown) {
    const { code } = await bundle('motore')
    const content = demoSheets(new Date())
    const properties: Record<string, string> = {
      CONTENT_SHEET_ID: 'foglio-contenuti',
      CF_ACCOUNT_ID: 'acc123',
      CF_KV_NAMESPACE_ID: 'ns456',
      CF_API_TOKEN: 'token-segreto',
    }
    const lines: string[] = []
    const context = {
      Date,
      JSON,
      console: { log: (line: string) => void lines.push(line) },
      SpreadsheetApp: { openById: () => fakeSpreadsheet(content), flush: () => undefined },
      CalendarApp,
      PropertiesService: fakeProperties(properties),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['closeUsage']) },
      // Cloudflare è giù: la chiusura dell'uso e le esportazioni si fermano, e l'esecuzione resta fallita.
      UrlFetchApp: { fetch: () => ({ getResponseCode: () => 503, getContentText: () => 'giù' }) },
      Utilities,
    }
    let failure = ''
    try {
      runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    } catch (error) {
      failure = String((error as Error).message)
    }
    const row = (content[SHEETS.health.name] ?? []).find((cells) => cells[0] === 'Calendario «Scadenze RAMI»')
    return { row, lines, failure }
  }

  it('allineato: la riga è a posto, coi conti, e la data del cambio', async () => {
    const log: string[] = []
    const { row, failure } = await night({
      getCalendarsByName: () => [
        recorder(log, 'calendario', { getEvents: [], createAllDayEvent: () => recorder(log, 'evento') }),
      ],
    })
    expect(row?.[1]).toBe('a posto')
    expect(row?.[2]).toEqual(expect.any(Date))
    expect(row?.[3]).toEqual(expect.any(Date))
    expect(String(row?.[4])).toMatch(/^Allineato alla scheda «Scadenze»: creati \d+, aggiornati 0, tolti 0\.$/)
    // Il calendario non c'entra con ciò che si è fermato.
    expect(failure).not.toContain('Calendar')
  })

  it('non allineato: la riga lo dice, e gli altri lavori della notte vanno avanti', async () => {
    const { row, lines, failure } = await night({
      getCalendarsByName: () => {
        throw new Error('Service invoked too many times for one day: calendar')
      },
    })
    expect(row?.[1]).toBe('da guardare')
    // Nella vm l'errore arriva col suo nome davanti, come nella riga del sito.
    expect(String(row?.[4])).toMatch(
      /^Non allineato alla scheda «Scadenze»: (?:Error: )?Service invoked too many times for one day: calendar\. Riprovo la notte dopo\.$/,
    )
    expect(lines.join('\n')).toMatch(
      /Calendario «Scadenze RAMI» non allineato: (?:Error: )?Service invoked too many times/,
    )
    // Com'era: il calendario non fa fallire l'esecuzione da solo.
    expect(failure).not.toContain('Service invoked')
  })
})

describe('la pulizia nel file unito (T8)', () => {
  const today = romeDate(new Date())
  const ago = (months: number) => new Date(`${monthsBefore(today, months)}T10:00:00Z`)
  const sheet = (spec: SheetSpec, ...rows: Record<string, unknown>[]) => [
    [...spec.columns],
    ...rows.map((cells) => spec.columns.map((name) => cells[name] ?? '')),
  ]

  async function night(enabled: string | undefined, without: readonly string[] = []) {
    const { code } = await bundle('motore')
    const log: string[] = []
    const content: Sheets = {
      ...demoSheets(new Date()),
      [SHEETS.updates.name]: sheet(
        SHEETS.updates,
        { 'id risposta': 'r-vecchia', ora: ago(25), 'chi sei': 'Ada' },
        { 'id risposta': 'r-nuova', ora: ago(23), 'chi sei': 'Bea' },
      ),
    }
    const soci: Sheets = {
      ...demoSociSheets(),
      [SOCI_SHEETS.dispatch.name]: sheet(
        SOCI_SHEETS.dispatch,
        { 'numero socio': 1, tipo: 'sollecito', 'mandato il': ago(25) },
        { 'numero socio': 2, tipo: 'sollecito', 'mandato il': ago(1) },
        { 'numero socio': 3, tipo: 'sollecito', 'mandato il': ago(26) },
        { 'numero socio': 4, tipo: 'sollecito', 'mandato il': ago(27) },
      ),
      // Se ne vanno tutte: Google vuole che resti almeno una riga non bloccata.
      [SOCI_SHEETS.accessLog.name]: sheet(SOCI_SHEETS.accessLog, { quando: ago(30), 'quali celle': 'B2' }),
    }
    // Le altre schede coi soli titoli, come le lasciano le preparazioni.
    for (const spec of Object.values(SHEETS)) content[spec.name] ??= [[...spec.columns]]
    for (const spec of Object.values(SOCI_SHEETS)) soci[spec.name] ??= [[...spec.columns]]
    const extras: Extras = {
      validations: {},
      formats: {},
      log,
      maxRows: (name) => (name === SOCI_SHEETS.accessLog.name ? 2 : 1000),
    }
    const answers: Record<string, { id: string; at: Date }[]> = {
      'modulo-cantieri': [
        { id: 'r-vecchia', at: ago(25) },
        { id: 'r-nuova', at: ago(23) },
      ],
      'modulo-incontri': [{ id: 'm-vecchia', at: ago(30) }],
      'modulo-impegni': [{ id: 'i-vecchia', at: ago(25) }],
    }
    const properties: Record<string, string> = {
      CONTENT_SHEET_ID: 'foglio-contenuti',
      SOCI_SHEET_ID: 'foglio-soci',
      UPDATE_FORM_ID: 'modulo-cantieri',
      MEETING_FORM_ID: 'modulo-incontri',
      COMMITMENT_FORM_ID: 'modulo-impegni',
      CF_ACCOUNT_ID: 'acc123',
      CF_KV_NAMESPACE_ID: 'ns456',
      CF_API_TOKEN: 'token-segreto',
      // Il libro soci di questo mese è già fatto: qui interessa la pulizia.
      'segreteria:mensile': today.slice(0, 7),
      ...(enabled === undefined ? {} : { CLEANUP_ENABLED: enabled }),
    }
    for (const name of without) delete properties[name]
    const lines: string[] = []
    let failure = ''
    const context = {
      Date,
      JSON,
      console: { log: (line: string) => void lines.push(line) },
      SpreadsheetApp: {
        openById: (id: string) => fakeSpreadsheet(id === 'foglio-contenuti' ? content : soci, extras),
        flush: () => void log.push('scrive'),
      },
      FormApp: {
        openById: (id: string) => ({
          getResponses: () =>
            (answers[id] ?? []).map((answer) => ({ getId: () => answer.id, getTimestamp: () => answer.at })),
          deleteResponse(response: string) {
            log.push(`${id}: via ${response}`)
            answers[id] = (answers[id] ?? []).filter((answer) => answer.id !== response)
          },
        }),
      },
      CalendarApp: { getCalendarsByName: () => [recorder(log, 'calendario', { getEvents: [] })] },
      PropertiesService: fakeProperties(properties),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['closeUsage']) },
      UrlFetchApp: { fetch: () => ({ getResponseCode: () => 503, getContentText: () => 'giù' }) },
      Utilities,
    }
    try {
      runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    } catch (error) {
      failure = String((error as Error).message)
    }
    const state = JSON.parse(properties[CLEANUP_STATE_KEY] ?? 'null') as Record<string, unknown>
    const column = (sheets: Sheets, spec: SheetSpec, name: string) =>
      (sheets[spec.name] ?? []).slice(1).map((row) => row[spec.columns.indexOf(name)])
    const calendar = log.some((line) => line.startsWith('calendario'))
    const work = log.filter((line) => !line.startsWith('calendario'))
    return { content, soci, log: work, lines, answers, state, column, failure, calendar, properties }
  }

  it('se un lavoro della notte si ferma, la pulizia e il calendario girano lo stesso, e l’errore esce alla fine', async () => {
    // Senza il token di Cloudflare si fermano la chiusura dell'uso, che è la prima, e le esportazioni, le ultime.
    const { soci, column, failure, calendar, lines } = await night('sì', ['CF_API_TOKEN'])
    expect(column(soci, SOCI_SHEETS.dispatch, 'numero socio')).toEqual([2])
    expect(calendar).toBe(true)
    // L'esecuzione resta fallita, così Google la segnala, e dice ciò che non è andato una volta sola.
    expect(failure).toContain('CF_API_TOKEN')
    expect(failure.match(/CF_API_TOKEN/g)).toHaveLength(1)
    expect(lines.join('\n')).toContain('CF_API_TOKEN')
  })

  it.each([undefined, '', 'no', 'true'])('con CLEANUP_ENABLED a %j conta e non tocca niente', async (enabled) => {
    const { soci, content, log, answers, state, column, lines } = await night(enabled)
    expect(column(soci, SOCI_SHEETS.dispatch, 'numero socio')).toEqual([1, 2, 3, 4])
    expect(column(content, SHEETS.updates, 'id risposta')).toEqual(['r-vecchia', 'r-nuova'])
    expect(answers['modulo-cantieri']).toHaveLength(2)
    expect(log.filter((line) => line.includes('via'))).toEqual([])
    expect(state).toMatchObject({ ranOn: today, applied: false, failed: [] })
    expect(state['counts']).toEqual(
      expect.arrayContaining([
        { name: '«Invii»', removed: 3, cleared: 0, responses: 0 },
        { name: 'Modulo «Aggiorna il cantiere»', removed: 0, cleared: 0, responses: 1 },
      ]),
    )
    expect(lines.join('\n')).toContain('Pulizia dei dati scaduti. È spenta: conta e non toglie niente.')
  })

  it.each(['sì', ' SI ', 'Sì'])(
    'con CLEANUP_ENABLED a %j toglie: prima la risposta dal Modulo, poi la riga',
    async (on) => {
      const { soci, content, log, answers, state, column } = await night(on)
      expect(column(soci, SOCI_SHEETS.dispatch, 'numero socio')).toEqual([2])
      expect(column(content, SHEETS.updates, 'id risposta')).toEqual(['r-nuova'])
      expect(answers['modulo-cantieri']?.map((answer) => answer.id)).toEqual(['r-nuova'])
      expect(answers['modulo-incontri']).toEqual([])
      expect(answers['modulo-impegni']).toEqual([])
      expect(state).toMatchObject({ ranOn: today, applied: true, failed: [], kept: [] })
      // Le righe contano da 1, coi blocchi dal basso; la scheda che si vuota riceve prima una riga in fondo.
      expect(log.filter((line) => /^(Invii|Aggiornamenti|Registro di Accessi|modulo-)/.test(line))).toEqual([
        'Invii: via 2 dalla 4',
        'Invii: via 1 dalla 2',
        'modulo-cantieri: via r-vecchia',
        'Aggiornamenti: via 1 dalla 2',
        'modulo-incontri: via m-vecchia',
        'modulo-impegni: via i-vecchia',
        'Registro di Accessi: riga nuova dopo la 2',
        'Registro di Accessi: via 1 dalla 2',
      ])
      // Dopo ogni cancellazione Google scrive, e un'altra volta prima di lasciare il lucchetto.
      expect(log.filter((line) => line === 'scrive').length).toBeGreaterThanOrEqual(5)
      expect(log[log.length - 1]).toBe('scrive')
    },
  )
})

describe('le esportazioni nel file unito (T8)', () => {
  const today = romeDate(new Date())
  type FakeFile = { name: string; content: string; type: string; trashed?: boolean }
  type FakeFolder = { name: string; trashed: boolean; shared: boolean; files: FakeFile[]; folders: FakeFolder[] }

  const iterator = <T>(items: readonly T[]) => {
    let at = 0
    return { hasNext: () => at < items.length, next: () => items[at++] as T }
  }
  /** Ciò che il motore ha messo nel cestino, e cosa succede a ogni file scritto. */
  let trashCalls: string[] = []
  let onFile = () => undefined as void
  /** Una cartella di Drive coi metodi che usa il motore; il cestino tiene ancora ciò che c'è dentro. */
  const driveFolder = (folder: FakeFolder): Record<string, unknown> => ({
    getId: () => `id-${folder.name}`,
    getName: () => folder.name,
    isTrashed: () => folder.trashed,
    getFolders: () => iterator(folder.folders.map(driveFolder)),
    getFiles: () =>
      iterator(folder.files.map((file) => ({ getName: () => file.name, isTrashed: () => file.trashed ?? false }))),
    createFolder(name: string) {
      const made: FakeFolder = { name, trashed: false, shared: true, files: [], folders: [] }
      folder.folders.push(made)
      return driveFolder(made)
    },
    createFile(name: string, content: string, type: string) {
      folder.files.push({ name, content, type })
      onFile()
    },
    setName(name: string) {
      folder.name = name
      return driveFolder(folder)
    },
    setShareableByEditors(shared: boolean) {
      folder.shared = shared
      return driveFolder(folder)
    },
    setTrashed(trashed: boolean) {
      folder.trashed = trashed
      trashCalls.push(folder.name)
    },
  })

  async function bench() {
    const { code } = await bundle('motore')
    trashCalls = []
    onFile = () => undefined
    const content = demoSheets(new Date())
    const bussola: FakeFolder = { name: 'Bussola', trashed: false, shared: true, files: [], folders: [] }
    const properties: Record<string, string> = {
      CONTENT_SHEET_ID: 'foglio-contenuti',
      SOCI_SHEET_ID: 'foglio-soci',
      CF_ACCOUNT_ID: 'acc123',
      CF_KV_NAMESPACE_ID: 'ns456',
      CF_API_TOKEN: 'token-segreto',
      'segreteria:mensile': today.slice(0, 7),
    }
    // Le due istantanee come le pubblica il giro; su KV ci sono anche l'elenco degli ingressi e le impronte dei link.
    const site = {
      version: 1,
      publishedAt: '2026-11-25T10:00:00.000Z',
      staleDays: 30,
      officeUrl: null,
      groups: [],
      meetings: [],
      links: [],
      deadlines: [],
      firstDay: [],
      commitments: [],
      projects: [],
      dues: null,
    }
    const reserved = {
      ...site,
      officePageUrl: null,
      people: [{ fingerprint: 'a'.repeat(64), memberNumber: '34', roles: ['rep'], groupId: 'GDL-orti' }],
      resolutions: [],
      issues: [],
      budget: { updatedOn: null, lines: [] },
      commitmentFormUrl: null,
    }
    const values: Record<string, unknown> = {
      'v1/sito.json': site,
      'v1/riservata.json': reserved,
      'v1/ingressi.json': { version: 1, members: [{ memberNumber: '1', until: '2027-03-31', linkVersion: 7 }] },
      'v1/link.json': { version: 1, links: [{ fingerprint: 'b'.repeat(64), memberNumber: '1' }] },
    }
    const reads: string[] = []
    const opened: string[] = []
    const lines: string[] = []
    const context = {
      Date,
      JSON,
      console: { log: (line: string) => void lines.push(line) },
      SpreadsheetApp: {
        openById: (id: string) => {
          opened.push(id)
          return fakeSpreadsheet(id === 'foglio-contenuti' ? content : demoSociSheets())
        },
        flush: () => undefined,
      },
      DriveApp: {
        getFileById: () => ({ getParents: () => iterator([driveFolder(bussola)]) }),
        getFolderById: (id: string) => {
          const found = bussola.folders.find((folder) => id === `id-${folder.name}`)
          if (!found) throw new Error(`Non trovo ${id}`)
          return driveFolder(found)
        },
      },
      CalendarApp: { getCalendarsByName: () => [recorder([], 'calendario', { getEvents: [] })] },
      PropertiesService: fakeProperties(properties),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['closeUsage']) },
      UrlFetchApp: {
        fetch: (url: string, params: { method: string }) => {
          const key = decodeURIComponent(/\/values\/([^?]+)/.exec(url)?.[1] ?? '')
          if (params.method === 'get' && key) {
            reads.push(key)
            return { getResponseCode: () => 200, getContentText: () => JSON.stringify(values[key]) }
          }
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ result: [], result_info: {} }) }
        },
      },
      Utilities,
    }
    const night = () => runInNewContext(`${code}\ncloseUsage({ triggerUid: 'uid-closeUsage' })`, context)
    const health = () =>
      (content[SHEETS.health.name] ?? []).find((row) => row[0] === 'Esportazioni del mese (cartella nel Drive)')
    return { night, bussola, properties, reads, lines, health }
  }

  it('la notte scrive la cartella del mese dentro «Bussola», legge da KV le due istantanee e lo dice in «Salute»', async () => {
    const { night, bussola, properties, reads, lines, health } = await bench()
    night()
    expect(bussola.folders.map((folder) => folder.name)).toEqual(['Esportazioni'])
    expect(properties['ESPORTAZIONI_FOLDER_ID']).toBe('id-Esportazioni')
    const [root] = bussola.folders
    expect(root?.folders.map((folder) => [folder.name, folder.shared])).toEqual([[today, false]])
    const files = root?.folders[0]?.files ?? []
    expect(files.map((file) => file.name)).toEqual(
      expect.arrayContaining(['GdL.csv', 'Cantieri.csv', 'sito.json', 'riservata.json', 'CAN-0001.md', 'LEGGIMI.md']),
    )
    expect(files.find((file) => file.name === 'GdL.csv')?.type).toBe('text/csv')
    expect(reads).toEqual(['v1/sito.json', 'v1/riservata.json'])
    const all = files.map((file) => file.content).join('\n')
    for (const secret of ['a'.repeat(64), 'b'.repeat(64), 'linkVersion', 'Esposito', 'Abate'])
      expect(all).not.toContain(secret)
    expect(health()?.[1]).toBe('a posto')
    expect(lines.join('\n')).toContain(`${files.length} file.`)

    // La notte dopo: niente di nuovo, e il Drive non si apre.
    const before = files.length
    reads.length = 0
    night()
    expect(reads).toEqual([])
    expect(root?.folders).toHaveLength(1)
    expect(root?.folders[0]?.files).toHaveLength(before)

    // Il mese dopo, con due più vecchie: nel cestino va la più vecchia, e il motore non la ritrova più.
    if (root) root.folders.unshift({ name: '2026-01-01', trashed: true, shared: false, files: [], folders: [] })
    const saved = JSON.parse(properties['bussola:esportazioni'] ?? '{}') as Record<string, unknown>
    properties['bussola:esportazioni'] = JSON.stringify({ ...saved, trashOn: today })
    if (root) root.folders.push({ name: '2025-12-01', trashed: false, shared: false, files: [], folders: [] })
    night()
    expect(root?.folders.map((folder) => [folder.name, folder.trashed])).toEqual([
      ['2026-01-01', true],
      [today, false],
      ['2025-12-01', true],
    ])
    expect(trashCalls, 'ciò che è già nel cestino non si ributta').toEqual(['2025-12-01'])

    // «Esportazioni» buttata a mano: il motore non ci scrive dentro, e «Salute» dice di rimetterla a posto.
    if (root) root.trashed = true
    properties['bussola:esportazioni'] = JSON.stringify({ ...saved, month: '2026-01' })
    night()
    expect(root?.folders.flatMap((folder) => folder.files)).toHaveLength(before)
    expect(health()?.[1]).toBe('da guardare')
    expect(String(health()?.[4])).toContain('La cartella «Esportazioni» è nel cestino di Drive')
  })

  it('dopo 5 minuti di lavoro della notte si ferma, e la notte dopo finisce la stessa cartella', async () => {
    const { night, bussola, health } = await bench()
    // L'orologio va avanti di un minuto a ogni file: il sesto non si scrive più.
    const realNow = Date.now.bind(Date)
    let late = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + late)
    onFile = () => void (late += 60_000)
    try {
      night()
    } finally {
      clock.mockRestore()
    }
    const [root] = bussola.folders
    expect(root?.folders.map((folder) => [folder.name, folder.files.length])).toEqual([[`${today} (in corso)`, 5]])
    expect(health()?.[1]).toBe('da guardare')
    expect(String(health()?.[4])).toMatch(/^Quella di questo mese è a 5 file su \d+: riprende la notte dopo\.$/)
    // Un file buttato a mano nel frattempo si riscrive.
    for (const file of root?.folders[0]?.files ?? []) file.trashed = file.name === 'GdL.csv'
    night()
    expect(root?.folders.map((folder) => folder.name)).toEqual([today])
    const names = (root?.folders[0]?.files ?? []).flatMap((file) => (file.trashed ? [] : [file.name]))
    expect(names).toContain('GdL.csv')
    expect(new Set(names).size, 'nessun file due volte').toBe(names.length)
    expect(names.length).toBeGreaterThan(20)
    expect(health()?.[1]).toBe('a posto')
  })
})

/** La domanda del link di Meet (rammendo del 6/12/2026). */
const MEET_QUESTION = (() => {
  const question = MEETING_FORM.questions.find((candidate) => candidate.field === 'meet')
  if (!question) throw new Error('Il Modulo «Prossimo incontro» non ha la domanda del link.')
  return question
})()

/** Gli id che Google dà ai Moduli creati dalla preparazione finta. */
const FORM_IDS: Record<string, string> = {
  [MEETING_FORM.title]: 'modulo-incontri',
  [COMMITMENT_FORM.title]: 'modulo-impegni',
}

describe('la preparazione nel file unito', () => {
  async function setup(
    sheets: Sheets,
    properties: Record<string, string>,
    triggers: string[] = [],
    extras: Extras = { validations: {}, formats: {} },
    formDescription: string = UPDATE_FORM.description,
    /** I titoli delle domande del Modulo «Proponi un impegno» che c'è già: di partenza, tutti. */
    commitmentTitles: readonly string[] = COMMITMENT_FORM.questions.map((question) => question.title),
    /** Il messaggio finale del Modulo «Aggiorna il cantiere» che c'è già: di partenza, quello di oggi. */
    formConfirmation: string = UPDATE_FORM.confirmation,
    /**
     * Il Modulo «Prossimo incontro» che c'è già (rammendo del 6/12/2026): il messaggio finale, l'aiuto della domanda del
     * link e, se c'è, l'errore che Google dà al controllo, o quello che dà quando la domanda non è più di testo. Di
     * partenza, quelli di oggi e nessun errore.
     */
    meeting: { confirmation?: string; linkHelp?: string; refuse?: string; notText?: string } = {},
  ) {
    const { code } = await bundle('motore')
    const log: string[] = []
    const titles = (id: string) =>
      id === 'modulo-incontri'
        ? MEETING_FORM.questions.map((question) => question.title)
        : id === 'modulo-impegni'
          ? commitmentTitles
          : UPDATE_FORM.questions.map((question) => question.title)
    // Una domanda del Modulo che c'è già, come la vede la preparazione quando la apre come testo.
    const textItem = (id: string, title: string) =>
      recorder(log, `domanda «${title}»`, {
        getHelpText:
          id === 'modulo-incontri' && title === MEET_QUESTION.title ? (meeting.linkHelp ?? MEET_QUESTION.help) : '',
        ...(meeting.refuse
          ? {
              setValidation: () => {
                throw new Error(meeting.refuse)
              },
            }
          : {}),
      })
    const context = {
      Date,
      // L'errore che Google dà al controllo (rammendo del 6/12/2026) nasce qui: col suo `Error` il file unito lo
      // riconosce, come in Apps Script.
      Error,
      // Le righe che la preparazione dice a chi la lancia dall'editor.
      console: { log: (line: string) => void log.push(`console: ${line}`) },
      SpreadsheetApp: {
        openById: () => fakeSpreadsheet(sheets, extras),
        // La regola è l'elenco dei valori ammessi.
        newDataValidation: () => ({ requireValueInList: (values: string[]) => ({ build: () => values }) }),
      },
      FormApp: {
        create: (title: string) =>
          recorder(log, `modulo «${title}»`, {
            getId: FORM_IDS[title] ?? 'modulo-nuovo',
          }),
        // «Prossimo incontro» e «Proponi un impegno» hanno già la loro descrizione; quella dell'altro la dà la prova.
        openById: (id: string) =>
          recorder(log, `modulo ${id}`, {
            getDescription:
              id === 'modulo-incontri'
                ? MEETING_FORM.description
                : id === 'modulo-impegni'
                  ? COMMITMENT_FORM.description
                  : formDescription,
            getConfirmationMessage:
              id === 'modulo-incontri'
                ? (meeting.confirmation ?? MEETING_FORM.confirmation)
                : id === 'modulo-impegni'
                  ? COMMITMENT_FORM.confirmation
                  : formConfirmation,
            getItems: () =>
              titles(id).map((title) => ({
                getTitle: () => title,
                asTextItem: () => {
                  // La domanda del link cambiata a mano in un altro tipo: Google non la apre come testo.
                  if (meeting.notText && id === 'modulo-incontri' && title === MEET_QUESTION.title)
                    throw new Error(meeting.notText)
                  return textItem(id, title)
                },
              })),
          }),
        // La convalida è la regola che chiede, col messaggio se c'è: «una mail», o «messaggio …; contiene …».
        createTextValidation: () => {
          const rule: string[] = []
          const builder = {
            setHelpText: (text: string) => (rule.push(`messaggio ${text}`), builder),
            requireTextContainsPattern: (pattern: string) => (rule.push(`contiene ${pattern}`), builder),
            requireTextIsEmail: () => (rule.push('una mail'), builder),
            build: () => rule.join('; '),
          }
          return builder
        },
      },
      DriveApp: {
        getFileById: (id: string) =>
          recorder(log, `file ${id}`, { getParents: () => ({ next: () => 'cartella Bussola' }) }),
      },
      ScriptApp: {
        getProjectTriggers: () => fakeTriggers(triggers),
        newTrigger: (name: string) => recorder(log, `trigger ${name}`),
      },
      PropertiesService: fakeProperties(properties),
      Session: fakeSession(),
      Utilities,
    }
    runInNewContext(`${code}\nsetupBussola()`, context)
    return log
  }

  it('crea le schede che mancano, con le intestazioni', async () => {
    const sheets: Sheets = {}
    await setup(sheets, { CONTENT_SHEET_ID: 'foglio' })
    for (const spec of Object.values(SHEETS)) expect(sheets[spec.name]?.[0]).toEqual([...spec.columns])
    expect(sheets[SHEETS.settings.name]?.slice(1)).toEqual([
      ['giorni per fermo', 30],
      ['link della segreteria', ''],
      ['compenso visibile ai soci', 'no'],
      ['giorni di preavviso', 25],
    ])
  })

  it('crea «Controlli a mano» con le quattro righe da scrivere, in celle di testo (T11b)', async () => {
    const sheets: Sheets = {}
    const extras: Extras = { validations: {}, formats: {} }
    await setup(sheets, { CONTENT_SHEET_ID: 'foglio' }, [], extras)
    expect(sheets[SHEETS.manualChecks.name]).toEqual([
      ['controllo', 'quanto', 'giorno peggiore', 'fatto il'],
      ...MANUAL_LIMITS.map(({ label }) => [label, '', '', '']),
    ])
    expect(extras.formats[`${SHEETS.manualChecks.name}!R2C1`]).toBe('@')
    // Rilanciata, non aggiunge righe.
    await setup(sheets, { CONTENT_SHEET_ID: 'foglio' }, [], extras)
    expect(sheets[SHEETS.manualChecks.name]).toHaveLength(5)
  })

  it('non tocca le schede che ci sono già', async () => {
    // Le schede che scrive la porta (T10) i dati inventati non le hanno: qui ci sono, vuote.
    const sheets: Sheets = {
      ...demoSheets(new Date()),
      [SHEETS.applications.name]: [[...SHEETS.applications.columns]],
      [SHEETS.joinRequests.name]: [[...SHEETS.joinRequests.columns]],
    }
    const before = JSON.stringify(sheets)
    await setup(sheets, { CONTENT_SHEET_ID: 'foglio', UPDATE_FORM_ID: 'modulo' }, [
      'everyTenMinutes',
      'onUpdateFormSubmit',
    ])
    expect(JSON.stringify(sheets)).toBe(before)
  })

  it('a un Foglio di prima aggiunge in fondo le colonne e le voci nate dopo, una volta sola', async () => {
    const sheets = demoSheets(new Date())
    const groups = sheets[SHEETS.groups.name] ?? []
    const open = SHEETS.groups.columns.indexOf('chat aperta ai soci')
    sheets[SHEETS.groups.name] = groups.map((row) => row.filter((_, i) => i !== open))
    sheets[SHEETS.settings.name] = [
      ['voce', 'valore'],
      ['giorni per fermo', 20],
    ]
    const before = JSON.stringify(sheets[SHEETS.groups.name]?.slice(1))
    const extras: Extras = { validations: {}, formats: {} }
    const properties = { CONTENT_SHEET_ID: 'foglio', UPDATE_FORM_ID: 'modulo', MEETING_FORM_ID: 'modulo-incontri' }
    await setup(sheets, properties, [], extras)
    const header = sheets[SHEETS.groups.name]?.[0] ?? []
    expect(header.at(-1)).toBe('chat aperta ai soci')
    expect(extras.validations).toEqual({ [`GdL!C${header.length}`]: ['sì', 'no'] })
    // Le righe dei gruppi non cambiano: la colonna nuova è vuota, cioè chiusa.
    expect(JSON.stringify(sheets[SHEETS.groups.name]?.slice(1))).toBe(before)
    expect(sheets[SHEETS.settings.name]).toEqual([
      ['voce', 'valore'],
      ['giorni per fermo', 20],
      ['link della segreteria', ''],
      ['compenso visibile ai soci', 'no'],
      ['giorni di preavviso', 25],
    ])
    const again = JSON.stringify(sheets)
    await setup(sheets, properties)
    expect(JSON.stringify(sheets)).toBe(again)
  })

  it('la scheda «Misure» nasce con dieci righe, «chi conta» e la formula in «variazione»', async () => {
    const sheets: Sheets = {}
    const extras: Extras = { validations: {}, formats: {} }
    await setup(sheets, { CONTENT_SHEET_ID: 'foglio' }, [], extras)
    const [header, ...rows] = sheets[SHEETS.measures.name] ?? []
    expect(header).toEqual(['obiettivo', 'quando', 'prima', 'dopo', 'variazione', 'chi conta', 'nota'])
    expect(rows).toHaveLength(10)
    expect(rows.map((row) => row[0])).toEqual(MEASURES.map((measure) => measure.objective))
    expect(rows.map((row) => row[2])).toEqual(MEASURES.map((measure) => measure.before))
    for (const row of rows) expect(['chi cura la Bussola', 'il segretario']).toContain(row[5])
    expect(rows[0]?.[4]).toBe('=IF(AND(ISNUMBER(R[0]C[-2]),ISNUMBER(R[0]C[-1])),R[0]C[-1]-R[0]C[-2],"")')
    expect(rows[1]?.[4]).toBe(
      '=IF(AND(ISNUMBER(R[0]C[-2]),ISNUMBER(R[0]C[-1]),R[0]C[-2]<>0),(R[0]C[-1]-R[0]C[-2])/R[0]C[-2],"")',
    )
    // Le altre celle con un formato sono quelle di testo dei controlli a mano (T11b).
    expect(extras.formats).toEqual({ 'Misure!R3C5': '0%', 'Controlli a mano!R2C1': '@' })
  })

  it('una scheda «Misure» che c’è già resta com’è', async () => {
    const sheets: Sheets = { [SHEETS.measures.name]: [[...SHEETS.measures.columns], ['O1 · scritta a mano', '', 3]] }
    const before = JSON.stringify(sheets[SHEETS.measures.name])
    await setup(sheets, { CONTENT_SHEET_ID: 'foglio' })
    expect(JSON.stringify(sheets[SHEETS.measures.name])).toBe(before)
  })

  it('mette le convalide nelle colonne a scelta delle schede nuove', async () => {
    const extras: Extras = { validations: {}, formats: {} }
    await setup({}, { CONTENT_SHEET_ID: 'foglio' }, [], extras)
    expect(extras.validations).toEqual({
      'GdL!C7': ['sì', 'no'],
      'Cantieri!C4': ['avvio', 'in corso', 'in revisione', 'in chiusura', 'chiuso'],
      'Scadenze!C3': ['bando', 'adempimento', 'fiscale', 'evento', 'Assemblea', 'misura'],
      'Scadenze!C8': ['sì', 'no'],
      'Delibere!C3': ['Direttivo', 'Coordinamento', 'Assemblea'],
      'Questioni!C5': ['aperta', 'chiusa'],
      'Incontri!C4': ['sì', 'no'],
      'Link!C3': ['tutti', 'soci', 'partecipanti del GdL', 'Coordinamento'],
      'Impegni!C8': ['continuativo', 'a progetto'],
      'Impegni!C11': ['volontario', 'rimborso spese', 'compenso'],
      'Impegni!C13': ['sì', 'no'],
      'Impegni!C23': [
        'da scrivere',
        'proposto',
        'approvato dal Coordinamento',
        'aperto',
        'preso',
        'in corso',
        'consegnato',
        'chiuso',
        'respinto',
      ],
      'Impegni!C24': ['completato', 'revocato', 'ritirato'],
    })
  })

  it('crea il Modulo con le sue domande, senza chiedere l’accesso a Google, e lo mette accanto al Foglio', async () => {
    const properties: Record<string, string> = { CONTENT_SHEET_ID: 'foglio' }
    const log = await setup({}, properties)
    const form = log.filter((line) => line.startsWith('modulo «Aggiorna il cantiere»'))
    for (const question of UPDATE_FORM.questions)
      expect(form).toContain(`modulo «Aggiorna il cantiere».setTitle(${JSON.stringify(question.title)})`)
    expect(form).toContain('modulo «Aggiorna il cantiere».setRequireLogin(false)')
    expect(form).toContain(
      `modulo «Aggiorna il cantiere».setConfirmationMessage(${JSON.stringify(UPDATE_FORM.confirmation)})`,
    )
    expect(log).toContain('file modulo-nuovo.moveTo("cartella Bussola")')
    expect(properties.UPDATE_FORM_ID).toBe('modulo-nuovo')
  })

  it('crea il Modulo «Prossimo incontro»: giorno, ora, link di Meet e se è visibile ai soci', async () => {
    const properties: Record<string, string> = { CONTENT_SHEET_ID: 'foglio' }
    const log = await setup({}, properties)
    const form = log.filter((line) => line.startsWith('modulo «Prossimo incontro»'))
    for (const question of MEETING_FORM.questions)
      expect(form).toContain(`modulo «Prossimo incontro».setTitle(${JSON.stringify(question.title)})`)
    expect(form).toContain('modulo «Prossimo incontro».addTimeItem()')
    expect(form).toContain('modulo «Prossimo incontro».setChoiceValues(["Sì","No"])')
    expect(form).toContain('modulo «Prossimo incontro».setRequireLogin(false)')
    expect(log).toContain('file modulo-incontri.moveTo("cartella Bussola")')
    expect(properties.MEETING_FORM_ID).toBe('modulo-incontri')
  })

  describe('la domanda del link di Meet e il messaggio finale (rammendo del 6/12/2026)', () => {
    const check = () => `messaggio ${MEET_LINK_MESSAGE}; contiene ${MEET_LINK_PATTERN}`
    const properties = () => ({ CONTENT_SHEET_ID: 'foglio', MEETING_FORM_ID: 'modulo-incontri' })
    // L'aiuto e il messaggio finale del Modulo vero, creato prima del rammendo.
    const oldHelp = 'Comincia con https://meet.google.com/'
    const oldConfirmation = `Grazie! L’incontro è arrivato. Sulla Bussola lo vedrai entro 10 minuti.\n\nTorna alla Bussola: ${BUSSOLA_URL}`

    it('crea il Modulo «Prossimo incontro» con l’aiuto nuovo e il controllo sul link, col suo messaggio', async () => {
      const log = await setup({}, { CONTENT_SHEET_ID: 'foglio' })
      const form = log.filter((line) => line.startsWith('modulo «Prossimo incontro»'))
      const title = `modulo «Prossimo incontro».setTitle(${JSON.stringify(MEET_QUESTION.title)})`
      const at = form.indexOf(title)
      expect(form.slice(at - 2, at + 3)).toEqual([
        'modulo «Prossimo incontro».addTextItem()',
        `modulo «Prossimo incontro».setValidation(${JSON.stringify(check())})`,
        title,
        `modulo «Prossimo incontro».setHelpText(${JSON.stringify(MEET_QUESTION.help)})`,
        'modulo «Prossimo incontro».setRequired(true)',
      ])
      expect(form.filter((line) => line.includes('setValidation'))).toHaveLength(1)
      expect(form).toContain(
        `modulo «Prossimo incontro».setConfirmationMessage(${JSON.stringify(MEETING_FORM.confirmation)})`,
      )
    })

    it('al Modulo che c’è già mette il controllo e l’aiuto nuovo una volta sola, e lo dice', async () => {
      const shared = properties()
      const log = await setup({}, shared, [], undefined, undefined, undefined, undefined, { linkHelp: oldHelp })
      expect(log.filter((line) => line.startsWith('domanda «Il link di Meet».set'))).toEqual([
        `domanda «Il link di Meet».setValidation(${JSON.stringify(check())})`,
        `domanda «Il link di Meet».setHelpText(${JSON.stringify(MEET_QUESTION.help)})`,
      ])
      expect(log).toContain(
        'console: Nel Modulo «Prossimo incontro» la domanda «Il link di Meet» ha l’aiuto nuovo e il controllo del link.',
      )
      // Le altre domande non si aprono: solo quella col controllo.
      expect(
        log.filter((line) => line.startsWith('domanda «') && !line.startsWith('domanda «Il link di Meet»')),
      ).toEqual([])
      // Rilanciata, con l'aiuto già nuovo, guarda la domanda e non la cambia.
      const again = await setup({}, shared)
      expect(again.filter((line) => line.startsWith('domanda «'))).toEqual(['domanda «Il link di Meet».getHelpText()'])
      expect(again.filter((line) => line.includes('controllo del link'))).toEqual([])
    })

    it('se Google rifiuta il controllo lo dice, lascia l’aiuto di prima e la preparazione va avanti', async () => {
      const log = await setup({}, properties(), [], undefined, undefined, undefined, undefined, {
        linkHelp: oldHelp,
        refuse: 'Espressione regolare non valida',
      })
      expect(log).toContain(
        'console: Nel Modulo «Prossimo incontro» la domanda «Il link di Meet» non si è aggiornata ' +
          '(Espressione regolare non valida): aiuto e controllo del link si rimettono alla prossima preparazione, da ' +
          'rilanciare dopo aver guardato l’errore. Il resto della preparazione va avanti.',
      )
      expect(log.filter((line) => line.startsWith('domanda «Il link di Meet».setHelpText'))).toEqual([])
      expect(log).toContain('trigger onMeetingFormSubmit.forForm("modulo-incontri")')
      expect(log).toContain('trigger closeUsage.atHour(1)')
    })

    // Revisione del 6/12/2026: anche l'errore di Google nell'aprire la domanda come testo non ferma la preparazione.
    it('se la domanda del link non è più di testo lo dice, non la tocca e la preparazione va avanti', async () => {
      const log = await setup({}, properties(), [], undefined, undefined, undefined, undefined, {
        linkHelp: oldHelp,
        notText: 'La domanda non è di testo',
      })
      expect(log).toContain(
        'console: Nel Modulo «Prossimo incontro» la domanda «Il link di Meet» non si è aggiornata ' +
          '(La domanda non è di testo): aiuto e controllo del link si rimettono alla prossima preparazione, da ' +
          'rilanciare dopo aver guardato l’errore. Il resto della preparazione va avanti.',
      )
      expect(log.filter((line) => line.startsWith('domanda «Il link di Meet»'))).toEqual([])
      expect(log).toContain('trigger onMeetingFormSubmit.forForm("modulo-incontri")')
      expect(log).toContain('trigger closeUsage.atHour(1)')
    })

    it('al Modulo che c’è già rimette il messaggio finale che non promette, e lo dice', async () => {
      const shared = properties()
      const log = await setup({}, shared, [], undefined, undefined, undefined, undefined, {
        confirmation: oldConfirmation,
      })
      expect(log).toContain(
        `modulo modulo-incontri.setConfirmationMessage(${JSON.stringify(MEETING_FORM.confirmation)})`,
      )
      expect(log).toContain('console: Messaggio finale del Modulo «Prossimo incontro» aggiornato.')
      const again = await setup({}, shared)
      expect(again.filter((line) => line.startsWith('modulo modulo-incontri.setConfirmationMessage'))).toEqual([])
    })
  })

  it('crea il Modulo «Proponi un impegno»: la riga da un elenco, i sette blocchi con un aiuto sotto ognuno', async () => {
    const properties: Record<string, string> = { CONTENT_SHEET_ID: 'foglio' }
    const log = await setup({}, properties)
    const form = log.filter((line) => line.startsWith('modulo «Proponi un impegno»'))
    // Ogni domanda, sul Modulo creato: il titolo, l'aiuto sotto, e se è obbligatoria, nelle tre chiamate in fila.
    for (const question of COMMITMENT_FORM.questions) {
      const title = `modulo «Proponi un impegno».setTitle(${JSON.stringify(question.title)})`
      const at = form.indexOf(title)
      expect(form.slice(at, at + 3), question.title).toEqual([
        title,
        `modulo «Proponi un impegno».setHelpText(${JSON.stringify(question.help)})`,
        `modulo «Proponi un impegno».setRequired(${JSON.stringify(question.required)})`,
      ])
    }
    expect(form).toContain('modulo «Proponi un impegno».addListItem()')
    expect(form).toContain(`modulo «Proponi un impegno».setChoiceValues(${JSON.stringify([NO_COMMITMENT_ROW])})`)
    expect(form).toContain('modulo «Proponi un impegno».setChoiceValues(["Continuativo","A progetto"])')
    // La mail di chi propone: Google la accetta solo se è una mail.
    expect(form).toContain('modulo «Proponi un impegno».setValidation("una mail")')
    expect(form).toContain('modulo «Proponi un impegno».setRequireLogin(false)')
    expect(log).toContain('file modulo-impegni.moveTo("cartella Bussola")')
    expect(properties.COMMITMENT_FORM_ID).toBe('modulo-impegni')
  })

  it('a un Modulo che c’è già rimette la descrizione, col link all’informativa', async () => {
    const properties = { CONTENT_SHEET_ID: 'foglio', UPDATE_FORM_ID: 'modulo' }
    const log = await setup({}, properties, [], undefined, 'Ci vuole un minuto.')
    expect(log).toContain(`modulo modulo.setDescription(${JSON.stringify(UPDATE_FORM.description)})`)
    const again = await setup({}, properties)
    expect(again.filter((line) => line.includes('setDescription'))).toEqual([])
  })

  // I Moduli creati il 13/11/2026 riportano al sito definitivo, vuoto fino alla consegna: rilanciata, la preparazione
  // rimette il messaggio finale di oggi, e alla consegna rimetterà quello con l'indirizzo definitivo.
  it('a un Modulo che c’è già rimette il messaggio finale, se è cambiato, e lo dice', async () => {
    const properties = { CONTENT_SHEET_ID: 'foglio', UPDATE_FORM_ID: 'modulo' }
    const old = UPDATE_FORM.confirmation.replace(BUSSOLA_URL, 'https://rami-bussola.pages.dev')
    expect(old).not.toBe(UPDATE_FORM.confirmation)
    const log = await setup({}, properties, [], undefined, UPDATE_FORM.description, undefined, old)
    expect(log).toContain(`modulo modulo.setConfirmationMessage(${JSON.stringify(UPDATE_FORM.confirmation)})`)
    expect(log).toContain('console: Messaggio finale del Modulo «Aggiorna il cantiere» aggiornato.')
    const again = await setup({}, properties)
    expect(again.filter((line) => line.includes('setConfirmationMessage'))).toEqual([])
    expect(again.filter((line) => line.includes('Messaggio finale'))).toEqual([])
  })

  it('a un Modulo nato prima delle domande su chi propone, dice quali aggiungere a mano, coi titoli', async () => {
    const properties = { CONTENT_SHEET_ID: 'foglio', COMMITMENT_FORM_ID: 'modulo-impegni' }
    const before = COMMITMENT_FORM.questions
      .filter((question) => !['proposerFirstName', 'proposerLastName', 'proposerEmail'].includes(question.field))
      .map((question) => question.title)
    const log = await setup({}, properties, [], undefined, UPDATE_FORM.description, before)
    expect(log).toContain(
      'console: Il Modulo «Proponi un impegno» non ha le domande «Chi lo propone? Il tuo nome», «Il tuo cognome», ' +
        '«La tua mail»: aggiungile a mano, con questi titoli, perché il motore legge le risposte dal titolo.',
    )
    const again = await setup({}, properties)
    expect(again.filter((line) => line.includes('non ha le domande'))).toEqual([])
  })

  it('accende i trigger, una volta sola', async () => {
    const log = await setup({}, { CONTENT_SHEET_ID: 'foglio' })
    expect(log).toContain('trigger everyTenMinutes.everyMinutes(10)')
    expect(log).toContain('trigger onUpdateFormSubmit.forForm("modulo-nuovo")')
    expect(log).toContain('trigger onUpdateFormSubmit.onFormSubmit()')
    expect(log).toContain('trigger onMeetingFormSubmit.forForm("modulo-incontri")')
    expect(log).toContain('trigger onMeetingFormSubmit.onFormSubmit()')
    expect(log).toContain('trigger onCommitmentFormSubmit.forForm("modulo-impegni")')
    expect(log).toContain('trigger onCommitmentFormSubmit.onFormSubmit()')
    expect(log).toContain('trigger onContentEdit.forSpreadsheet("foglio")')
    expect(log).toContain('trigger onContentEdit.onEdit()')
    expect(log).toContain('trigger closeUsage.everyDays(1)')
    expect(log).toContain('trigger closeUsage.atHour(1)')
    const again = await setup(
      {},
      {
        CONTENT_SHEET_ID: 'foglio',
        UPDATE_FORM_ID: 'modulo',
        MEETING_FORM_ID: 'modulo-incontri',
        COMMITMENT_FORM_ID: 'modulo-impegni',
      },
      [
        'everyTenMinutes',
        'onUpdateFormSubmit',
        'onMeetingFormSubmit',
        'onCommitmentFormSubmit',
        'onContentEdit',
        'closeUsage',
      ],
    )
    expect(again.filter((line) => line.startsWith('trigger'))).toEqual([])
  })
})

describe('la segreteria nel file unito', () => {
  const mails: unknown[] = []

  /** I servizi della pagina della segreteria: niente UrlFetchApp, così chi toccasse KV cadrebbe. */
  async function office(
    email: string,
    call: string,
    sheets = demoSociSheets(),
    quota = 1500,
    moreProperties: Record<string, string> = {},
  ) {
    const { code } = await bundle('motore')
    mails.length = 0
    let locked = 0
    const context = {
      Date,
      JSON,
      console: { log: () => undefined },
      SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets), flush: () => undefined },
      PropertiesService: fakeProperties({ SOCI_SHEET_ID: 'foglio-soci', ...moreProperties }),
      Session: { getActiveUser: () => ({ getEmail: () => email }) },
      MailApp: { sendEmail: (mail: unknown) => void mails.push(mail), getRemainingDailyQuota: () => quota },
      LockService: {
        getScriptLock: () => ({ tryLock: () => (locked++, true), releaseLock: () => undefined }),
      },
      Utilities,
    }
    const result = runInNewContext(`${code}\nJSON.stringify(${call})`, context) as string
    return { result: JSON.parse(result), sheets, locked }
  }

  // T9: la chiave di un link sono le prime 32 cifre dello SHA-256 di due UUID senza trattini; quello finto è fisso.
  const uuid = Utilities.getUuid().replace(/-/g, '')
  const linkKey = createHash('sha256')
    .update(uuid + uuid, 'utf8')
    .digest('hex')
    .slice(0, 32)
  const linkPrint = createHash('sha256').update(linkKey, 'utf8').digest('hex')
  const linkInput = (memberNumber: string) => JSON.stringify({ person: DEMO_OFFICE.treasurer, memberNumber })

  const payment: PaymentInput = {
    requestKey: 'schermo-vm',
    person: DEMO_OFFICE.treasurer,
    memberNumber: '18',
    amount: '30',
    method: 'transfer',
    date: '2026-10-01',
    reference: '4242',
    collectedBy: '',
    note: '',
    notADuplicate: false,
  }

  it('l’apertura in «Scrivi ai soci» la accende OPENING_ENABLED a «sì», scritto anche «si», «Sì» o «SI»', async () => {
    const opening = async (value?: string) => {
      const properties: Record<string, string> = value === undefined ? {} : { OPENING_ENABLED: value }
      const { result } = await office(
        DEMO_SHARED_ACCOUNT,
        `officeOpen(${JSON.stringify(DEMO_OFFICE.treasurer)})`,
        undefined,
        1500,
        properties,
      )
      return result.view.write.openingEnabled
    }
    for (const value of ['sì', ' si ', 'Sì', 'SI']) expect(await opening(value), value).toBe(true)
    for (const value of [undefined, '', 'no', 'x', 'forse']) expect(await opening(value), String(value)).toBe(false)
  })

  it('«Oggi» dice se la pulizia è accesa con la stessa proprietà che la accende, CLEANUP_ENABLED', async () => {
    const cleanup = async (value?: string) => {
      const properties: Record<string, string> = value === undefined ? {} : { CLEANUP_ENABLED: value }
      const { result } = await office(
        DEMO_SHARED_ACCOUNT,
        `officeOpen(${JSON.stringify(DEMO_OFFICE.treasurer)})`,
        undefined,
        1500,
        properties,
      )
      return result.view.dashboard.cleanup.text as string
    }
    for (const value of ['sì', ' si ', 'Sì', 'SI']) expect(await cleanup(value), value).toMatch(/^È accesa\./)
    for (const value of [undefined, '', 'no', 'true'])
      expect(await cleanup(value), String(value)).toMatch(/^È spenta: conta e non toglie niente\./)
  })

  it('doGet serve la pagina della segreteria, col titolo e la riga viewport', async () => {
    const { code } = await bundle('motore')
    const log: string[] = []
    const HtmlService = {
      createHtmlOutput: (html: string) => recorder(log, html === officePageHtml() ? 'la pagina' : 'un’altra pagina'),
    }
    runInNewContext(`${code}\ndoGet()`, { HtmlService })
    expect(log).toEqual([
      'la pagina.setTitle("Segreteria · Bussola")',
      'la pagina.addMetaTag("viewport", "width=device-width, initial-scale=1, viewport-fit=cover")',
    ])
  })

  it('apre la pagina solo a chi è in «Accessi»', async () => {
    expect((await office('curioso@example.org', 'officeOpen("")')).result).toEqual({
      kind: 'noAccess',
      email: 'curioso@example.org',
    })
    expect((await office(DEMO_SHARED_ACCOUNT, 'officeOpen()')).result).toEqual({
      kind: 'whoAreYou',
      names: [DEMO_OFFICE.partTime, DEMO_OFFICE.treasurer],
    })
    const { result } = await office(DEMO_EMAILS.office, 'officeOpen()')
    expect(result).toMatchObject({ kind: 'ok', view: { person: DEMO_OFFICE.secretary, isSecretary: true } })
    expect(result.view.members).toHaveLength(20)
  })

  it('registra un pagamento senza KV, dentro il lucchetto, e manda la mail', async () => {
    // Il giorno dei soci di esempio: Santoro è da rinnovare, e la quota del 2026 lo mette in regola.
    const { result, sheets, locked } = await frozenAt(DEMO_SOCI_NOW, () =>
      office(DEMO_SHARED_ACCOUNT, `officeRecordPayment(${JSON.stringify(payment)})`),
    )
    expect(result).toMatchObject({ kind: 'recorded', mail: 'sent', payment: { recordedBy: DEMO_OFFICE.treasurer } })
    expect(result.payment.id).toMatch(/^P-\d{4}-\d{4}$/)
    expect(locked).toBe(1)
    const row = (sheets[SOCI_SHEETS.payments.name] ?? []).at(-1)
    // Il riferimento si scrive come testo, l'anno e l'importo come numeri.
    expect(row?.slice(1, 7)).toEqual([18, 2026, 30, '2026-10-01', 'bonifico', "'4242"])
    expect(mails).toEqual([
      expect.objectContaining({
        to: 'elisa.santoro@example.org',
        name: 'Segreteria RAMI',
        replyTo: 'segreteria@retemicrofarm.it',
        subject: 'Quota ricevuta, sei in regola',
      }),
    ])
  })

  it('il tesoriere conferma un pagamento in attesa: conta, e al socio parte la ricevuta', async () => {
    const { result, sheets } = await office(
      DEMO_SHARED_ACCOUNT,
      `officeConfirmPayment(${JSON.stringify({ person: DEMO_OFFICE.treasurer, paymentId: 'P-2026-0007' })})`,
    )
    expect(result).toMatchObject({ kind: 'done', mail: 'sent' })
    expect(result.view.dashboard.pendingTreasurer).toEqual([])
    const row = (sheets[SOCI_SHEETS.payments.name] ?? []).find((candidate) => candidate[0] === 'P-2026-0007')
    expect(row?.[SOCI_SHEETS.payments.columns.indexOf('stato')]).toBe('registrato')
    expect(mails).toEqual([expect.objectContaining({ to: 'giorgio.mancini@example.org' })])
  })

  it('«Oggi» arriva con la vista: i pagamenti da seguire e, senza il Foglio contenuti, lo dice', async () => {
    const { result } = await office(DEMO_EMAILS.office, 'officeOpen()')
    expect(result.view.dashboard).toMatchObject({
      matchedLines: 3,
      lastRecording: { id: 'P-2026-0007' },
      contentProblem: 'Il Foglio contenuti non è collegato.',
      publication: { pendingSince: '', error: '' },
    })
    expect(result.view.dashboard.cashToDeliver.total).toBe(60)
  })

  it('«Manda il link» crea il link dentro il lucchetto e manda la mail col tasto: nel Foglio resta solo l’impronta', async () => {
    const { result, sheets, locked } = await office(DEMO_SHARED_ACCOUNT, `officeSendLink(${linkInput('1')})`)
    expect(result).toMatchObject({ kind: 'done', mail: 'sent' })
    expect(locked).toBe(1)
    const url = `https://bussola-soci.pages.dev/entra#t=${linkKey}`
    expect(mails).toEqual([
      expect.objectContaining({
        to: 'lucia.abate@example.org',
        name: 'Segreteria RAMI',
        replyTo: 'segreteria@retemicrofarm.it',
        subject: 'Il tuo link per la Bussola di RAMI',
        body: expect.stringContaining(`\n${url}\n`),
        htmlBody: expect.stringContaining(`<a href="${url}"`),
      }),
    ])
    const [link] = (sheets[SOCI_SHEETS.links.name] ?? []).slice(1)
    expect(link?.[0]).toBe(linkPrint)
    expect(link?.slice(1, 2)).toEqual([1])
    expect(link?.[2]).toBeInstanceOf(Date)
    // Scade 24 mesi dopo: l'ora della vm è quella vera.
    expect(link?.[3]).toMatch(new RegExp(`^${Number(romeDate(new Date()).slice(0, 4)) + 2}-\\d{2}-\\d{2}$`))
    const [sent] = (sheets[SOCI_SHEETS.dispatch.name] ?? []).slice(1)
    expect([sent?.[0], sent?.[1], sent?.[2], sent?.[3], sent?.[5]]).toEqual([
      1,
      'link',
      '',
      'mail',
      DEMO_OFFICE.treasurer,
    ])
    expect(JSON.stringify(sheets)).not.toContain(linkKey)
    expect(JSON.stringify(result)).not.toContain(linkKey)
  })

  it('una ricevuta resta una mail di solo testo', async () => {
    await office(DEMO_SHARED_ACCOUNT, `officeRecordPayment(${JSON.stringify(payment)})`)
    expect(mails).toHaveLength(1)
    expect(mails[0]).not.toHaveProperty('htmlBody')
  })

  it('«Manda il link» chiede a Google quante mail restano per oggi: sotto 20 non parte', async () => {
    const { result, sheets } = await office(DEMO_SHARED_ACCOUNT, `officeSendLink(${linkInput('1')})`, undefined, 19)
    expect(result).toMatchObject({ kind: 'error', message: expect.stringContaining('riparte domani') })
    expect(mails).toEqual([])
    expect((sheets[SOCI_SHEETS.links.name] ?? []).slice(1)).toEqual([])
  })

  it('«Copia il messaggio per WhatsApp» crea il link e restituisce il testo; «Ritira i link» lo spegne', async () => {
    const sheets = demoSociSheets()
    const { result } = await office(DEMO_SHARED_ACCOUNT, `officeWhatsAppLink(${linkInput('15')})`, sheets)
    expect(result).toMatchObject({ kind: 'message' })
    expect(result.text).toContain(`:\nhttps://bussola-soci.pages.dev/entra#t=${linkKey}\nToccalo`)
    expect(mails).toEqual([])
    expect((sheets[SOCI_SHEETS.dispatch.name] ?? []).at(-1)?.[3]).toBe('WhatsApp')
    const retired = await office(DEMO_SHARED_ACCOUNT, `officeRetireLinks(${linkInput('15')})`, sheets)
    expect(retired.result).toMatchObject({ kind: 'done' })
    const [link] = (sheets[SOCI_SHEETS.links.name] ?? []).slice(1)
    expect(link?.[0]).toBe(linkPrint)
    expect(link?.[4]).toBeInstanceOf(Date)
  })

  it('un Foglio scritto male torna come errore in italiano, non come eccezione', async () => {
    const sheets = demoSociSheets()
    delete sheets[SOCI_SHEETS.access.name]
    expect((await office(DEMO_EMAILS.office, 'officeOpen()', sheets)).result).toEqual({
      kind: 'error',
      message: 'Manca la scheda «Accessi».',
    })
  })

  async function edit(sheetName: string, user: string, cells: { rows: number; columns: number }) {
    const { code } = await bundle('motore')
    const sheets = demoSociSheets()
    const access = sheets[SOCI_SHEETS.access.name] ?? []
    // Ciò che il motore ricordava: «Accessi» com'era prima del cambio, con la griglia della scheda e le righe che il
    // registro aveva allora.
    const logged = (sheets[SOCI_SHEETS.accessLog.name] ?? []).length - 1
    const properties: Record<string, string> = {
      'accessi:com-era': JSON.stringify({ grid: [1000, 26], logged, cells: access }),
    }
    const locks: string[] = []
    const single = cells.rows === 1 && cells.columns === 1
    // Il trigger scatta a cambio fatto: nel Foglio la riga 5 ha già i due valori incollati.
    if (!single) access[4]?.splice(0, 2, 'Lia Rossi', 'lia@example.org')
    const event = {
      triggerUid: 'uid-onAccessEdit',
      source: fakeSpreadsheet(sheets),
      user: { getEmail: () => user },
      // Google dà il prima e il dopo solo per una cella sola scritta a mano.
      ...(single ? { oldValue: 'no', value: 'sì' } : {}),
      range: {
        getSheet: () => ({ getName: () => sheetName, getMaxRows: () => 1000, getMaxColumns: () => 26 }),
        getA1Notation: () => (single ? 'D3' : 'A5:B5'),
        getRow: () => (single ? 3 : 5),
        getColumn: () => (single ? 4 : 1),
        getNumRows: () => cells.rows,
        getNumColumns: () => cells.columns,
      },
    }
    // Nel trigger del Foglio l'account attivo può essere chi modifica: passa per il triggerUid.
    const context = {
      Date,
      event,
      Utilities,
      Session: fakeSession(user),
      PropertiesService: fakeProperties(properties),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['onAccessEdit']) },
      SpreadsheetApp: { flush: () => void locks.push('scritto') },
      LockService: {
        getScriptLock: () => ({
          tryLock: () => (locks.push('preso'), true),
          releaseLock: () => void locks.push('lasciato'),
        }),
      },
    }
    runInNewContext(`${code}\nonAccessEdit(event)`, context)
    return { rows: (sheets[SOCI_SHEETS.accessLog.name] ?? []).slice(3), properties, locks }
  }

  it('il trigger di «Accessi» scrive il registro, col prima da «Accessi» com’era; le altre schede no', async () => {
    const single = await edit('Accessi', '', { rows: 1, columns: 1 })
    expect(single.rows[0]?.slice(1)).toEqual(['non noto', 'D3', 'no', 'sì'])
    expect(single.rows[0]?.[0]).toBeInstanceOf(Date)
    // Due celle incollate sopra la riga di chi non entra più: il dopo dal Foglio, il prima da ciò che era ricordato.
    const many = await edit('Accessi', DEMO_EMAILS.office, { rows: 1, columns: 2 })
    expect(many.rows[0]?.slice(1)).toEqual([
      DEMO_EMAILS.office,
      'A5:B5',
      `${DEMO_OFFICE.former} · dario.conti@example.org`,
      'Lia Rossi · lia@example.org',
    ])
    // Dopo il cambio ricorda «Accessi» com'è ora, per il cambio dopo: con la griglia e una riga di registro in più.
    const remembered = JSON.parse(many.properties['accessi:com-era'] ?? '{}') as {
      grid: number[]
      logged: number
      cells: string[][]
    }
    expect(remembered.cells[4]?.slice(0, 2)).toEqual(['Lia Rossi', 'lia@example.org'])
    expect(remembered.grid).toEqual([1000, 26])
    expect(remembered.logged).toBe(3)
    // Un cambio alla volta, col lucchetto del motore, lasciato solo quando la riga è nel Foglio: il cambio dopo
    // conta le righe del registro. Per le altre schede il lucchetto non si prende nemmeno.
    expect(many.locks).toEqual(['preso', 'scritto', 'lasciato'])
    const other = await edit('Soci', DEMO_EMAILS.office, { rows: 1, columns: 1 })
    expect(other.rows).toEqual([])
    expect(other.locks).toEqual([])
  })

  it('il controllo di ogni giorno salva le condivisioni fuori dall’elenco nelle proprietà', async () => {
    const { code } = await bundle('motore')
    const properties: Record<string, string> = {
      SOCI_SHEET_ID: 'foglio-soci',
      CONTENT_SHEET_ID: 'foglio-contenuti',
      LIBRO_SOCI_FOLDER_ID: 'libro',
      ESPORTAZIONI_FOLDER_ID: 'esportazioni',
    }
    const users = (...emails: string[]) => emails.map((email) => ({ getEmail: () => email }))
    const item = (editors: string[], access = 'PRIVATE') => ({
      getEditors: () => users(...editors),
      getViewers: () => [],
      getSharingAccess: () => access,
      getSharingPermission: () => 'VIEW',
    })
    // La cartella «Bussola» resta nel Drive di RAMI: l'indirizzo della segreteria ci può stare (ADR 0004).
    const folder = item(['segreteria@example.org', 'Segreteria@retemicrofarm.it'], 'DOMAIN_WITH_LINK')
    const context = {
      Date,
      JSON,
      console: { log: () => undefined },
      SpreadsheetApp: {
        openById: (id: string) =>
          fakeSpreadsheet(id === 'foglio-contenuti' ? demoSheets(new Date()) : demoSociSheets()),
      },
      PropertiesService: fakeProperties(properties),
      Session: fakeSession(''),
      ScriptApp: { getProjectTriggers: () => fakeTriggers(['checkOfficeSharing']) },
      DriveApp: {
        getFileById: () => ({
          ...item(['segreteria@example.org', 'segreteria@retemicrofarm.it', 'curioso@example.org']),
          getParents: () => ({ next: () => folder }),
        }),
        getFolderById: (id: string) =>
          item([DEMO_EMAILS.board, id === 'esportazioni' ? 'terzo@example.org' : 'altro@example.org']),
      },
      Utilities,
    }
    runInNewContext(`${code}\ncheckOfficeSharing({ triggerUid: 'uid-checkOfficeSharing' })`, context)
    expect(JSON.parse(properties['segreteria:condivisioni'] ?? '{}').findings).toEqual([
      { where: 'il Foglio soci', account: 'curioso@example.org', access: 'modifica' },
      { where: 'la cartella «Bussola»', account: 'chi è nel dominio', access: 'lettura' },
      // In «Esportazioni» entra solo chi è in «Bussola»: il Direttivo, che legge il libro soci, no.
      { where: 'la cartella «Esportazioni»', account: DEMO_EMAILS.board, access: 'modifica' },
      { where: 'la cartella «Esportazioni»', account: 'terzo@example.org', access: 'modifica' },
      { where: 'la cartella «Libro soci»', account: 'altro@example.org', access: 'modifica' },
    ])
  })
})

describe('la preparazione del Foglio soci nel file unito', () => {
  /** `owner` è il proprietario del Foglio soci: `null` se Drive non lo dà, come in un Drive condiviso. */
  async function setupSoci(
    sheets: Sheets,
    triggers: string[] = [],
    protectedSheets: string[] = [],
    owner: string | null = BUSSOLA_ACCOUNT,
  ) {
    const { code } = await bundle('motore')
    const log: string[] = []
    const lines: string[] = []
    const extras: Extras = { validations: {}, formats: {}, protected: protectedSheets, log }
    const context = {
      Date,
      console: { log: (line: string) => void lines.push(line) },
      SpreadsheetApp: {
        openById: () => fakeSpreadsheet(sheets, extras),
        newDataValidation: () => ({ requireValueInList: (values: string[]) => ({ build: () => values }) }),
        ProtectionType: { SHEET: 'SHEET' },
      },
      ScriptApp: {
        getProjectTriggers: () => fakeTriggers(triggers),
        newTrigger: (name: string) => recorder(log, `trigger ${name}`),
      },
      PropertiesService: fakeProperties({ SOCI_SHEET_ID: 'foglio-soci' }),
      Session: fakeSession(),
      DriveApp: {
        getFileById: (id: string) => ({
          getOwner: () => (id === 'foglio-soci' && owner ? { getEmail: () => owner } : null),
        }),
      },
      Utilities,
    }
    runInNewContext(`${code}\nsetupSoci()`, context)
    return { log, extras, lines }
  }

  it('crea le schede che mancano, con le intestazioni e le impostazioni di partenza', async () => {
    const sheets: Sheets = {}
    await setupSoci(sheets)
    expect(Object.keys(sheets)).toEqual(Object.values(SOCI_SHEETS).map((spec) => spec.name))
    for (const spec of Object.values(SOCI_SHEETS)) expect(sheets[spec.name]?.[0]).toEqual([...spec.columns])
    expect(sheets[SOCI_SHEETS.settings.name]?.slice(1)).toEqual([
      ['giorno di cambio anno', "'15/10", ''],
      ['la regola di ottobre vale anche per chi rinnova in ritardo', 'no', ''],
      ['fine della grazia', "'31/3", ''],
      ['importo della quota', 30, ''],
      ['IBAN', '', ''],
      ['causale', 'tesseramento socio <anno> n. <numero>', ''],
      ['per i contanti, la mail fa da ricevuta', 'sì', ''],
      ['link alle Istruzioni della segreteria', '', ''],
      ['legge il Foglio soci', '', 'chi cura la Bussola: scrivi la sua mail'],
    ])
    expect(sheets[SOCI_SHEETS.settings.name]).toHaveLength(Object.keys(OFFICE_SETTINGS).length + 1)
    // Da T5: «Canali» coi tre canali e i nomi vuoti, «Risposte pronte» con una riga per tasto.
    expect(sheets[SOCI_SHEETS.channels.name]?.slice(1)).toEqual([
      ['Mail della segreteria', '', ''],
      ['Instagram', '', ''],
      ['PEC', '', ''],
    ])
    expect(sheets[SOCI_SHEETS.answers.name]?.slice(1)).toEqual(
      ANSWER_BUTTONS.map((button) => [button.tasto, button.testo, button['a chi passare'], button.come]),
    )
    expect(CHANNELS_START).toHaveLength(3)
  })

  it('mette le convalide a elenco nelle colonne a scelta', async () => {
    const { extras } = await setupSoci({})
    expect(extras.validations).toEqual({
      'Soci!C6': ['professionista', 'sostenitore'],
      'Pagamenti!C6': ['bonifico', 'contanti', 'libro soci'],
      'Pagamenti!C13': ['registrato', 'in attesa del tesoriere', 'annullato'],
      'Accessi!C3': ['segretario', 'segreteria part-time', 'tesoriere'],
      'Accessi!C4': ['sì', 'no'],
      'Accessi!C5': ['sì', 'no'],
      'Accessi!C6': ['sì', 'no'],
      'Registro privacy!C2': ['richiesta', 'violazione'],
      // Da T9: la scheda «Invii», coi quattro tipi di T5.
      'Invii!C2': ['sollecito', 'convocazione', 'comunicazione', 'link'],
      'Invii!C4': ['mail', 'WhatsApp'],
    })
  })

  it('protegge il «Registro di Accessi»: niente editori, niente dominio', async () => {
    const { log, extras, lines } = await setupSoci({})
    expect(extras.protected).toEqual(['Registro di Accessi'])
    expect(log).toContain(
      'protezione Registro di Accessi.setDescription("Lo scrive solo il motore, con l’account della Bussola.")',
    )
    expect(lines.join('\n')).toContain(
      'Scheda «Registro di Accessi» protetta: la modificano solo il proprietario e l’account della Bussola.',
    )
    expect(log).toContain('protezione Registro di Accessi.removeEditors(["editore@example.org"])')
    expect(log).toContain('protezione Registro di Accessi.setDomainEdit(false)')
  })

  it('l’account della Bussola resta editore del registro, prima di togliere gli altri', async () => {
    const { log } = await setupSoci({})
    const added = log.indexOf(`protezione Registro di Accessi.addEditor("${BUSSOLA_ACCOUNT}")`)
    expect(added).toBeGreaterThanOrEqual(0)
    expect(added).toBeLessThan(log.indexOf('protezione Registro di Accessi.removeEditors(["editore@example.org"])'))
  })

  it('avvisa se il Foglio soci non è dell’account della Bussola, e dice qual è', async () => {
    const { lines } = await setupSoci({}, [], [], 'segreteria@example.org')
    expect(lines[0]).toBe(
      'Attenzione: il Foglio soci è di segreteria@example.org, non dell’account della Bussola ' +
        '(amministratore.bussola@example.org). Spostane la proprietà, poi rilancia setupSoci.',
    )
    const mine = await setupSoci({}, [], [], ' Amministratore.Bussola@Example.org')
    expect(mine.lines.join('\n')).not.toContain('Attenzione')
    const unknown = await setupSoci({}, [], [], null)
    expect(unknown.lines.join('\n')).not.toContain('Attenzione')
  })

  it('accende i due trigger, una volta sola', async () => {
    const { log } = await setupSoci({})
    expect(log).toContain('trigger onAccessEdit.forSpreadsheet("foglio")')
    expect(log).toContain('trigger onAccessEdit.onEdit()')
    expect(log).toContain('trigger checkOfficeSharing.everyDays(1)')
    const again = await setupSoci({}, ['onAccessEdit', 'checkOfficeSharing'], ['Registro di Accessi'])
    expect(again.log).toEqual([])
  })

  it('non tocca le schede che ci sono già', async () => {
    // Il Foglio inventato di prima di T5, con le due schede nuove.
    const sheets = {
      ...demoSociSheets(),
      [SOCI_SHEETS.channels.name]: [[...SOCI_SHEETS.channels.columns], ['Instagram', 'Carla Segre', '']],
      [SOCI_SHEETS.answers.name]: [[...SOCI_SHEETS.answers.columns]],
    }
    const before = JSON.stringify(sheets)
    const { log, extras } = await setupSoci(sheets, ['onAccessEdit', 'checkOfficeSharing'], ['Registro di Accessi'])
    expect(JSON.stringify(sheets)).toBe(before)
    expect(extras.validations).toEqual({})
    expect(log).toEqual([])
  })
})

describe('la migrazione del libro soci nel file unito', () => {
  async function migrate(call: 'previewMemberRegister' | 'migrateMemberRegister') {
    const { code } = await bundle('motore')
    const sheets: Sheets = {
      [SOCI_SHEETS.members.name]: [[...SOCI_SHEETS.members.columns]],
      [SOCI_SHEETS.payments.name]: [[...SOCI_SHEETS.payments.columns]],
      [SOCI_SHEETS.settings.name]: [[...SOCI_SHEETS.settings.columns]],
      'Libro soci di oggi': [
        ['N. socio', 'Cognome', 'Nome', 'Quota 2026'],
        [1, 'Rossi', 'Anna', '✓'],
      ],
    }
    const context = {
      Date,
      console: { log: () => undefined },
      SpreadsheetApp: { openById: () => fakeSpreadsheet(sheets), flush: () => undefined },
      PropertiesService: fakeProperties({ SOCI_SHEET_ID: 'foglio-soci' }),
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
      Session: fakeSession(),
      Utilities,
    }
    runInNewContext(`${code}\n${call}()`, context)
    return sheets
  }

  it('la prova scrive solo il resoconto, nella scheda «Migrazione»', async () => {
    const sheets = await migrate('previewMemberRegister')
    const report = (sheets['Migrazione'] ?? []).map((row) => String(row[0]))
    expect(report[0]).toMatch(/^Prova del /)
    expect(report[report.length - 1]).toBe('Prova: non ho scritto niente. Per scrivere, lancia migrateMemberRegister.')
    expect(sheets[SOCI_SHEETS.members.name]).toHaveLength(1)
  })

  it('la migrazione vera scrive «Soci» e «Pagamenti», e rifà il resoconto da capo', async () => {
    const sheets = await migrate('migrateMemberRegister')
    expect(sheets[SOCI_SHEETS.members.name]?.slice(1).map((row) => row.slice(0, 3))).toEqual([[1, 'Rossi', 'Anna']])
    expect(sheets[SOCI_SHEETS.payments.name]).toHaveLength(2)
    const report = (sheets['Migrazione'] ?? []).map((row) => String(row[0]))
    expect(report[0]).toMatch(/^Migrazione del /)
    expect(report[report.length - 1]).toBe('Soci scritti in «Soci»: 1. Pagamenti scritti in «Pagamenti»: 1.')
  })
})
