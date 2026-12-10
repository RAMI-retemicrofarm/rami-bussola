import { expect, test, type Page } from '@playwright/test'
import { DEMO_OFFICE, demoSociSheets } from '../../motore/src/demo-soci.ts'
import { SOCI_SHEETS } from '../../motore/src/members.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { apriGruppo, gruppo, testata } from './gruppi.ts'
import { apriSegreteria } from './segreteria-finta.ts'
import { giorno, motoreVero, type MotoreVero } from './segreteria-motore.ts'

// «Scrivi ai soci» (T5, flusso E) col motore vero dietro un `google.script.run` finto, al 5/11/2026. Nei soci
// inventati sono da rinnovare 2 Bellini, 9 Leone, 10 Mancini e 18 Santoro, tutti con la mail; in regola, o già per il
// 2027, dodici con la mail e 15 Orlando senza. Si guarda la pagina, poi le mail e «Invii».

/** Abbastanza mail per oggi: sotto le 100 rimaste l'invio va in pausa. */
const SCORTA = 1500
const FAILED_CHECK = 'Controlla la mail nella scheda del socio, poi scrivi su WhatsApp o a mano.'

const tasto = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const titolo = (page: Page) => page.getByRole('heading', { level: 1 })
const tipo = (page: Page, name: string) => page.getByRole('radio', { name: new RegExp('^' + name) })

const voce = (page: Page, nome: string) => page.locator('.sezioni button', { hasText: nome })

