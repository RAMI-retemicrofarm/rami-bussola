// «Salute» piena (T11b), come la scrive il motore: il giro vero sui Fogli inventati al 5/11/2026, con un controllo a
// mano oltre l'80%, poi le righe che scrivono il controllo del sito e il calendario. Si guarda la sezione nella pagina
// della segreteria: ogni pezzo con la sua riga, la parola dello stato e la data quando c'è; dove non c'è, niente data
// inventata. Prima di T11b «Salute» era provata solo vuota.
import { romeDate, romeDateTime } from '@bussola/condiviso'
import { expect, test, type Page } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { calendarHealth } from '../../motore/src/calendar.ts'
import { SHEETS } from '../../motore/src/content.ts'
import { HEALTH, runCycle, writeHealth } from '../../motore/src/cycle.ts'
import {
  DEMO_COMMITMENT_FORM_URL,
  DEMO_MEETING_PREFILL_URL,
  DEMO_PREFILL_URL,
  demoSheets,
} from '../../motore/src/demo.ts'
import { demoSociSheets } from '../../motore/src/demo-soci.ts'
import { BUSSOLA_URL, MEETING_FORM } from '../../motore/src/form.ts'
import { MANUAL_LIMITS } from '../../motore/src/limits.ts'
import { memoryCommitmentForm, memoryForm, memoryKv, memoryState, memoryWorkbook } from '../../motore/src/memory.ts'
import { siteHealth } from '../../motore/src/site-check.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { apriGruppo, gruppo } from './gruppi.ts'
import { apriSegreteria } from './segreteria-finta.ts'
import { ADESSO, motoreVero } from './segreteria-motore.ts'

/** Il Foglio contenuti dopo un giro del motore, il controllo del sito e la notte del calendario. */
function contenutiDopoUnGiro() {
  const contenuti = demoSheets(ADESSO)
  contenuti[SHEETS.manualChecks.name] = [
    [...SHEETS.manualChecks.columns],
    ...MANUAL_LIMITS.map(({ key, label }) =>
      key === 'requests' ? [label, '82.000', '02/11/2026', '04/11/2026'] : [label, '', '', ''],
    ),
  ]
  const workbook = memoryWorkbook(contenuti)
  runCycle({
    workbook,
    soci: memoryWorkbook(demoSociSheets()),
    form: memoryForm([], DEMO_PREFILL_URL),
    meetingForm: memoryForm([], DEMO_MEETING_PREFILL_URL, MEETING_FORM),
    commitmentForm: memoryCommitmentForm([], DEMO_COMMITMENT_FORM_URL),
    kv: memoryKv(),
    state: memoryState(),
    scope: 'prova',
    sha256Hex: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
    toCalendarDate: romeDate,
    toLocalTime: romeDateTime,
    randomKey: () => randomUUID().replaceAll('-', ''),
    now: ADESSO,
  })
  writeHealth({ workbook, now: ADESSO }, [
    siteHealth(BUSSOLA_URL, {
      status: 302,
      location: 'https://esempio.cloudflareaccess.com/cdn-cgi/access/login/anteprima.rami-bussola.pages.dev',
    }),
    calendarHealth({ created: 0, updated: 0, removed: 0 }),
  ])
  return contenuti
}

// Da TSd «Salute» è un gruppo dentro «Come sta la Bussola», non più un h2 seguito dalla sua scheda.
const riga = (page: Page, pezzo: string) =>
  gruppo(page, 'Salute').locator(':scope > .card > .riga', { has: page.locator(`.etichetta:text-is("${pezzo}")`) })

test('«Salute» piena: ogni pezzo con la sua riga e la sua data, i limiti dall’80% in giallo, e ciò che manca senza data', async ({
  page,
}) => {
  await apriSegreteria(page, motoreVero({ contenuti: contenutiDopoUnGiro() }).rispondi)
  // Da TSd la pagina si apre su «Oggi» (scelta del titolare del 2/12/2026), e la voce si cerca per nome; le parti sono
  // gruppi chiusi all'arrivo: si apre «Salute» toccando i titoli, come una persona.
  await page.locator('.sezioni button', { hasText: 'Oggi' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oggi')
  await apriGruppo(page, 'Salute')

  const righe = gruppo(page, 'Salute').locator(':scope > .card > .riga')
  // I pezzi del giro, il sito e il calendario: nessuno manca, nessuno due volte.
  const pezzi = await righe.locator('.etichetta').allTextContents()
  for (const pezzo of [
    HEALTH.content,
    HEALTH.sociSheet,
    HEALTH.reserved,
    HEALTH.site,
    HEALTH.access,
    HEALTH.mail,
    HEALTH.siteUp,
    HEALTH.calendar,
    HEALTH.copy,
    HEALTH.domain,
    ...MANUAL_LIMITS.map(({ piece }) => piece),
  ])
    expect(pezzi, pezzo).toContain(pezzo)
  expect(new Set(pezzi).size).toBe(pezzi.length)

  // Il controllo a mano oltre l'80%: giallo, col numero, il giorno peggiore e la data di chi l'ha fatto.
  const [richieste] = MANUAL_LIMITS
  const limite = riga(page, richieste?.piece ?? '')
  await expect(limite.locator('.stato')).toHaveText('da guardare')
  await expect(limite.locator('.stato')).toHaveClass(/warn/)
  await expect(limite.locator('.small')).toHaveText('controllato 04/11/2026')
  await expect(limite.locator('.nota')).toContainText(
    '82.000 su 100.000 (82%), nel giorno peggiore del mese: 02/11/2026.',
  )

  // Le scritture mai controllate: da guardare, senza una data.
  const scritture = riga(page, MANUAL_LIMITS[1]?.piece ?? '')
  await expect(scritture.locator('.nota')).toContainText('Non è ancora stato controllato')
  await expect(scritture.locator('.small')).toHaveCount(0)

  // La copia e il dominio, che oggi non ci sono: lo dicono, senza data.
  for (const pezzo of [HEALTH.copy, HEALTH.domain]) {
    await expect(riga(page, pezzo).locator('.stato')).toHaveText('da collegare')
    await expect(riga(page, pezzo).locator('.small')).toHaveCount(0)
  }

  // Ciò che il motore controlla da sé ha l'ora del giro; la lista di Access chiede di copiarla, e di dire «fatto».
  await expect(riga(page, HEALTH.siteUp).locator('.stato')).toHaveText('a posto')
  await expect(riga(page, HEALTH.siteUp).locator('.small')).toHaveText(/^controllato 05\/11\/2026 10:00/)
  await expect(riga(page, HEALTH.access).locator('.nota')).toContainText(
    'Poi scrivi «fatto» al posto di tutto questo testo.',
  )
  await expect(riga(page, HEALTH.sociSheet).locator('.stato')).toHaveText('a posto')

  // Da TSd gli altri gruppi di «Oggi» sono chiusi: si aprono toccandone i titoli, perché la definizione di fatto, che
  // conta ciò che si vede, guardi tutta la schermata come prima di TSd.
  const chiuso = page.locator('main details.sezione:not([open]) > summary:visible').first()
  while (await chiuso.count()) await chiuso.click()
  await page.locator('.marchio').click()
  await expectDefinitionOfDone(page)
})
