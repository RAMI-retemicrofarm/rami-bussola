import { expect, test } from '@playwright/test'
import { DEMO_EMAILS } from '../../motore/src/demo.ts'
import { DEMO_LINKS } from '../../motore/src/demo-soci.ts'
import { expectDefinitionOfDone } from './fatto.ts'
import { BETA_FEEDBACK_URL } from './riscontri.ts'
import { enterFromLink, enterWithoutScript, membersHost, personalLink } from './soci-entrati.ts'

// La porta dei soci (T9, ADR 0003), nel browser: dal link personale alla Home in due tocchi, e cosa vede chi ha un
// link che non va. I link sono quelli inventati del seed locale.
const NO_SCRIPT = 'Questo browser non riesce ad aprire il link. Aprilo con Chrome o Safari.'
const ASK_BELOW = 'Se non ci riesci, chiedi qui sotto un link nuovo.'
const year = new Date().getFullYear()

test.use(membersHost)

test.describe('il socio col link buono', () => {
  test('dal link alla Home ci sono due tocchi: il link, poi «Entra nella Bussola»', async ({ page }) => {
    // Tocco 1: il link nella mail o su WhatsApp.
    await page.goto(personalLink(DEMO_LINKS.member.key))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ciao! Tocca il tasto per entrare.')
    await expect(page.getByText(NO_SCRIPT)).toBeHidden()
    await expect(page.getByText('Non serve nessuna password.')).toBeVisible()
    await expect(page.getByText('tocca i tre puntini e scegli «Apri nel browser»')).toBeVisible()
    // Con la chiave intera conta solo «Entra nella Bussola».
    await expect(page.getByRole('button', { name: 'Mandami un nuovo link' })).toBeHidden()
    await expect(page.locator('nav.barra')).toHaveCount(0)
    // Tocco 2.
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page).toHaveURL(/:8788\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bussola')
    await expect(page.locator('nav.barra a')).toHaveText(['Home', 'Cantieri', 'Gruppi', 'Impegni', 'Io'])
  })

  test('dopo «Entra nella Bussola» l’indirizzo non ha più #t=, né mentre parte la richiesta né tornando indietro', async ({
    page,
  }) => {
    const key = DEMO_LINKS.member.key
    const seen: { address: string; body: string | null }[] = []
    await page.route('**/entra', async (route) => {
      if (route.request().method() === 'POST') seen.push({ address: page.url(), body: route.request().postData() })
      await route.continue()
    })
    await page.goto(personalLink(key))
    expect(page.url()).toContain(`#t=${key}`)
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page).toHaveURL(/:8788\/$/)
    // La chiave è partita nel corpo della POST, e in quel momento l'indirizzo era già pulito.
    expect(seen).toEqual([{ address: 'http://localhost:8788/entra', body: `t=${key}` }])

    await page.goBack()
    await expect(page).toHaveURL(/\/entra$/)
    expect(page.url()).not.toContain('#')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sei già dentro')
  })

  test('la richiesta di «Entra nella Bussola» dice da dove parte: Origin è l’indirizzo della Bussola, non «null»', async ({
    page,
  }) => {
    // Gli iPhone fermi a iOS 15 non mandano Sec-Fetch-Site, e lì la protezione delle POST guarda solo Origin. Con
    // `Referrer-Policy: no-referrer` il browser ci scrive «null», e «Entra nella Bussola» verrebbe rifiutato ogni
    // volta: per questo sugli indirizzi dei soci vale `same-origin`.
    await page.goto(personalLink(DEMO_LINKS.member.key))
    const [request] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/entra'),
      page.getByRole('button', { name: 'Entra nella Bussola' }).click(),
    ])
    await expect(page).toHaveURL(/:8788\/$/)
    expect((await request.allHeaders()).origin).toBe('http://localhost:8788')
  })

  test('un secondo tocco su «Entra nella Bussola», mentre la richiesta è in viaggio, non ne fa partire un’altra', async ({
    page,
  }) => {
    let posts = 0
    await page.route('**/entra', async (route) => {
      if (route.request().method() === 'POST') {
        posts += 1
        await new Promise((resolve) => setTimeout(resolve, 900))
      }
      await route.continue().catch(() => {})
    })
    await page.goto(personalLink(DEMO_LINKS.member.key))
    // I due tocchi vanno col mouse, alle coordinate del tasto: mentre la richiesta è in viaggio Playwright non
    // lascia usare i suoi cercatori. A due tocchi attaccati il browser manda da sé una richiesta sola: qui il
    // secondo arriva dopo 300 ms, come da chi ha poca rete e ritocca.
    const box = await page.locator('#entra button').boundingBox()
    if (!box) throw new Error('il tasto non c’è')
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    await page.mouse.click(x, y)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await page.mouse.click(x, y)
    await expect(page).toHaveURL(/:8788\/$/)
    expect(posts).toBe(1)
  })

  test('se la risposta tarda il tasto dice «Un attimo…», dopo 8 secondi la pagina lo dice, e un link toccato di nuovo rimette il tasto', async ({
    page,
  }) => {
    const key = DEMO_LINKS.member.key
    await page.clock.install()
    await page.goto(personalLink(key))
    // La richiesta qui non parte: mentre è in viaggio Chromium non lascia leggere la pagina. Lo script di /entra fa
    // tutto il suo, e in più conta quante richieste sarebbero partite.
    await page.evaluate(() => {
      const sent = { count: 0 }
      Object.assign(window, { sent })
      document.getElementById('entra')?.addEventListener('submit', (event) => {
        if (!event.defaultPrevented) sent.count += 1
        event.preventDefault()
      })
    })
    const button = page.locator('#entra button')
    // La stessa riga c'è anche in «Mandami un nuovo link»: qui conta quella del tasto «Entra nella Bussola».
    const slow = page.locator('#entra-chiave').getByText('Ci mette più del solito. Aspetta ancora un momento.')
    await button.dblclick()
    await expect(button).toHaveText('Entra nella Bussola')
    expect(page.url()).not.toContain('#')
    await page.clock.fastForward(1100)
    await expect(button).toHaveText('Un attimo…')
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    await expect(slow).toBeHidden()
    await page.clock.fastForward(8000)
    await expect(slow).toBeVisible()
    await expect(slow).toHaveAttribute('role', 'status')
    // Il tasto che aspetta non è spento del tutto: chi usa la tastiera o lo screen reader ci può ancora stare sopra.
    await button.focus()
    await expect(button).toBeFocused()
    expect(await page.evaluate(() => (window as unknown as { sent: { count: number } }).sent.count)).toBe(1)

    // Il link toccato di nuovo, con la pagina ancora lì: il tasto torna com'era, e si può riprovare.
    await page.evaluate((again) => {
      location.hash = `t=${again}`
    }, key)
    await expect(button).toHaveText('Entra nella Bussola')
    await expect(button).not.toHaveAttribute('aria-disabled')
    await expect(slow).toBeHidden()
  })

  test('senza connessione il tocco su «Entra nella Bussola» non butta via il link: la pagina lo dice, e quando la rete torna si entra', async ({
    page,
    context,
  }) => {
    const key = DEMO_LINKS.member.key
    let posts = 0
    page.on('request', (request) => {
      if (request.method() === 'POST') posts += 1
    })
    await page.goto(personalLink(key))
    const button = page.locator('#entra button')
    const offline = page.getByText('Non c’è connessione. Il link resta valido: riprova tra poco.')
    await expect(offline).toBeHidden()
    await context.setOffline(true)
    await button.click()
    await expect(offline).toBeVisible()
    await expect(button).toHaveText('Riprova')
    // Niente è partito, e la chiave è ancora nell'indirizzo: basta ritoccare.
    expect(posts).toBe(0)
    expect(page.url()).toContain(`#t=${key}`)
    await context.setOffline(false)
    await button.click()
    await expect(page).toHaveURL(/:8788\/$/)
    expect(posts).toBe(1)
  })

  test('se dopo il tocco la pagina è ancora lì, il tasto non resta fermo: se cade la rete, o dopo 20 secondi, torna «Riprova», e la chiave non è persa', async ({
    page,
    context,
  }) => {
    const key = DEMO_LINKS.member.key
    await page.clock.install()
    await page.goto(personalLink(key))
    // La richiesta qui non parte (vedi sopra): si segna con quale chiave sarebbe partita, ogni volta.
    await page.evaluate(() => {
      const sent: unknown[] = []
      Object.assign(window, { sent })
      document.getElementById('entra')?.addEventListener('submit', (event) => {
        if (!event.defaultPrevented) sent.push(new FormData(event.currentTarget as HTMLFormElement).get('t'))
        event.preventDefault()
      })
    })
    const sent = () => page.evaluate(() => (window as unknown as { sent: unknown[] }).sent)
    const button = page.locator('#entra button')
    const offline = page.getByText('Non c’è connessione. Il link resta valido: riprova tra poco.')
    await button.click()
    await page.clock.fastForward(1100)
    await expect(button).toHaveText('Un attimo…')

    // La rete cade mentre la richiesta è in viaggio: il tasto torna, e lo dice.
    await context.setOffline(true)
    await expect(button).toHaveText('Riprova')
    await expect(button).not.toHaveAttribute('aria-disabled')
    await expect(offline).toBeVisible()
    await context.setOffline(false)
    await expect(button).toHaveText('Entra nella Bussola')
    // L'indirizzo è già pulito, ma la chiave è ancora nel modulo: il secondo tocco la rimanda.
    expect(page.url()).not.toContain('#')
    await button.click()
    expect(await sent()).toEqual([key, key])

    // Nessun segnale dalla rete, e la pagina è ancora lì dopo 20 secondi: il tasto torna lo stesso.
    await page.clock.fastForward(20_100)
    await expect(button).toHaveText('Riprova')
    await expect(button).not.toHaveAttribute('aria-disabled')
    await expect(offline).toBeVisible()
    await button.click()
    expect(await sent()).toEqual([key, key, key])
  })

  test('in Safari il tasto dice «Un attimo…» anche mentre la richiesta vera è in viaggio', async ({
    page,
    browserName,
  }) => {
    // Solo WebKit: in Chromium, finché la richiesta è trattenuta, la pagina non si lascia leggere da fuori.
    test.skip(browserName !== 'webkit', 'in Chromium la pagina non si legge mentre la richiesta è in viaggio')
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/entra', async (route) => {
      if (route.request().method() === 'POST') await held
      await route.continue()
    })
    await page.goto(personalLink(DEMO_LINKS.member.key))
    const label = () => page.evaluate(() => document.querySelector('#entra button')?.textContent)
    await page.locator('#entra button').click({ noWaitAfter: true })
    expect(await label()).toBe('Entra nella Bussola')
    await expect.poll(label, { timeout: 5000 }).toBe('Un attimo…')
    release()
    await expect(page).toHaveURL(/:8788\/$/)
  })

  test('il telefono si ricorda: una pagina aperta dopo, senza link, si apre', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/cantieri')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cantieri')
    await expect(page.getByRole('heading', { name: 'Rete dei mercati contadini' })).toBeVisible()
  })

  // Nel messaggio per WhatsApp il link è seguito da un punto: se l'app se lo porta dietro, la chiave non va persa.
  for (const tail of ['.', ')', '.)', '&altro=1', '%20'])
    test(`il link seguito da «${tail}» mostra il tasto ed entra`, async ({ page }) => {
      await page.goto(`${personalLink(DEMO_LINKS.member.key)}${tail}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ciao! Tocca il tasto per entrare.')
      await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
      await expect(page).toHaveURL(/:8788\/$/)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bussola')
    })

  test('chi è già dentro e tocca un link nuovo rivede il tasto, ed entra con quello', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto(personalLink(DEMO_LINKS.renewing.key))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ciao! Tocca il tasto per entrare.')
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page).toHaveURL(/:8788\/$/)
    await page.goto('/io')
    await expect(page.getByText(`n. ${DEMO_LINKS.renewing.memberNumber}`)).toBeVisible()
  })

  test('chi è già dentro e apre /entra senza link legge «Sei già dentro», e torna alla Home', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/entra')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sei già dentro')
    await expectDefinitionOfDone(page)
    await page.getByRole('link', { name: 'Vai alla Home' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bussola')
  })

  test('il link toccato di nuovo con la pagina già aperta fa comparire il tasto: cambia solo la parte dopo il #', async ({
    page,
  }) => {
    await page.goto('/entra')
    await expect(page.getByRole('button', { name: 'Entra nella Bussola' })).toBeHidden()
    await page.evaluate((key) => {
      location.hash = `t=${key}`
    }, DEMO_LINKS.member.key)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ciao! Tocca il tasto per entrare.')
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page).toHaveURL(/:8788\/$/)
  })

  test('la fascia «Versione di prova» c’è per il socio entrato, non su /entra', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.member.key))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('.prova')).toHaveCount(0)
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page.locator('header .prova').getByRole('link', { name: 'Dicci com’è andata' })).toHaveAttribute(
      'href',
      BETA_FEEDBACK_URL,
    )
  })

  test('il rappresentante entrato dal suo link da socio non ha i tasti del rappresentante', async ({ page }) => {
    await enterFromLink(page, DEMO_LINKS.rep.key)
    for (const path of ['/', '/cantieri', '/gruppi/GDL-orti']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      for (const name of ['Aggiorna il tuo gruppo', 'Aggiungi un incontro', 'Aggiungi un cantiere'])
        await expect(page.getByRole('link', { name })).toHaveCount(0)
    }
    await expect(page.locator('nav.barra a')).toHaveText(['Home', 'Cantieri', 'Gruppi', 'Impegni', 'Io'])
  })

  test('/entra, col tasto, passa la definizione di fatto', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.member.key))
    await expect(page.getByRole('button', { name: 'Entra nella Bussola' })).toBeVisible()
    await expectDefinitionOfDone(page)
  })
})

test.describe('chi non è entrato', () => {
  test('ogni pagina porta a /entra, che dice di toccare il link ricevuto', async ({ page }) => {
    for (const path of ['/', '/cantieri', '/io', '/gruppi/GDL-orti']) {
      await page.goto(path)
      await expect(page).toHaveURL(/\/entra$/)
    }
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Entra nella Bussola')
    await expect(page.getByText('Per entrare tocca il link che hai ricevuto per mail o su WhatsApp.')).toBeVisible()
    await expect(page.getByText('Non lo trovi? Chiedine uno nuovo qui sotto.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mandami un nuovo link' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Scrivi alla segreteria' })).toHaveCount(0)
    await expect(page.getByText(NO_SCRIPT)).toBeHidden()
    await expect(page.getByText(ASK_BELOW)).toBeHidden()
    await expect(page.getByRole('button', { name: 'Entra nella Bussola' })).toBeHidden()
    await expect(page.locator('nav.barra')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('Scambio di semi')
  })

  test('/entra, senza link, passa la definizione di fatto', async ({ page }) => {
    await page.goto('/entra')
    await expect(page.getByText('Per entrare tocca il link')).toBeVisible()
    await expectDefinitionOfDone(page)
  })

  test('il titolo di /entra, che finisce nell’anteprima delle chat, non dice niente di personale', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.member.key))
    await expect(page).toHaveTitle('Entra nella Bussola')
  })

  test('chi apre /entra al posto della persona, come l’anteprima di WhatsApp, non entra e non riceve cookie', async ({
    page,
  }) => {
    const response = await page.request.get('/entra', { headers: { 'User-Agent': 'WhatsApp/2.23.20.0' } })
    expect(response.status()).toBe(200)
    expect(response.headers()['cache-control']).toBe('no-store')
    expect(response.headers()['set-cookie']).toBeUndefined()
    expect(await page.context().cookies()).toEqual([])
    await page.goto('/')
    await expect(page).toHaveURL(/\/entra$/)
  })

  test('la mail di prova di Access non apre le pagine dei soci', async ({ page }) => {
    await page.setExtraHTTPHeaders({ ...membersHost.extraHTTPHeaders, 'X-Bussola-Prova-Mail': DEMO_EMAILS.board })
    await page.goto('/cantieri')
    await expect(page).toHaveURL(/\/entra$/)
  })
})

test.describe('il link che non va', () => {
  // Uno stesso testo per il link ritirato e per quello sconosciuto: non dà indizi a chi prova.
  const BROKEN: [string, string][] = [
    ['ritirato', personalLink(DEMO_LINKS.retired.key)],
    ['sconosciuto', personalLink('f'.repeat(32))],
  ]
  for (const [name, link] of BROKEN)
    test(`il link ${name} dice «Questo link non funziona più», e non fa entrare`, async ({ page }) => {
      await page.goto(link)
      await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questo link non funziona più')
      await expect(
        page.getByText(
          'Succede quando un link è vecchio o è stato ritirato. Usa l’ultima mail che hai ricevuto, oppure chiedine uno nuovo qui sotto.',
        ),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Mandami un nuovo link' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Scrivi alla segreteria' })).toHaveCount(0)
      await expect(page.locator('nav.barra')).toHaveCount(0)
      await expect(page.locator('.prova')).toHaveCount(0)
      expect(page.url()).not.toContain('#t=')
      await page.goto('/')
      await expect(page).toHaveURL(/\/entra$/)
    })

  test('«Questo link non funziona più» passa la definizione di fatto', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.retired.key))
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questo link non funziona più')
    await expectDefinitionOfDone(page)
  })
})

test.describe('il link arrivato a metà', () => {
  // Dopo `t=` non c'è la chiave intera: la pagina lo dice subito, senza far toccare un tasto che risponderebbe
  // «Questo link non funziona più», e non manda niente al server.
  const CUT: [string, string][] = [
    ['troncato da un’app', personalLink(DEMO_LINKS.member.key.slice(0, 20))],
    ['con una cifra di troppo', personalLink(`${DEMO_LINKS.member.key}0`)],
    ['rimasto senza chiave', personalLink('')],
  ]
  for (const [name, link] of CUT)
    test(`il link ${name} dice «Il link non è arrivato intero», senza il tasto, e non fa entrare`, async ({ page }) => {
      await page.goto(link)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Il link non è arrivato intero')
      await expect(
        page.getByText('Toccalo di nuovo dalla mail o da WhatsApp. Se non va ancora, chiedine uno nuovo qui sotto.'),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Mandami un nuovo link' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Scrivi alla segreteria' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Entra nella Bussola' })).toBeHidden()
      await expect(page.getByText(NO_SCRIPT)).toBeHidden()
      await expect(page.locator('nav.barra')).toHaveCount(0)
      await page.goto('/')
      await expect(page).toHaveURL(/\/entra$/)
    })

  test('il link intero, toccato di nuovo con la pagina ancora aperta, fa comparire il tasto', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.member.key.slice(0, 20)))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Il link non è arrivato intero')
    await page.evaluate((key) => {
      location.hash = `t=${key}`
    }, DEMO_LINKS.member.key)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ciao! Tocca il tasto per entrare.')
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page).toHaveURL(/:8788\/$/)
  })

  test('chi è già dentro e apre un link a metà: «Intanto sei già dentro», col tasto per la Home e senza il modulo', async ({
    page,
  }) => {
    await enterFromLink(page, DEMO_LINKS.member.key)
    await page.goto('/entra#t=abc')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Il link non è arrivato intero')
    await expect(page.getByText('Toccalo di nuovo dalla mail o da WhatsApp. Intanto sei già dentro.')).toBeVisible()
    await expect(page.getByText('chiedine uno nuovo qui sotto')).toBeHidden()
    await expect(page.getByRole('button', { name: 'Mandami un nuovo link' })).toHaveCount(0)
    const home = page.getByRole('link', { name: 'Vai alla Home' })
    await expect(home).toBeVisible()
    await expectDefinitionOfDone(page)
    await home.click()
    await expect(page).toHaveURL(/:8788\/$/)
  })

  test('«Il link non è arrivato intero» passa la definizione di fatto', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.member.key.slice(0, 20)))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Il link non è arrivato intero')
    await expectDefinitionOfDone(page)
  })
})

test.describe('«La tua quota non risulta»', () => {
  const reason = `tesseramento socio ${year} n. ${DEMO_LINKS.lapsed.memberNumber}`

  test('il link giusto di un socio non in regola dice come pagare, con IBAN e causale, e non fa entrare', async ({
    page,
  }) => {
    await page.goto(personalLink(DEMO_LINKS.lapsed.key))
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('La tua quota non risulta')
    await expect(
      page.getByText(
        'Per entrare serve la quota dell’anno: sono 30 €, con un bonifico. Se l’hai già pagata, scrivici: la cerchiamo noi.',
      ),
    ).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Come pagare' })).toBeVisible()
    await expect(page.getByText('IT60 X054 2811 1010 0000 0123 456')).toBeVisible()
    await expect(page.getByText(reason, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copia la causale' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copia l’IBAN' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Scrivi alla segreteria' })).toBeVisible()
    await expect(page.locator('nav.barra')).toHaveCount(0)
    await expect(page.locator('.prova')).toHaveCount(0)
    await page.goto('/')
    await expect(page).toHaveURL(/\/entra$/)
  })

  test('passa la definizione di fatto', async ({ page }) => {
    await page.goto(personalLink(DEMO_LINKS.lapsed.key))
    await page.getByRole('button', { name: 'Entra nella Bussola' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('La tua quota non risulta')
    await expect(page.getByRole('button', { name: 'Copia la causale' })).toBeVisible()
    await expectDefinitionOfDone(page)
  })
})

test.describe('con JavaScript spento', () => {
  test.use({ javaScriptEnabled: false })

  test('/entra dice «Questo browser non riesce ad aprire il link. Aprilo con Chrome o Safari.», senza il tasto', async ({
    page,
  }) => {
    await page.goto(personalLink(DEMO_LINKS.member.key))
    await expect(page.getByText(NO_SCRIPT)).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Entra nella Bussola')
    await expect(page.getByRole('button', { name: 'Entra nella Bussola' })).toBeHidden()
    await expect(page.getByText('Per entrare tocca il link')).toBeHidden()
    // Sotto, «Mandami un nuovo link», che va anche senza JavaScript, e la riga che lo indica.
    await expect(page.getByText(ASK_BELOW)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mandami un nuovo link' })).toBeVisible()
    await expect(page.locator('nav.barra')).toHaveCount(0)
  })

  test('le pagine dei soci si aprono, col cookie', async ({ page }) => {
    await enterWithoutScript(page, DEMO_LINKS.member.key)
    for (const [path, title] of [
      ['/', 'Bussola'],
      ['/cantieri', 'Cantieri'],
      ['/gruppi', 'Gruppi'],
      ['/io', 'Io'],
    ] as const) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
    }
  })
})