// Da TSd la pagina si apre su «Oggi» (scelta del titolare del 2/12/2026): a Soci, da dove si scrive ai soci, si arriva
// con un tocco, come farà la segreteria.
async function apri(page: Page, motore: MotoreVero) {
  const aperta = await apriSegreteria(page, motore.rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  await voce(page, 'Soci').click()
  await expect(titolo(page)).toHaveText('Soci')
  return aperta
}

/** La definizione di fatto, col Tab che riparte dalla cima. */
async function fatto(page: Page) {
  await page.locator('.marchio').click()
  await expectDefinitionOfDone(page)
}

/**
 * Soci in coda, da rinnovare (la quota 2025, non la 2026), coi numeri da 100. I cognomi vengono dopo quelli inventati:
 * le prime tre persone restano Bellini, Leone e Mancini.
 */
function daRinnovare(conMail: number, senzaMail: { nome: string; telefono?: string }[] = []) {
  const sheets = demoSociSheets()
  const soci = sheets[SOCI_SHEETS.members.name] ?? []
  const pagamenti = sheets[SOCI_SHEETS.payments.name] ?? []
  const aggiungi = (numero: number, valori: Record<string, unknown>) => {
    const socio: Record<string, unknown> = { numero, tipo: 'sostenitore', 'ammesso il': '2021-01-10', ...valori }
    soci.push(SOCI_SHEETS.members.columns.map((colonna) => socio[colonna] ?? ''))
    const pagamento: Record<string, unknown> = {
      id: `P-2025-${String(numero).padStart(4, '0')}`,
      'numero socio': numero,
      "vale per l'anno": 2025,
      importo: 30,
      data: '2025-02-01',
      modo: 'bonifico',
      riferimento: String(70000 + numero),
      'registrato da': DEMO_OFFICE.treasurer,
      account: 'segreteria.condivisa@example.org',
      'registrato il': '2025-02-01',
      stato: 'registrato',
    }
    pagamenti.push(SOCI_SHEETS.payments.columns.map((colonna) => pagamento[colonna] ?? ''))
  }
  for (let i = 0; i < conMail; i++)
    aggiungi(100 + i, { cognome: `Zeta${String(i).padStart(3, '0')}`, nome: 'Socio', mail: `zeta${i}@example.org` })
  senzaMail.forEach(({ nome, telefono }, i) =>
    aggiungi(200 + i, { cognome: `Zulu${i}`, nome, mail: '', telefono: telefono ?? '' }),
  )
  return sheets
}

/** Da Soci all'anteprima del tipo scelto, col testo di partenza. */
async function anteprima(page: Page, nome: string) {
  await tasto(page, 'Scrivi ai soci').click()
  await tipo(page, nome).check()
  await tasto(page, "Vedi l'anteprima").click()
}

// Da TSd «in quattro tocchi» si conta da Soci: la pagina si apre su «Oggi».
test('il sollecito a 41 persone: l’anteprima prima, poi «Manda» in quattro tocchi da Soci; una riga in «Invii» per ognuno', async ({
  page,
}) => {
  const motore = motoreVero({ sheets: daRinnovare(37, [{ nome: 'Ada' }, { nome: 'Bice' }]), mailRimaste: SCORTA })
  await apri(page, motore)
  await expect(titolo(page)).toHaveText('Soci')
  // 1 · «Scrivi ai soci», un tasto secondario sotto «Registra un pagamento».
  await tasto(page, 'Scrivi ai soci').click()
  await expect(titolo(page)).toHaveText('Scrivi ai soci')
  await expect(page.locator('.sezioni')).toHaveCount(0)
  await expect(
    page.getByText('Prima di mandare vedi a chi scrivi e come leggono il messaggio. Per ora non parte niente.'),
  ).toBeVisible()
  // L'apertura non c'è finché il titolare non la accende; il resto del modulo arriva dopo la scelta.
  await expect(page.getByRole('radio')).toHaveCount(3)
  await expect(page.getByLabel('Oggetto')).toBeHidden()
  // 2 · il tipo, coi suoi numeri; oggetto e testo di partenza.
  await expect(tipo(page, 'Sollecito della quota')).toHaveAccessibleName(
    'Sollecito della quota A chi è da rinnovare: 41 con la mail, 2 senza.',
  )
  await tipo(page, 'Sollecito della quota').check()
  await expect(page.getByLabel('Oggetto')).toHaveValue('Rinnova la tua quota di RAMI')
  await expect(page.getByLabel('Testo', { exact: true })).toHaveValue(/^È il momento di rinnovare la tua quota/)
  await expect(page.getByLabel("Giorno dell'Assemblea")).toBeHidden()
  // 3 · l'anteprima non scrive niente.
  await tasto(page, "Vedi l'anteprima").click()
  await expect(titolo(page)).toHaveText('Stai per scrivere a 41 persone')
  await expect(page.getByText('Le prime tre: Marco Bellini, Chiara Leone, Giorgio Mancini.')).toBeVisible()
  const elenco = page.locator('details', { hasText: "Vedi l'elenco intero (41)" })
  await elenco.locator('summary').click()
  await expect(elenco.locator('li')).toHaveCount(41)
  await expect(elenco.locator('li').first()).toHaveText('Marco Bellini · n. 2')
  const campione = page.locator('section', { hasText: 'Così lo riceve Marco Bellini' })
  await expect(campione).toContainText('Oggetto: Rinnova la tua quota di RAMI')
  await expect(campione.locator('.campione')).toContainText('Ciao Marco,')
  await expect(campione.locator('.campione')).toContainText('Come pagare')
  await expect(
    page.getByText("2 persone non hanno una mail: dopo l'invio le trovi in «Da sentire su WhatsApp».", { exact: true }),
  ).toBeVisible()
  expect(motore.mails).toEqual([])
  expect(motore.invii()).toEqual([])
  // 4 · «Manda».
  await tasto(page, 'Manda a 41 persone').click()
  await expect(page.locator('#stato-invio')).toHaveText('Fatto. Hai scritto a 41 persone.')
  await expect(page.locator('#stato-invio')).toBeFocused()
  expect(motore.mails).toHaveLength(41)
  expect(motore.mails[0]).toMatchObject({ to: 'marco.bellini@example.org' })
  const righe = motore.invii()
  expect(righe).toHaveLength(41)
  for (const riga of righe) expect(riga).toMatchObject({ tipo: 'sollecito', canale: 'mail', da: DEMO_OFFICE.secretary })
  expect(new Set(righe.map((riga) => riga['numero socio'])).size).toBe(41)
  // Chi non ha la mail è qui sotto, e la pagina si apre su questo invio.
  await expect(page.getByRole('heading', { name: 'Da sentire su WhatsApp' })).toBeVisible()
  await expect(page.locator('details', { hasText: 'Prepara un nuovo invio' })).toBeVisible()
})

test('«Da sentire su WhatsApp»: il messaggio da copiare, e «Segna come scritto» che toglie la persona e scrive la riga', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const motore = motoreVero({
    sheets: daRinnovare(0, [{ nome: 'Ada', telefono: '333 1234567' }, { nome: 'Bice' }]),
    mailRimaste: SCORTA,
  })
  await apri(page, motore)
  await anteprima(page, 'Sollecito della quota')
  await expect(titolo(page)).toHaveText('Stai per scrivere a 4 persone')
  await tasto(page, 'Manda a 4 persone').click()
  const sezione = page.locator('section.da-sentire')
  await expect(sezione.locator('article')).toHaveCount(2)
  await expect(sezione).toContainText(
    'Queste persone non hanno una mail. Scrivi a ognuna su WhatsApp, poi tocca «Segna come scritto». Restano 2.',
  )
  const ada = sezione.locator('article', { hasText: 'Ada Zulu0 · n. 200' })
  await expect(ada).toContainText('Telefono 333 1234567')
  await expect(sezione.locator('article', { hasText: 'Bice Zulu1' })).toContainText(
    'Manca il numero di telefono: guarda la scheda del socio.',
  )
  await expect(ada.getByRole('button', { name: 'Copia il messaggio per WhatsApp' })).toHaveAccessibleDescription(
    'Ada Zulu0 · n. 200',
  )

  await ada.getByRole('button', { name: 'Copia il messaggio per WhatsApp' }).click()
  const messaggio = page.getByLabel('Il messaggio per Ada')
  await expect(messaggio).toHaveValue(/^Ciao Ada,/)
  await expect(messaggio).toHaveValue(/Come pagare/)
  await ada.getByRole('button', { name: 'Copia', exact: true }).click()
  await expect(ada.getByRole('status').first()).toHaveText('Messaggio copiato: incollalo in WhatsApp.')
  if (browserName === 'chromium')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await messaggio.inputValue())
  // Copiare non scrive niente in «Invii».
  expect(motore.invii().filter((riga) => riga.canale === 'WhatsApp')).toEqual([])

  await ada.getByRole('button', { name: 'Segna come scritto' }).click()
  await expect(sezione.locator('article')).toHaveCount(1)
  await expect(sezione).toContainText('Resta 1.')
  await expect(page.locator('#esito-sentire')).toHaveText('Fatto: Ada Zulu0 non è più in elenco.')
  await expect(sezione.locator('article')).toBeFocused()
  expect(motore.invii().filter((riga) => riga.canale === 'WhatsApp')).toMatchObject([
    { 'numero socio': 200, tipo: 'sollecito', canale: 'WhatsApp', da: DEMO_OFFICE.secretary },
  ])

  await tasto(page, 'Segna come scritto').click()
  await expect(page.locator('#sentire-finito')).toHaveText('Nessuno da sentire su WhatsApp.')
  await expect(page.locator('#sentire-finito')).toBeFocused()
  await expect(page.locator('section.da-sentire')).toHaveCount(0)
  expect(motore.invii().filter((riga) => riga.canale === 'WhatsApp')).toHaveLength(2)
})

