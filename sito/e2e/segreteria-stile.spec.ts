import { expect, test, type Page } from '@playwright/test'
import { DEMO_OFFICE } from '../../motore/src/demo-soci.ts'
import { apriGruppo, gruppo } from './gruppi.ts'
import { apriSegreteria } from './segreteria-finta.ts'
import { ACCOUNT, motoreVero, type MotoreVero } from './segreteria-motore.ts'
import { countLimits } from './tetti.ts'

// Lo stile di casa nella pagina della segreteria (TSc), col motore vero su dati inventati, al 5/11/2026. Su ogni
// schermata principale i tetti della vetrina (tetti.ts), con le righe come le scrive la segreteria: al più un tasto
// pieno, i tasti piccoli di carta, ogni testo rosso col suo triangolo, nessun elenco in una scatola, nessuna scheda
// dentro l'altra, al più tre fondi colorati in vista. Non la quinta sezione: da TSd le parti di «Oggi» e di
// «Pagamenti» sono gruppi che si aprono, provati in segreteria-gruppi.spec.ts. Poi il riquadro
// rosso delle mail non partite, col testo a inchiostro, e il tasto principale che scende di 3 px, fermo con «riduci
// movimento».

/**
 * Le righe di un elenco nella segreteria: `div.riga` e `p.riga`, e le voci degli elenchi. Fuori, per nome, i nomi dentro
 * un avviso (le mail non partite): sono il contenuto di quell'avviso, che i criteri di TSc vogliono col contorno, come
 * la fascia della prova nella vetrina (tetti.ts).
 */
const RIGHE = '.riga, li:not(.avviso li)'
const CHI_SEI = 'bussola.segreteria.chiSei'

const tasto = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const titolo = (page: Page) => page.getByRole('heading', { level: 1 })
const sezione = (page: Page, nome: string) => page.locator('.sezioni button', { hasText: nome }).first()

/** Apre la pagina; con `persona` il «Chi sei?» è già sul dispositivo, come in segreteria.spec.ts. */
async function apri(page: Page, motore: MotoreVero, persona?: string) {
  if (persona)
    await page.addInitScript(
      ([chiave, nome]: [string, string]) => {
        try {
          localStorage.setItem(chiave, nome)
        } catch {
          // about:blank, prima della pagina vera
        }
      },
      [CHI_SEI, persona] as [string, string],
    )
  await apriSegreteria(page, motore.rispondi)
}

/**
 * Apre la pagina e va a Soci. Da TSd la pagina si apre su «Oggi» (scelta del titolare del 2/12/2026): a Soci si arriva
 * con un tocco, come farà la segreteria. Le prove sull'apertura stessa («Chi sei?», l'errore) usano `apri`.
 */
async function apriSoci(page: Page, motore: MotoreVero) {
  await apri(page, motore)
  await expect(titolo(page)).toHaveText('Oggi')
  await sezione(page, 'Soci').click()
  await expect(titolo(page)).toHaveText('Soci')
}

/** I tetti sulla schermata com'è adesso. */
async function expectTetti(page: Page, schermata: string) {
  const tetti = await countLimits(page, RIGHE)
  expect(tetti.filled.length, `${schermata}, tasti pieni: ${tetti.filled.join(' | ')}`).toBeLessThanOrEqual(1)
  expect(tetti.redAlone, `${schermata}, testi rossi senza il triangolo`).toEqual([])
  expect(tetti.boxedLists, `${schermata}, elenchi in una scatola`).toEqual([])
  // Dal 1/12/2026, con l'avviso senza contorno dentro una scheda (scelta del titolare): nessuna scheda dentro l'altra.
  expect(tetti.nested, `${schermata}, schede dentro una scheda`).toEqual([])
  expect(
    tetti.colored.most,
    `${schermata}, fondi colorati in vista a ${tetti.colored.at} px: ${tetti.colored.seen.join(' | ')}`,
  ).toBeLessThanOrEqual(3)
  // I tasti piccoli si ripetono di riga in riga: hanno il fondo della pagina, mai il pieno.
  const miniColorati = await page.locator('.btn.mini:visible:not(:disabled)').evaluateAll((tasti) => {
    const carta = getComputedStyle(document.body).backgroundColor
    return tasti.filter((el) => getComputedStyle(el).backgroundColor !== carta).map((el) => el.textContent?.trim())
  })
  expect(miniColorati, `${schermata}, tasti piccoli non di carta`).toEqual([])
}

