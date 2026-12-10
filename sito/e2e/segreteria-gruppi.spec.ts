// TSd: la pagina della segreteria si apre su «Oggi», con le voci Oggi, Soci, Pagamenti, Messaggi, e le parti di «Oggi» e
// di «Pagamenti» sono gruppi che si aprono, come nella Riservata: chiusi all'arrivo, col numero e, col triangolo, ciò
// che dentro chiede di agire (in rosso) o è da guardare (a inchiostro). Le cinque parti di controllo di «Oggi» stanno in
// «Come sta la Bussola». Le prove seguono i criteri di docs/tappe.md, «TSd»; il giorno pieno è quello su cui TSd ha
// misurato «Oggi» lungo 11,5 schermate a 360 × 640.
import { SHEETS } from '../../motore/src/content.ts'
import { demoSheets } from '../../motore/src/demo.ts'
import { DEMO_OFFICE } from '../../motore/src/demo-soci.ts'
import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { contenutiPieni } from './giorno-pieno.ts'
import { apriGruppo, gruppo, testata } from './gruppi.ts'
import { apriSegreteria } from './segreteria-finta.ts'
import { ACCOUNT, ADESSO, motoreVero } from './segreteria-motore.ts'
import { countLimits } from './tetti.ts'

const titolo = (page: Page) => page.getByRole('heading', { level: 1 })
const voce = (page: Page, nome: string) => page.locator('.sezioni button', { hasText: nome })
const tasto = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const esito = (page: Page) => page.locator('main > p[role="status"]')
/** I titoli dei gruppi di primo piano, e quelli dentro «Come sta la Bussola». */
const testate = (page: Page) => page.locator('main > details.sezione > summary > .testa')
const testateDentro = (page: Page) => page.locator('#gruppo-bussola > details.sezione > summary > .testa')
/** Quante schermate è lunga la pagina adesso. */
const schermate = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight)
/** Apre ogni gruppo, anche quelli dentro un altro, come se si toccassero tutti i titoli. */
const apriTutti = (page: Page) =>
  page.evaluate(() => {
    for (let giro = 0; giro < 3; giro++)
      for (const details of document.querySelectorAll('main details:not([open])'))
        (details as HTMLDetailsElement).open = true
  })