test('un secondo sollecito nella stessa settimana chiede la conferma in più, coi tasti invertiti', async ({ page }) => {
  const motore = motoreVero({ mailRimaste: SCORTA })
  await apri(page, motore)
  await anteprima(page, 'Sollecito della quota')
  await tasto(page, 'Manda a 4 persone').click()
  await expect(page.locator('#stato-invio')).toHaveText('Fatto. Hai scritto a 4 persone.')
  expect(motore.mails).toHaveLength(4)

  // Il modulo ricorda il tipo scelto: di nuovo l'anteprima.
  await tasto(page, "Vedi l'anteprima").click()
  await expect(titolo(page)).toHaveText('Stai per scrivere a 4 persone')
  await expect(page.locator('p.stato.bad')).toHaveText(
    'Un invio come questo è già partito il 5/11, a 4 persone. Se lo mandi di nuovo, queste persone lo ricevono due volte.',
  )
  // La scelta sicura è quella grande: «Torna indietro» pieno, l'invio secondario.
  await expect(tasto(page, 'Torna indietro')).toHaveClass('btn')
  await expect(tasto(page, 'Manda lo stesso')).toHaveClass('btn sec')
  await tasto(page, 'Manda lo stesso').click()
  await expect(page.locator('#errore-generale')).toHaveText('Spunta la casella per mandarlo di nuovo.')
  await expect(page.getByLabel('Lo so, voglio mandarlo di nuovo.')).toBeFocused()
  expect(motore.mails).toHaveLength(4)
  await page.getByLabel('Lo so, voglio mandarlo di nuovo.').check()
  await tasto(page, 'Manda lo stesso').click()
  await expect(page.locator('#stato-invio')).toHaveText('Fatto. Hai scritto a 4 persone.')
  expect(motore.mails).toHaveLength(8)
  expect(motore.invii()).toHaveLength(8)
})