/** I tetti con la schermata com'è, poi con ogni elenco chiuso aperto, perché ciò che sta dentro conta quando si apre. */
async function expectTettiChiusiEAperti(page: Page, schermata: string) {
  await expectTetti(page, schermata)
  const aperti = await page.evaluate(() => {
    const chiusi = [...document.querySelectorAll('details')].filter((details) => !details.open)
    for (const details of chiusi) details.open = true
    return chiusi.length
  })
  if (aperti) await expectTetti(page, `${schermata}, cogli elenchi aperti`)
}

async function compila(page: Page) {
  await tasto(page, 'Registra un pagamento').click()
  await page.getByLabel('Socio', { exact: true }).fill('santoro')
  await tasto(page, 'Elisa Santoro · numero 18').click()
  await page.getByLabel('Riferimento del bonifico').fill('4410')
  await tasto(page, 'Continua').click()
  await expect(tasto(page, 'Registra e manda la mail')).toBeVisible()
}

/** Le schermate principali dal segretario: come ci si arriva da Soci. */
const DAL_SEGRETARIO: { schermata: string; vai: (page: Page) => Promise<void> }[] = [
  { schermata: 'Soci', vai: async () => {} },
  {
    schermata: 'la scheda del socio',
    vai: async (page) => {
      await page.locator('.socio', { hasText: 'Chiara Leone' }).click()
      await expect(titolo(page)).toHaveText('Chiara Leone')
    },
  },
  {
    schermata: 'Registra un pagamento, coi campi da correggere',
    vai: async (page) => {
      await tasto(page, 'Registra un pagamento').click()
      await tasto(page, 'Continua').click()
      await expect(page.locator('.errore:not(:empty)').first()).toBeVisible()
    },
  },
  { schermata: 'il riepilogo del pagamento', vai: compila },
  {
    schermata: 'il pagamento registrato',
    vai: async (page) => {
      await compila(page)
      await tasto(page, 'Registra e manda la mail').click()
      await expect(tasto(page, 'Torna ai soci')).toBeVisible()
    },
  },
  {
    schermata: 'Oggi',
    vai: async (page) => {
      // Da TSd la voce «Oggi» è la prima: si cerca per nome.
      await sezione(page, 'Oggi').click()
      await expect(titolo(page)).toHaveText('Oggi')
    },
  },
  {
    schermata: 'Messaggi',
    vai: async (page) => {
      await sezione(page, 'Messaggi').click()
      await expect(titolo(page)).toHaveText('Messaggi')
    },
  },
  {
    schermata: 'Scrivi ai soci',
    vai: async (page) => {
      await tasto(page, 'Scrivi ai soci').click()
      await expect(titolo(page)).toHaveText('Scrivi ai soci')
    },
  },
]

for (const { schermata, vai } of DAL_SEGRETARIO)
  test(`${schermata}: un tasto pieno al più, i piccoli di carta, il rosso col triangolo, gli elenchi senza scatola`, async ({
    page,
  }) => {
    // Da TSd si parte da Soci con un tocco: la pagina si apre su «Oggi».
    await apriSoci(page, motoreVero())
    await vai(page)
    await expectTettiChiusiEAperti(page, schermata)
  })