test('si apre su «Oggi», con le voci Oggi, Soci, Pagamenti, Messaggi; Soci è a un tocco; ricaricata, di nuovo «Oggi»', async ({
  page,
}) => {
  await apriSegreteria(page, motoreVero().rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(page.locator('.sezioni button')).toHaveText([/^Oggi/, 'Soci', 'Pagamenti', 'Messaggi'])
  await expect(voce(page, 'Oggi')).toHaveAttribute('aria-current', 'page')
  await voce(page, 'Soci').click()
  await expect(titolo(page)).toHaveText('Soci')
  await page.reload()
  await expect(titolo(page)).toHaveText('Oggi')
})

test('«Oggi»: i numeri in vista, poi ogni parte in un gruppo chiuso, nell’ordine di prima, e le cinque di controllo in «Come sta la Bussola»', async ({
  page,
}) => {
  await apriSegreteria(page, motoreVero({ contenuti: contenutiPieni() }).rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(page.locator('.numeri')).toBeVisible()
  await expect(testate(page)).toHaveText([
    /^Pagamenti da seguire · \d+$/,
    /^Prossime scadenze · \d+$/,
    /^Impegni · \d+$/,
    /^Da controllare · \d+$/,
    'Mail tornate indietro',
    'Come sta la Bussola',
  ])
  await expect(testateDentro(page)).toHaveText([
    /^Salute · \d+$/,
    'Libro soci nel Drive',
    'Pulizia dei dati scaduti',
    /^Cambi in «Accessi» negli ultimi 30 giorni · \d+$/,
    /^Condivisioni fuori dall'elenco · \d+$/,
  ])
  // Chiusi all'arrivo; nessun titolo di parte fuori dai gruppi; titoli h2, e h3 dentro «Come sta la Bussola»; due piani.
  await expect(page.locator('main details[open]')).toHaveCount(0)
  await expect(page.locator('main > h2')).toHaveCount(0)
  await expect(page.locator('main > details.sezione > summary > h2.testa')).toHaveCount(6)
  await expect(page.locator('#gruppo-bussola > details.sezione > summary > h3.testa')).toHaveCount(5)
  await expect(page.locator('details.sezione details.sezione details.sezione')).toHaveCount(0)
  const tetti = await countLimits(page)
  expect(tetti.sections, 'titoli di parte fuori dai gruppi').toBe(0)
  expect(await page.locator('main > details.sezione').count()).toBeLessThanOrEqual(7)

  await voce(page, 'Pagamenti').click()
  await expect(titolo(page)).toHaveText('Pagamenti')
  await expect(tasto(page, 'Registra un pagamento')).toBeVisible()
  await expect(testate(page)).toHaveText([
    /^Da abbinare · \d+$/,
    /^In attesa del tesoriere · \d+$/,
    /^Contanti da consegnare · \d+$/,
    'Estratto conto',
  ])
  // Al segretario, che non conferma, anche «In attesa del tesoriere» è chiuso.
  await expect(page.locator('main details[open]')).toHaveCount(0)
  expect((await countLimits(page)).sections).toBe(0)
})

/** Un giorno pieno con un avviso per ogni parte che ne ha: condivisioni fuori dall'elenco e un controllo fermo, la
 *  copia del libro soci non riuscita, la pulizia non riuscita dappertutto, i numeri dei soci che non arrivano alla
 *  Riservata, una mail tornata da correggere e una dall'indirizzo non riconosciuto, da guardare. */
function motoreConAvvisi() {
  const impronta = (email: string) => createHash('sha256').update(email, 'utf8').digest('hex').slice(0, 16)
  return motoreVero({
    contenuti: contenutiPieni(),
    pubblicazione: { pendingSince: '2026-11-01', error: 'Cloudflare non risponde.' },
    condivisioni: {
      checkedOn: '2026-11-01',
      findings: [
        { where: 'il Foglio soci', account: 'qualcuno@example.org', access: 'modifica' },
        { where: 'la cartella «Bussola»', account: 'chiunque abbia il link', access: 'lettura' },
      ],
    },
    libro: { savedOn: '2026-10-01', url: '', failedOn: '2026-11-01', error: 'Drive non risponde' },
    pulizia: { month: '2026-11', ranOn: '2026-11-01', applied: false, counts: [], kept: [], failed: ['«Invii»'] },
    rimbalzi: {
      checkedAt: '2026-11-05T08:40:00.000Z',
      triedAt: '2026-11-05T08:40:00.000Z',
      failed: false,
      capped: false,
      bounces: [
        { id: 'm1', day: '2026-11-05', status: '5.1.1', members: ['2'], print: impronta('marco.bellini@example.org') },
        { id: 'm2', day: '2026-11-04', status: '', members: [], print: '', noAddress: true },
      ],
    },
  })
}

test('sul titolo il numero e le parole: ciò che dentro è rosso o col triangolo si legge anche da chiuso', async ({
  page,
}) => {
  await apriSegreteria(page, motoreConAvvisi().rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  // Le testate intere, coi numeri e le parole sotto, come le legge il lettore di schermo: le virgole, nascoste a chi
  // vede, staccano il numero dalle parole («12, 4 in ritardo» e non «12 4 in ritardo»).
  const testo = (nome: string) =>
    testata(page, nome).evaluate((el) => (el as HTMLElement).innerText.replace(/\s+/g, ' ').replace(/ ,/g, ','))
  expect(await testo('Mail tornate indietro')).toBe('Mail tornate indietro · 2, 1 da correggere, 1 da guardare')
  expect(await testo('Prossime scadenze')).toBe('Prossime scadenze · 12, 4 in ritardo, 1 senza nessuno')
  expect(await testo('Come sta la Bussola')).toBe('Come sta la Bussola, 4 da sistemare, 2 da guardare')
  // I titoli dei cinque gruppi di dentro si leggono, come si vedono, aperto quello di fuori.
  await testata(page, 'Come sta la Bussola').click()
  expect(await testo('Salute')).toMatch(/^Salute · \d+, 1 da sistemare$/)
  expect(await testo('Libro soci nel Drive')).toBe('Libro soci nel Drive, 1 da sistemare')
  expect(await testo('Pulizia dei dati scaduti')).toBe('Pulizia dei dati scaduti, 1 da guardare')
  expect(await testo("Condivisioni fuori dall'elenco")).toBe(
    "Condivisioni fuori dall'elenco · 2, 2 da togliere, 1 da guardare",
  )
  // Il rosso sempre col triangolo; ciò che è da guardare a inchiostro, col triangolo.
  await expect(testata(page, 'Prossime scadenze').locator('.stato.bad .tri')).toHaveCount(2)
  await expect(testata(page, 'Come sta la Bussola').locator('.stato.warn .tri')).toHaveCount(1)
  // Il rovescio: in ogni gruppo, se dentro c'è del rosso, c'è anche sul titolo; e così ciò che è da guardare.
  const gruppi = await page.locator('main details.sezione').evaluateAll((elenco) =>
    elenco.map((details) => {
      const dentro = [...details.children].filter((figlio) => figlio.tagName !== 'SUMMARY')
      const conta = (sel: string) =>
        dentro.reduce((n, figlio) => n + (figlio.matches(sel) ? 1 : 0) + figlio.querySelectorAll(sel).length, 0)
      const sopra = details.querySelector(':scope > summary')!
      return {
        id: details.id,
        rossiDentro: conta('.stato.bad'),
        rossiSopra: sopra.querySelectorAll('.stato.bad').length,
        daGuardareDentro: conta('.stato.warn > .tri'),
        daGuardareSopra: sopra.querySelectorAll('.stato.warn > .tri').length,
      }
    }),
  )
  expect(gruppi.length).toBeGreaterThan(10)
  for (const g of gruppi) {
    if (g.rossiDentro) expect(g.rossiSopra, `${g.id}: il rosso di dentro`).toBeGreaterThan(0)
    if (g.daGuardareDentro) expect(g.daGuardareSopra, `${g.id}: ciò che è da guardare`).toBeGreaterThan(0)
  }
})

test('ogni cosa contata in «N da guardare», sotto «Oggi», si legge sul titolo di un gruppo', async ({ page }) => {
  await apriSegreteria(page, motoreConAvvisi().rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  // Parte per parte, dai soli titoli, anche chiusi: 2 condivisioni, 4 scadenze in ritardo, i numeri che non arrivano
  // alla Riservata (in «Salute»), la copia del libro soci, la mail da correggere; e la registrazione ferma, se c'è.
  await expect(testata(page, "Condivisioni fuori dall'elenco")).toContainText('2 da togliere')
  await expect(testata(page, 'Prossime scadenze')).toContainText('4 in ritardo')
  await expect(testata(page, 'Salute')).toContainText('1 da sistemare')
  await expect(gruppo(page, 'Salute')).toContainText('non arrivano alla Riservata')
  await expect(testata(page, 'Libro soci nel Drive')).toContainText('1 da sistemare')
  await expect(testata(page, 'Mail tornate indietro')).toContainText('1 da correggere')
  const ferma = ((await testata(page, 'Pagamenti da seguire').textContent()) ?? '').includes('nessuna registrazione da')
  await expect(voce(page, 'Oggi')).toHaveText(`Oggi · ${2 + 4 + 1 + 1 + 1 + (ferma ? 1 : 0)} da guardare`)
})

/** Che cosa conta il numero sul titolo, gruppo per gruppo: le righe dell'elenco che ha dentro. */
const RIGHE: Record<string, string> = {
  'Prossime scadenze': '.riga',
  Impegni: '.riga',
  'Da controllare': 'li',
  'Mail tornate indietro': 'ul.nonpartite > li',
  Salute: '.riga',
  'Cambi in «Accessi» negli ultimi 30 giorni': '.riga',
  "Condivisioni fuori dall'elenco": '.riga',
  'Da abbinare': '.riga',
  'In attesa del tesoriere': 'article.card',
  'Contanti da consegnare': 'article.card',
}

/** I gruppi col numero sul titolo: il nome, il numero e quante righe hanno dentro (-1 se non si sa cosa contare). */
const numeriERighe = (page: Page) =>
  page.locator('main details.sezione').evaluateAll(
    (elenco, righe: Record<string, string>) =>
      elenco.flatMap((details) => {
        const testa = details.querySelector(':scope > summary > .testa')?.textContent ?? ''
        const [, nome = '', numero] = /^(.*?)(?: · (\d+))?$/.exec(testa) ?? []
        if (numero === undefined) return []
        const sel = righe[nome]
        const dentro = [...details.children].filter((figlio) => figlio.tagName !== 'SUMMARY')
        const conta = sel
          ? dentro.reduce((n, figlio) => n + (figlio.matches(sel) ? 1 : 0) + figlio.querySelectorAll(sel).length, 0)
          : -1
        return [{ nome, numero: Number(numero), righe: conta }]
      }),
    RIGHE,
  )

test('il numero sul titolo è quello delle righe dentro; quello di «Pagamenti da seguire», la somma dei tre di «Pagamenti»', async ({
  page,
}) => {
  await apriSegreteria(page, motoreConAvvisi().rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  const oggi = await numeriERighe(page)
  const daSeguire = oggi.find((g) => g.nome === 'Pagamenti da seguire')
  await voce(page, 'Pagamenti').click()
  await expect(titolo(page)).toHaveText('Pagamenti')
  const pagamenti = await numeriERighe(page)
  expect(pagamenti.map((g) => g.nome)).toEqual(['Da abbinare', 'In attesa del tesoriere', 'Contanti da consegnare'])
  expect(daSeguire?.numero).toBe(pagamenti.reduce((n, g) => n + g.numero, 0))
  const contati = [...oggi.filter((g) => g !== daSeguire), ...pagamenti]
  expect(contati.length).toBeGreaterThanOrEqual(9)
  for (const g of contati) expect(g.righe, `${g.nome} · ${g.numero}`).toBe(g.numero)
  // Che non siano tutti a zero: nel giorno pieno quasi ogni gruppo ha le sue righe.
  expect(contati.filter((g) => g.numero > 0).length).toBeGreaterThanOrEqual(5)
})

test('«Mail tornate indietro» senza numero finché il controllo non è riuscito una volta: quante sono non si sa', async ({
  page,
}) => {
  await apriSegreteria(
    page,
    motoreVero({
      rimbalzi: { checkedAt: '', triedAt: '2026-11-05T08:40:00.000Z', failed: true, capped: false, bounces: [] },
    }).rispondi,
  )
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(testata(page, 'Mail tornate indietro').locator('.testa')).toHaveText('Mail tornate indietro')
  await expect(testata(page, 'Mail tornate indietro').locator('.stato.warn .tri')).toHaveCount(1)
})

test('«Impegni» senza numero quando nessun impegno è preso: il numero conta il loro elenco, che allora non c’è', async ({
  page,
}) => {
  const contenuti = demoSheets(ADESSO)
  contenuti[SHEETS.commitments.name] = [[...SHEETS.commitments.columns]]
  await apriSegreteria(page, motoreVero({ contenuti }).rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(testata(page, 'Impegni').locator('.testa')).toHaveText('Impegni')
  await expect(await apriGruppo(page, 'Impegni')).toContainText('Impegni da scrivere: 0')
})

test('un gruppo aperto resta aperto dopo «Fatta» e tornando a «Oggi»; ricaricata la pagina, è chiuso', async ({
  page,
}) => {
  await apriSegreteria(page, motoreVero({ contenuti: contenutiPieni() }).rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  const scadenze = gruppo(page, 'Prossime scadenze')
  // Due tocchi dall'apertura: il titolo del gruppo, poi «Fatta».
  await testata(page, 'Prossime scadenze').click()
  await scadenze
    .locator('.riga', { hasText: 'Rendiconto del cinque per mille' })
    .getByRole('button', { name: 'Fatta' })
    .click()
  await expect(esito(page)).toHaveText('«Rendiconto del cinque per mille» segnata fatta il 05/11/2026.')
  // Il fuoco sulla riga dell'esito, che il lettore di schermo legge: da lì riprende il Tab.
  await expect(esito(page)).toBeFocused()
  await expect(scadenze).toHaveAttribute('open', '')
  await expect(gruppo(page, 'Da controllare')).not.toHaveAttribute('open')
  await voce(page, 'Soci').click()
  await expect(titolo(page)).toHaveText('Soci')
  await voce(page, 'Oggi').click()
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(scadenze).toHaveAttribute('open', '')
  // Chiuso a mano resta chiuso.
  await testata(page, 'Prossime scadenze').click()
  await voce(page, 'Pagamenti').click()
  await voce(page, 'Oggi').click()
  await expect(scadenze).not.toHaveAttribute('open')
  // Aperto senza tocco, come fa la ricerca nella pagina del browser con un gruppo chiuso: anche così resta aperto.
  const controllare = gruppo(page, 'Da controllare')
  await controllare.evaluate((details) => ((details as HTMLDetailsElement).open = true))
  await voce(page, 'Soci').click()
  await expect(titolo(page)).toHaveText('Soci')
  await voce(page, 'Oggi').click()
  await expect(controllare).toHaveAttribute('open', '')
  await testata(page, 'Prossime scadenze').click()
  await page.reload()
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(scadenze).not.toHaveAttribute('open')
})

test('al tesoriere «In attesa del tesoriere» è già aperto: «Conferma» a due tocchi dall’apertura', async ({ page }) => {
  await apriSegreteria(page, motoreVero({ email: ACCOUNT.condiviso }).rispondi)
  await expect(titolo(page)).toHaveText('Chi sei?')
  await tasto(page, DEMO_OFFICE.treasurer).click()
  await expect(titolo(page)).toHaveText('Oggi')
  await voce(page, 'Pagamenti').click()
  const attesa = gruppo(page, 'In attesa del tesoriere')
  await expect(attesa).toHaveAttribute('open', '')
  await expect(page.locator('main details[open]')).toHaveCount(1)
  await attesa.getByRole('button', { name: 'Conferma' }).first().click()
  await expect(esito(page)).toHaveText(/ confermato: conta da adesso\.$/)
  await expect(esito(page)).toBeFocused()
  // Resta aperto anche quando non c'è più niente da confermare: si chiude solo toccandolo.
  await expect(attesa).toHaveAttribute('open', '')
})

// Dal collaudo di TSd: sull'account condiviso, dopo «Cambia», «In attesa del tesoriere» restava aperto a chi non può
// confermare, perché i gruppi ricordati erano quelli della persona di prima. Un'altra persona è un altro arrivo.
test('cambiata la persona con «Cambia», i gruppi ripartono chiusi: «In attesa del tesoriere» si apre solo a chi conferma', async ({
  page,
}) => {
  const cambia = () => page.locator('#sei').getByRole('button', { name: 'Cambia', exact: true }).click()
  await apriSegreteria(page, motoreVero({ email: ACCOUNT.condiviso }).rispondi)
  await tasto(page, DEMO_OFFICE.treasurer).click()
  await expect(titolo(page)).toHaveText('Oggi')
  await voce(page, 'Pagamenti').click()
  const attesa = gruppo(page, 'In attesa del tesoriere')
  await expect(attesa).toHaveAttribute('open', '')
  await voce(page, 'Oggi').click()
  await apriGruppo(page, 'Prossime scadenze')
  await cambia()
  await expect(titolo(page)).toHaveText('Chi sei?')
  await tasto(page, DEMO_OFFICE.partTime).click()
  await expect(titolo(page)).toHaveText('Oggi')
  await expect(page.locator('main details[open]')).toHaveCount(0)
  await voce(page, 'Pagamenti').click()
  await expect(page.locator('main details[open]')).toHaveCount(0)
  // La part-time lo apre e lo richiude: al tesoriere che torna si apre lo stesso, come all'arrivo.
  await apriGruppo(page, 'In attesa del tesoriere')
  await expect(attesa.getByRole('button', { name: 'Conferma' })).toHaveCount(0)
  await testata(page, 'In attesa del tesoriere').click()
  await expect(attesa).not.toHaveAttribute('open')
  await cambia()
  await tasto(page, DEMO_OFFICE.treasurer).click()
  await expect(titolo(page)).toHaveText('Pagamenti')
  await expect(attesa).toHaveAttribute('open', '')
  await expect(page.locator('main details[open]')).toHaveCount(1)
})

test('da tastiera: il titolo è un punto solo nel giro del Tab, alto almeno 44 px; Invio apre e Spazio chiude', async ({
  page,
}) => {
  await apriSegreteria(page, motoreVero({ contenuti: contenutiPieni() }).rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  const scadenze = testata(page, 'Prossime scadenze')
  await testata(page, 'Pagamenti da seguire').focus()
  await page.keyboard.press('Tab')
  await expect(scadenze).toBeFocused()
  // Il fuoco a inchiostro, che rientra nella testata.
  const fuoco = await scadenze.evaluate((el) => {
    const s = getComputedStyle(el)
    return { stile: s.outlineStyle, spessore: s.outlineWidth }
  })
  expect(fuoco.stile).not.toBe('none')
  expect(parseFloat(fuoco.spessore)).toBeGreaterThanOrEqual(2)
  await page.keyboard.press('Enter')
  await expect(gruppo(page, 'Prossime scadenze')).toHaveAttribute('open', '')
  await page.keyboard.press('Space')
  await expect(gruppo(page, 'Prossime scadenze')).not.toHaveAttribute('open')
  for (const t of await page.locator('main details.sezione > summary:visible').all())
    expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  // Il nome resta un titolo, col numero dentro.
  await expect(page.getByRole('heading', { level: 2, name: /^Prossime scadenze · 12$/ })).toBeVisible()
})

test.describe('al telefono piccolo, 360 × 640', () => {
  test.use({ viewport: { width: 360, height: 640 } })

  test('«Oggi» e «Pagamenti» del giorno pieno stanno in 3 schermate, coi gruppi chiusi', async ({ page }) => {
    await apriSegreteria(page, motoreVero({ contenuti: contenutiPieni() }).rispondi)
    await expect(titolo(page)).toHaveText('Oggi')
    expect(await schermate(page)).toBeLessThanOrEqual(3)
    await voce(page, 'Pagamenti').click()
    await expect(titolo(page)).toHaveText('Pagamenti')
    expect(await schermate(page)).toBeLessThanOrEqual(3)
  })
})

test.describe('col testo al 200%: 160 px a due pixel per punto', () => {
  test.use({ viewport: { width: 160, height: 320 }, deviceScaleFactor: 2 })

  test('niente sborda di lato in «Oggi» e in «Pagamenti», coi gruppi chiusi e aperti', async ({ page }) => {
    await apriSegreteria(page, motoreConAvvisi().rispondi)
    await expect(titolo(page)).toHaveText('Oggi')
    const sborda = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(await sborda(), 'Oggi, chiusi').toBe(false)
    await apriTutti(page)
    expect(await sborda(), 'Oggi, aperti').toBe(false)
    await voce(page, 'Pagamenti').click()
    await expect(titolo(page)).toHaveText('Pagamenti')
    expect(await sborda(), 'Pagamenti, chiusi').toBe(false)
    await apriTutti(page)
    expect(await sborda(), 'Pagamenti, aperti').toBe(false)
  })
})

test('con «riduci movimento» il segno non gira e il contenuto del gruppo non scende', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await apriSegreteria(page, motoreVero().rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  await testata(page, 'Prossime scadenze').click()
  const moto = await gruppo(page, 'Prossime scadenze').evaluate((details) => ({
    segno: getComputedStyle(details.querySelector(':scope > summary')!, '::before').transitionDuration,
    contenuto: getComputedStyle(details.querySelector(':scope > :not(summary)')!).animationName,
  }))
  expect(moto).toEqual({ segno: '0s', contenuto: 'none' })
})

test('coi colori forzati (Windows ad alto contrasto) il segno ha il colore del testo e i fili restano', async ({
  page,
  browserName,
}) => {
  // Safari non ha i colori forzati di Windows.
  test.skip(browserName !== 'chromium', 'i colori forzati ci sono solo in Chromium')
  await page.emulateMedia({ forcedColors: 'active' })
  await apriSegreteria(page, motoreVero().rispondi)
  await expect(titolo(page)).toHaveText('Oggi')
  await testata(page, 'Prossime scadenze').click()
  const colori = await gruppo(page, 'Prossime scadenze').evaluate((details) => {
    const prima = getComputedStyle(details.querySelector(':scope > summary')!, '::before')
    return {
      segno: prima.borderRightColor,
      testo: getComputedStyle(details.querySelector(':scope > summary')!).color,
      filo: getComputedStyle(details).borderTopColor,
      fondo: getComputedStyle(document.body).backgroundColor,
    }
  })
  expect(colori.segno).toBe(colori.testo)
  expect(colori.filo).not.toBe(colori.fondo)
  expect(colori.filo).not.toBe('rgba(0, 0, 0, 0)')
})