test('la convocazione: il giorno obbligatorio, il segnaposto fermato, l’avviso dei 15 giorni, la scadenza segnata fatta', async ({
  page,
}) => {
  const motore = motoreVero({ mailRimaste: SCORTA })
  await apri(page, motore)
  await tasto(page, 'Scrivi ai soci').click()
  await tipo(page, "Convocazione dell'Assemblea").check()
  const giornoAssemblea = page.getByLabel("Giorno dell'Assemblea")
  await expect(giornoAssemblea).toBeVisible()
  await expect(
    page.getByText('È il giorno della prima convocazione. Da lì si contano i 15 giorni dello statuto.'),
  ).toBeVisible()
  await tasto(page, "Vedi l'anteprima").click()
  await expect(page.locator('#errore-assemblea')).toHaveText("Scegli il giorno dell'Assemblea.")
  await expect(giornoAssemblea).toBeFocused()
  await giornoAssemblea.fill('2026-11-01')
  await tasto(page, "Vedi l'anteprima").click()
  await expect(page.locator('#errore-assemblea')).toHaveText('Scegli un giorno che non sia già passato.')

  // Il testo di partenza ha ancora [DA SCRIVERE]: il motore non lo lascia passare.
  await giornoAssemblea.fill('2026-11-15')
  await tasto(page, "Vedi l'anteprima").click()
  await expect(page.locator('#errore-testo')).toHaveText(/^Nel testo restano \d+ parti \[DA SCRIVERE\]/)
  await expect(page.getByLabel('Testo', { exact: true })).toBeFocused()
  await page
    .getByLabel('Testo', { exact: true })
    .fill('Ti convochiamo all’Assemblea dei soci di RAMI, a Cervia, alle 10.\n\nOrdine del giorno: il bilancio.')

  await tasto(page, "Vedi l'anteprima").click()
  await expect(titolo(page)).toHaveText('Stai per scrivere a 12 persone')
  await expect(page.locator('p.stato.bad')).toHaveText(
    "Mancano solo 10 giorni all'Assemblea (15/11/2026). Lo statuto chiede almeno 15 giorni (art. 7).",
  )
  await expect(
    page.getByText(
      "Quando l'ultima mail è partita, la scadenza «Convocazione dell'Assemblea» del 17/11 si segna fatta.",
    ),
  ).toBeVisible()
  await expect(
    page.getByText("1 persona non ha una mail: dopo l'invio la trovi in «Da sentire su WhatsApp».", { exact: true }),
  ).toBeVisible()
  await expect(tasto(page, 'Torna indietro')).toHaveClass('btn')

  // Indietro, tutto com'era; il giorno giusto.
  await tasto(page, 'Torna indietro').click()
  await expect(page.getByLabel('Testo', { exact: true })).toHaveValue(/a Cervia, alle 10/)
  await page.getByLabel("Giorno dell'Assemblea").fill('2027-01-17')
  await tasto(page, "Vedi l'anteprima").click()
  await expect(page.getByText("L'Assemblea è il 17/1/2027, fra 73 giorni.")).toBeVisible()
  await expect(page.locator('p.stato.bad')).toHaveCount(0)
  await tasto(page, 'Manda a 12 persone').click()
  await expect(page.getByRole('status').first()).toHaveText(
    "La scadenza «Convocazione dell'Assemblea» è segnata fatta il 5/11/2026.",
  )
  expect(giorno(motore.scadenza('SCA-0002')?.['fatta il'])).toBe('2026-11-05')
  const righe = motore.invii()
  expect(righe).toHaveLength(12)
  for (const riga of righe)
    expect(riga).toMatchObject({ tipo: 'convocazione', 'anno o assemblea': 'Assemblea del 17/1/2027', canale: 'mail' })
  await expect(page.locator('section.da-sentire article')).toHaveText([/Ivo Orlando · n\. 15/])
})

test('l’oggetto troppo lungo, il testo di partenza, e ogni tipo che ricorda ciò che hai scritto', async ({ page }) => {
  await apri(page, motoreVero())
  await tasto(page, 'Scrivi ai soci').click()
  await tipo(page, 'Sollecito della quota').check()
  const oggetto = page.getByLabel('Oggetto')
  await oggetto.fill('x'.repeat(162))
  await tasto(page, "Vedi l'anteprima").click()
  await expect(page.locator('#errore-oggetto')).toHaveText(
    "L'oggetto è troppo lungo: al massimo 150 caratteri, ora sono 162.",
  )
  await expect(oggetto).toBeFocused()
  await expect(oggetto).toHaveAttribute('aria-invalid', 'true')
  await oggetto.fill('La quota del 2026')
  await expect(page.locator('#errore-oggetto')).toHaveText('')
  await tipo(page, 'Comunicazione ai soci').check()
  await expect(oggetto).toHaveValue('[DA SCRIVERE]')
  await tipo(page, 'Sollecito della quota').check()
  await expect(oggetto).toHaveValue('La quota del 2026')
  await tasto(page, 'Torna al testo di partenza').click()
  await expect(oggetto).toHaveValue('Rinnova la tua quota di RAMI')
  // Indietro torna a Soci.
  await tasto(page, '‹ Indietro').click()
  await expect(titolo(page)).toHaveText('Soci')
})