test('Pagamenti, dal tesoriere coi suoi «Conferma»: gli stessi tetti', async ({ page }) => {
  await apri(page, motoreVero({ email: ACCOUNT.condiviso }), DEMO_OFFICE.treasurer)
  // Da TSd la pagina si apre su «Oggi», e le voci si cercano per nome: Pagamenti è la terza.
  await expect(titolo(page)).toHaveText('Oggi')
  await sezione(page, 'Pagamenti').click()
  await expect(titolo(page)).toHaveText('Pagamenti')
  await expect(tasto(page, 'Conferma').first()).toBeVisible()
  await expectTettiChiusiEAperti(page, 'Pagamenti')
})

test('«Chi sei?» sull’account condiviso: gli stessi tetti', async ({ page }) => {
  await apri(page, motoreVero({ email: ACCOUNT.condiviso }))
  await expect(titolo(page)).toHaveText('Chi sei?')
  await expectTetti(page, '«Chi sei?»')
})

test('l’errore all’apertura, con «Riprova»: gli stessi tetti', async ({ page }) => {
  const motore = motoreVero()
  motore.guasta('officeOpen')
  await apri(page, motore)
  await expect(tasto(page, 'Riprova')).toBeVisible()
  await expectTetti(page, 'l’errore all’apertura')
})

test('due mail che non partono: il riquadro rosso ha il fondo d’errore, il triangolo e tutto il testo a inchiostro; i tetti qui e in «Oggi»', async ({
  page,
}) => {
  const rotte = ['chiara.leone@example.org', 'marco.bellini@example.org']
  // Da TSd «Scrivi ai soci» è a un tocco: la pagina si apre su «Oggi».
  await apriSoci(page, motoreVero({ mailRimaste: 1500, mailRotte: rotte }))
  await tasto(page, 'Scrivi ai soci').click()
  await page.getByRole('radio', { name: /^Sollecito della quota/ }).check()
  await tasto(page, "Vedi l'anteprima").click()
  await tasto(page, 'Manda a 4 persone').click()
  await expect(page.locator('#stato-invio')).toHaveText('Finito. Hai scritto a 2 persone su 4.')
  const riquadro = page.locator('.avviso.rosso')
  await expect(riquadro.getByRole('listitem')).toHaveCount(2)
  await expect(riquadro.locator('.tri')).toHaveCount(1)
  const { fondoDErrore, nonAInchiostro } = await riquadro.evaluate((box) => {
    const root = getComputedStyle(document.documentElement)
    const probe = document.createElement('i')
    document.body.append(probe)
    const colore = (nome: string) => {
      probe.style.color = root.getPropertyValue(nome).trim()
      return getComputedStyle(probe).color
    }
    const inchiostro = colore('--foreground')
    const errore = colore('--error')
    probe.remove()
    const conTesto = [box, ...box.querySelectorAll('*')].filter((el) =>
      [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
    )
    return {
      fondoDErrore: getComputedStyle(box).backgroundColor === errore,
      nonAInchiostro: conTesto
        .filter((el) => getComputedStyle(el).color !== inchiostro)
        .map((el) => el.textContent?.trim()),
    }
  })
  expect(fondoDErrore).toBe(true)
  expect(nonAInchiostro).toEqual([])
  await expectTetti(page, 'l’invio con due mail non partite')
  // In «Oggi» lo stesso riquadro, coi due nomi.
  await tasto(page, 'Torna ai soci').click()
  // Da TSd la voce «Oggi» si cerca per nome, e il riquadro sta nel gruppo «Invii», chiuso all'arrivo: si apre toccando
  // il titolo.
  await sezione(page, 'Oggi').click()
  await expect(titolo(page)).toHaveText('Oggi')
  await apriGruppo(page, 'Invii')
  await expect(gruppo(page, 'Invii').locator('.avviso.rosso').getByRole('listitem')).toHaveCount(2)
  await expectTettiChiusiEAperti(page, '«Oggi» con due mail non partite')
})

/** «Registra un pagamento», il tasto pieno di Soci, premuto e tenuto: quanto si sposta e quanto dura il passaggio. */
async function premiRegistra(page: Page) {
  // Da TSd il tasto sta in Soci, a un tocco: la pagina si apre su «Oggi».
  await apriSoci(page, motoreVero())
  const button = tasto(page, 'Registra un pagamento')
  await expect(button).toBeVisible()
  await button.scrollIntoViewIfNeeded()
  const before = await button.boundingBox()
  const transition = await button.evaluate((element) => getComputedStyle(element).transitionDuration)
  if (!before) throw new Error('il tasto non ha una posizione')
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(300)
  const pressed = await button.boundingBox()
  // Lasciato fuori dal tasto: niente tocco, la pagina resta su Soci.
  await page.mouse.move(1, 1)
  await page.mouse.up()
  if (!pressed) throw new Error('il tasto premuto non ha una posizione')
  return { moved: { x: pressed.x - before.x, y: pressed.y - before.y }, transition }
}

test('il tasto pieno, premuto, scende di 3 px sulla sua ombra', async ({ page }) => {
  const { moved } = await premiRegistra(page)
  expect(moved.x).toBeCloseTo(3, 0)
  expect(moved.y).toBeCloseTo(3, 0)
})

test.describe('coi colori forzati (Windows ad alto contrasto)', () => {
  test.use({ forcedColors: 'active' })

  test('la sezione scelta resta l’unica con la barra; triangoli e forme degli stati restano diversi', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', 'Safari non ha i colori forzati: la prova gira su Android')
    // Da TSd la pagina si apre su «Oggi»: la prova resta su Soci, a un tocco.
    await apriSoci(page, motoreVero())
    const barre = await page
      .locator('.sezioni button')
      .evaluateAll((voci) =>
        voci.map((el) => [el.getAttribute('aria-current'), getComputedStyle(el).borderBottomColor]),
      )
    const scelta = barre.find(([corrente]) => corrente === 'page')?.[1]
    expect(
      barre.filter(([, colore]) => colore === scelta),
      JSON.stringify(barre),
    ).toHaveLength(1)
    // Il triangolo è fatto di bordi: i lati devono restare del colore del fondo, la base dell'inchiostro. Contano gli
    // `span.tri` in vista e il `::before` del numero dei «Non in regola».
    const triangoli = await page.evaluate(() => {
      const lati = (el: Element, dove?: string) => {
        const stile = getComputedStyle(el, dove)
        return { lato: stile.borderLeftColor, base: stile.borderBottomColor }
      }
      const inVista = [...document.querySelectorAll('.tri')].filter((el) => el.getBoundingClientRect().height > 0)
      const numero = document.querySelector('.numeri b.bad')
      return [...inVista.map((el) => lati(el)), ...(numero ? [lati(numero, '::before')] : [])]
    })
    expect(triangoli.length).toBeGreaterThan(2)
    for (const { lato, base } of triangoli) expect(lato).not.toBe(base)
    // Il cerchio pieno è pieno, e il trattino di «Receduto» si vede sul fondo.
    const forme = await page.evaluate(() => {
      const pieno = getComputedStyle(document.querySelector('.dot.pieno') as Element)
      const fondo = getComputedStyle(document.body).backgroundColor
      return {
        pieno: pieno.backgroundColor === pieno.borderBottomColor,
        linea: getComputedStyle(document.querySelector('.linea') as Element).backgroundColor !== fondo,
      }
    })
    expect(forme).toEqual({ pieno: true, linea: true })
  })
})

test.describe('con «riduci movimento»', () => {
  test.use({ reducedMotion: 'reduce' })

  test('il tasto pieno, premuto, resta dov’è, e non ha passaggi', async ({ page }) => {
    const { moved, transition } = await premiRegistra(page)
    expect(moved).toEqual({ x: 0, y: 0 })
    expect(transition.split(',').map((duration) => parseFloat(duration))).toEqual(transition.split(',').map(() => 0))
  })
})