test('con le mail del giorno quasi finite l’invio va in pausa: «Oggi» lo dice e lo conta; «Ferma l’invio» lo ferma', async ({
  page,
}) => {
  // 102 mail: ne partono due, poi Google ne lascerebbe 100, e l'invio si ferma.
  const motore = motoreVero({ mailRimaste: 102 })
  await apri(page, motore)
  await expect(titolo(page)).toHaveText('Soci')
  // Da TSd la voce «Oggi» è la prima: si cerca per nome.
  const oggi = voce(page, 'Oggi')
  const prima = (await oggi.textContent()) ?? ''
  await anteprima(page, 'Sollecito della quota')
  await expect(
    page.getByText(/^Oggi partono solo \d+ mail: Google ne lascia mandare un certo numero al giorno\./),
  ).toBeVisible()
  await tasto(page, 'Manda a 4 persone').click()
  await expect(page.locator('#stato-invio')).toHaveText('In pausa')
  // Il numero grande in un paragrafo suo, la frase sotto, senza ripeterlo.
  const scheda = page.locator('section.card', { has: page.locator('#stato-invio') })
  await expect(scheda.locator('p.grande')).toHaveText(/^\d di 4 mail mandate$/)
  await expect(
    scheda.getByText('Google non ne lascia mandare altre oggi: ripartono da sole appena può, di solito domani.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(
    page.getByText('Finché questo invio non finisce non puoi prepararne un altro. Se vuoi, fermalo.'),
  ).toBeVisible()
  await expect(page.getByLabel('Oggetto')).toHaveCount(0)
  const partite = motore.mails.length
  expect(partite).toBeGreaterThan(0)
  expect(partite).toBeLessThan(4)

  // «Oggi»: la riga in pausa, e una cosa in più da guardare.
  await tasto(page, 'Torna ai soci').click()
  const conta = (testo: string) => Number(/(\d+) da guardare/.exec(testo)?.[1] ?? 0)
  await expect(oggi).toHaveText(/da guardare/)
  expect(conta((await oggi.textContent()) ?? '')).toBe(conta(prima) + 1)
  await oggi.click()
  await expect(page.getByRole('heading', { name: 'Invii' })).toBeVisible()
  // Da TSd, sul titolo chiuso, «in pausa» col mezzo punto: è la cosa in più da guardare (criteri di TSd, la tabella).
  await expect(testata(page, 'Invii').locator('.stato.warn .dot.mezzo')).toHaveCount(1)
  await expect(testata(page, 'Invii')).toContainText('in pausa')
  // Da TSd le parti di «Oggi» sono gruppi chiusi all'arrivo: si apre «Invii» toccando il titolo.
  await apriGruppo(page, 'Invii')
  await expect(
    gruppo(page, 'Invii').getByText(
      `In pausa · Sollecito della quota: ${partite} di 4 mail mandate. Google non ne lascia mandare altre oggi: ripartono da sole appena può.`,
    ),
  ).toBeVisible()
  await tasto(page, 'Vai a Scrivi ai soci').click()
  await expect(titolo(page)).toHaveText('Scrivi ai soci')

  // «Ferma l'invio»: una conferma, che si può lasciar andare.
  await tasto(page, "Ferma l'invio").click()
  await expect(titolo(page)).toHaveText("Vuoi fermare l'invio?")
  await expect(page.getByText(/non partiran?n?o\.\sL'elenco di WhatsApp resta com'è\./)).toBeVisible()
  await tasto(page, 'No, lascia andare').click()
  await expect(page.locator('#stato-invio')).toHaveText('In pausa')
  await tasto(page, "Ferma l'invio").click()
  await tasto(page, "Sì, ferma l'invio").click()
  await expect(page.getByRole('status').first()).toHaveText(
    new RegExp(`^Fatto\\. L'invio è fermato: (sono partite ${partite} mail|è partita 1 mail) su 4\\.$`),
  )
  await expect(page.locator('#stato-invio')).toHaveText('Fermato')
  await expect(tasto(page, "Ferma l'invio")).toHaveCount(0)
  // Fermato, il modulo torna in cima; «Indietro» torna a «Oggi», da dove si è venuti.
  await expect(page.getByLabel('Oggetto')).toBeVisible()
  await tasto(page, '‹ Indietro').click()
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(page.getByRole('heading', { name: 'Invii' })).toHaveCount(0)
  expect(motore.mails).toHaveLength(partite)
})

test('una mail che non parte: «Finito.», non «Fatto.»; il nome nel riquadro rosso, in «Oggi» fra le cose da guardare, e la scheda che torna indietro', async ({
  page,
}) => {
  const motore = motoreVero({ mailRimaste: SCORTA, mailRotte: ['chiara.leone@example.org'] })
  await apri(page, motore)
  // Da TSd la voce «Oggi» è la prima: si cerca per nome.
  const oggi = voce(page, 'Oggi')
  const conta = (testo: string) => Number(/(\d+) da guardare/.exec(testo)?.[1] ?? 0)
  const prima = conta((await oggi.textContent()) ?? '')
  await anteprima(page, 'Sollecito della quota')
  await tasto(page, 'Manda a 4 persone').click()
  // «Fatto.» col cerchio pieno vale solo se sono partite tutte: qui il cerchio è vuoto, e i numeri ci sono.
  const statoInvio = page.locator('#stato-invio')
  await expect(statoInvio).toHaveText('Finito. Hai scritto a 3 persone su 4.')
  await expect(statoInvio).toHaveClass(/\bwarn\b/)
  await expect(statoInvio.locator('.dot')).not.toHaveClass(/pieno/)
  const scheda = page.locator('section.card', { has: statoInvio })
  await expect(scheda).not.toContainText('Fatto')
  const riquadro = scheda.locator('.avviso.rosso')
  await expect(riquadro.locator('p.stato')).toHaveText('1 mail non è partita. Non si riprova da sola.')
  await expect(riquadro.getByRole('listitem')).toHaveText(['Chiara Leone · n. 9'])
  await expect(riquadro.getByText(FAILED_CHECK, { exact: true })).toBeVisible()
  // Il nome apre la scheda del socio, e «Indietro» torna a «Scrivi ai soci».
  await riquadro.getByRole('button', { name: 'Chiara Leone · n. 9' }).click()
  await expect(titolo(page)).toHaveText('Chiara Leone')
  await tasto(page, '‹ Indietro').click()
  await expect(titolo(page)).toHaveText('Scrivi ai soci')

  // «Oggi»: il riquadro col tipo, una cosa in più da guardare, e la scheda che torna a «Oggi».
  await tasto(page, 'Torna ai soci').click()
  await expect(oggi).toHaveText(/da guardare/)
  expect(conta((await oggi.textContent()) ?? '')).toBe(prima + 1)
  await oggi.click()
  // Da TSd, sul titolo chiuso, la mail non partita in rosso col triangolo (criteri di TSd, la tabella).
  await expect(testata(page, 'Invii').locator('.stato.bad .tri')).toHaveCount(1)
  await expect(testata(page, 'Invii')).toContainText('1 non partita')
  // Da TSd il riquadro sta nel gruppo «Invii», chiuso all'arrivo: si apre toccando il titolo.
  const inOggi = (await apriGruppo(page, 'Invii')).locator('.avviso.rosso')
  await expect(inOggi.locator('p.stato')).toHaveText(
    '1 mail non è partita · Sollecito della quota. Non si riprova da sola.',
  )
  await expect(inOggi.getByText(FAILED_CHECK, { exact: true })).toBeVisible()
  await inOggi.getByRole('button', { name: 'Chiara Leone · n. 9' }).click()
  await expect(titolo(page)).toHaveText('Chiara Leone')
  await tasto(page, '‹ Indietro').click()
  await expect(titolo(page)).toHaveText('Oggi')
  // Dall'elenco dei soci, invece, «Indietro» torna a Soci, come sempre.
  await tasto(page, 'Soci').click()
  await page.locator('.socio', { hasText: 'Chiara Leone' }).click()
  await tasto(page, '‹ Indietro').click()
  await expect(titolo(page)).toHaveText('Soci')
})

test('l’apertura si sceglie solo quando è accesa, e manda i link', async ({ page }) => {
  await apri(page, motoreVero({ apertura: true, mailRimaste: SCORTA }))
  await tasto(page, 'Scrivi ai soci').click()
  await expect(page.getByRole('radio')).toHaveCount(4)
  await expect(tipo(page, 'Apertura della Bussola')).toHaveAccessibleName(
    /^Apertura della Bussola A chi può entrare: \d+ con la mail, 1 senza\. Ognuno riceve il suo link\.$/,
  )
  await tipo(page, 'Apertura della Bussola').check()
  await expect(
    page.getByText(
      'Le mail partono con «Ciao [nome],» in testa. Sotto il tuo testo mettiamo noi il tasto con il link di ciascuno, e la firma. Non scrivere il link.',
    ),
  ).toBeVisible()
  await tasto(page, "Vedi l'anteprima").click()
  await expect(titolo(page)).toHaveText(/^Stai per scrivere a \d+ persone$/)
  await expect(page.getByRole('button', { name: /^Manda i link a \d+ persone$/ })).toBeVisible()
})

test('le schermate di «Scrivi ai soci» passano la definizione di fatto, anche a 320 px', async ({ page }) => {
  const motore = motoreVero({ sheets: daRinnovare(0, [{ nome: 'Ada' }]), mailRimaste: SCORTA })
  await apri(page, motore)
  await tasto(page, 'Scrivi ai soci').click()
  await tipo(page, "Convocazione dell'Assemblea").check()
  await page.getByLabel("Giorno dell'Assemblea").fill('2026-11-15')
  await page.getByLabel('Oggetto').fill('Convocazione dell’Assemblea')
  await page.getByLabel('Testo', { exact: true }).fill('Ti convochiamo a Cervia, alle 10.')
  await fatto(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fatto(page)
  await page.setViewportSize({ width: 393, height: 852 })

  // L'anteprima con le righe rosse e la casella, dopo un primo invio.
  await tasto(page, "Vedi l'anteprima").click()
  await tasto(page, 'Manda lo stesso').click()
  await expect(page.locator('#stato-invio')).toHaveText(/^Fatto\./)
  await fatto(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fatto(page)
  await page.setViewportSize({ width: 393, height: 852 })
  // Ivo Orlando è da sentire su WhatsApp: l'invio resta aperto, e il modulo sta sotto, chiuso.
  await page.locator('summary', { hasText: 'Prepara un nuovo invio' }).click()
  await tasto(page, "Vedi l'anteprima").click()
  await expect(page.getByLabel('Lo so, voglio mandarlo di nuovo.')).toBeVisible()
  await fatto(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fatto(page)
})

test('la conferma di «Ferma l’invio» passa la definizione di fatto, anche a 320 px', async ({ page }) => {
  await apri(page, motoreVero({ mailRimaste: 102 }))
  await anteprima(page, 'Sollecito della quota')
  await tasto(page, 'Manda a 4 persone').click()
  await tasto(page, "Ferma l'invio").click()
  await expect(titolo(page)).toHaveText("Vuoi fermare l'invio?")
  await fatto(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fatto(page)
})

// --- Quando qualcosa non va: i dati cambiati, la rete che manca, il servizio che non risponde.

/** Una quota pagata, come la scrive la segreteria in «Pagamenti». */
function rigaPagamento(numero: number, anno: number) {
  const pagamento: Record<string, unknown> = {
    id: `P-${anno}-${String(900 + numero).padStart(4, '0')}`,
    'numero socio': numero,
    "vale per l'anno": anno,
    importo: 30,
    data: `${anno}-11-05`,
    modo: 'bonifico',
    riferimento: String(90000 + numero),
    'registrato da': DEMO_OFFICE.treasurer,
    account: 'segreteria.condivisa@example.org',
    'registrato il': `${anno}-11-05`,
    stato: 'registrato',
  }
  return SOCI_SHEETS.payments.columns.map((colonna) => pagamento[colonna] ?? '')
}

const PREVIEW_FAILED =
  "Non siamo riusciti a preparare l'anteprima. Riprova fra un momento. Quello che hai scritto è ancora qui."
const OFFLINE = "Non c'è connessione. Controlla il Wi-Fi o i dati del telefono, poi tocca «Riprova»."

test('i dati cambiati fra l’anteprima e la conferma: non parte niente, e «Rifai l’anteprima» la rifà coi dati nuovi', async ({
  page,
}) => {
  const motore = motoreVero({ mailRimaste: SCORTA })
  await apri(page, motore)
  await anteprima(page, 'Sollecito della quota')
  await expect(titolo(page)).toHaveText('Stai per scrivere a 4 persone')
  // Intanto Marco Bellini paga la quota del 2026: non è più da rinnovare.
  motore.sheets[SOCI_SHEETS.payments.name]?.push(rigaPagamento(2, 2026))
  await tasto(page, 'Manda a 4 persone').click()
  await expect(page.locator('#errore-generale')).toHaveText(
    "I dati sono cambiati dall'anteprima. Rifai l'anteprima prima di mandare.",
  )
  expect(motore.mails).toEqual([])
  expect(motore.invii()).toEqual([])
  await tasto(page, "Rifai l'anteprima").click()
  await expect(titolo(page)).toHaveText('Stai per scrivere a 3 persone')
  await expect(page.getByText('A chi scrivi: Chiara Leone, Giorgio Mancini e Elisa Santoro.')).toBeVisible()
  await tasto(page, 'Manda a 3 persone').click()
  await expect(page.locator('#stato-invio')).toHaveText('Fatto. Hai scritto a 3 persone.')
  expect(motore.mails.map((mail) => mail.to)).not.toContain('marco.bellini@example.org')
  expect(motore.mails).toHaveLength(3)
})

test('«Manda» senza rete non chiama il motore; con la risposta persa la stessa conferma non manda due volte', async ({
  page,
  context,
}) => {
  const motore = motoreVero({ mailRimaste: SCORTA })
  const { chiamate } = await apri(page, motore)
  const conferme = () => chiamate.filter((c) => c.nome === 'officeWriteSend').map((c) => c.argomento as { key: string })
  await anteprima(page, 'Sollecito della quota')
  const manda = tasto(page, 'Manda a 4 persone')

  await context.setOffline(true)
  await manda.click()
  await expect(page.locator('#errore-generale')).toHaveText(
    "Non c'è connessione. Non è partito niente. Quello che hai scritto è ancora qui: riprova.",
  )
  expect(conferme()).toHaveLength(0)
  await expect(manda).toBeEnabled()
  await context.setOffline(false)

  // Il motore manda, poi la risposta si perde: la pagina non sa com'è andata, e lo dice.
  motore.guasta('officeWriteSend', 'dopo')
  await manda.click()
  await expect(page.locator('#errore-generale')).toHaveText(
    'Non siamo sicuri che sia partito. Guarda «Oggi» prima di riprovare. Se ripeti la stessa conferma non si manda due volte.',
  )
  expect(motore.mails).toHaveLength(4)
  await expect(manda).toBeEnabled()
  await expect(manda).toHaveText('Manda a 4 persone')
  // Ripetuta, la stessa conferma (la stessa chiave) dice com'è andata e non manda niente di nuovo.
  await manda.click()
  await expect(page.locator('#stato-invio')).toHaveText('Fatto. Hai scritto a 4 persone.')
  expect(motore.mails).toHaveLength(4)
  expect(motore.invii()).toHaveLength(4)
  const chiavi = conferme().map((c) => c.key)
  expect(chiavi).toHaveLength(2)
  expect(chiavi[1]).toBe(chiavi[0])
})

test('l’anteprima che non arriva, per il servizio o la rete: l’errore, e ciò che hai scritto resta', async ({
  page,
  context,
}) => {
  const motore = motoreVero({ mailRimaste: SCORTA })
  await apri(page, motore)
  await tasto(page, 'Scrivi ai soci').click()
  await tipo(page, 'Sollecito della quota').check()
  await page.getByLabel('Oggetto').fill('La quota del 2026')
  const vedi = tasto(page, "Vedi l'anteprima")

  motore.guasta('officeWritePreview')
  await vedi.click()
  await expect(page.locator('#errore-anteprima')).toHaveText(PREVIEW_FAILED)
  await expect(page.getByLabel('Oggetto')).toHaveValue('La quota del 2026')
  await expect(vedi).toBeEnabled()

  await context.setOffline(true)
  await vedi.click()
  await expect(page.locator('#errore-anteprima')).toHaveText(OFFLINE)
  await context.setOffline(false)

  await vedi.click()
  await expect(titolo(page)).toHaveText('Stai per scrivere a 4 persone')
  await expect(page.getByText('Oggetto: La quota del 2026')).toBeVisible()
  expect(motore.mails).toEqual([])
})

test('in «Da sentire su WhatsApp» il messaggio che non arriva e la riga non segnata si possono riprovare', async ({
  page,
}) => {
  const motore = motoreVero({ sheets: daRinnovare(0, [{ nome: 'Ada' }]), mailRimaste: SCORTA })
  await apri(page, motore)
  await anteprima(page, 'Sollecito della quota')
  await tasto(page, 'Manda a 4 persone').click()
  const ada = page.locator('section.da-sentire article', { hasText: 'Ada Zulu0' })
  const errore = page.locator('#errore-sentire-200')
  const segnate = () => motore.invii().filter((riga) => riga.canale === 'WhatsApp')

  motore.guasta('officeWriteWhatsApp')
  const copia = ada.getByRole('button', { name: 'Copia il messaggio per WhatsApp' })
  await copia.click()
  await expect(errore).toHaveText('Non sono riuscito a preparare il messaggio. Riprova fra un momento.')
  await expect(copia).toBeEnabled()
  await copia.click()
  await expect(page.getByLabel('Il messaggio per Ada')).toHaveValue(/^Ciao Ada,/)

  motore.guasta('officeWriteMarked')
  const segna = ada.getByRole('button', { name: 'Segna come scritto' })
  await segna.click()
  await expect(errore).toHaveText('Non siamo sicuri che sia stata segnata. Riprova: se è già fatta, non cambia niente.')
  await expect(ada).toBeVisible()
  expect(segnate()).toEqual([])
  await segna.click()
  await expect(page.locator('#sentire-finito')).toHaveText('Nessuno da sentire su WhatsApp.')
  expect(segnate()).toHaveLength(1)
})

test('«Sì, ferma l’invio» senza risposta lo dice, e si può riprovare', async ({ page }) => {
  const motore = motoreVero({ mailRimaste: 102 })
  await apri(page, motore)
  await anteprima(page, 'Sollecito della quota')
  await tasto(page, 'Manda a 4 persone').click()
  await expect(page.locator('#stato-invio')).toHaveText('In pausa')
  await tasto(page, "Ferma l'invio").click()
  motore.guasta('officeWriteStop')
  const ferma = tasto(page, "Sì, ferma l'invio")
  await ferma.click()
  await expect(page.locator('#errore-generale')).toHaveText(
    "Non siamo sicuri che si sia fermato. Guarda «Scrivi ai soci»: se l'ultimo invio dice «Fermato», è fermo. Se non lo dice, riprova.",
  )
  await expect(titolo(page)).toHaveText("Vuoi fermare l'invio?")
  await expect(ferma).toBeEnabled()
  await ferma.click()
  await expect(page.locator('#stato-invio')).toHaveText('Fermato')
})
