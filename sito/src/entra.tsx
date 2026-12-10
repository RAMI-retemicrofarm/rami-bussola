// La porta dei soci (T9, ADR 0003): sugli indirizzi dei soci si entra col link personale, senza Access. Il link ha la
// chiave dopo il `#`, che al server non arriva: `/entra` la legge con uno script e la manda con una POST al tocco su
// «Entra nella Bussola». Così chi apre il link al posto della persona (la posta, gli antivirus, l'anteprima di
// WhatsApp, che il 20/11/2026 ha aperto `/entra` due volte da sé) non entra e non consuma niente: una GET non crea
// mai una sessione. Il giro è quello provato sui telefoni con la sonda di docs/prove/2026-11-20-link-dai-telefoni.
import { isLinkKey, romeDate, type SiteDues } from '@bussola/condiviso'
import type { Context, MiddlewareHandler } from 'hono'
import { csrf } from 'hono/csrf'
import { askForLink, doorOf } from './door.ts'
import type { BussolaEnv } from './env.ts'
import { loadEntry, loadLinks, loadSite } from './identity.ts'
import { duesReason, PayDetails } from './io.tsx'
import { saveTally, tallyOf } from './new-link.ts'
import { CONTACT } from './privacy.tsx'
import { onMembersHost } from './security.ts'
import { checkLink, endSession, readSession, sessionMember, sessionSecret, startSession } from './session.ts'
import { formatEuro } from './ui.tsx'
import { afterResponse, countLater, countMember } from './usage.ts'

/** Dove si scrive alla segreteria: il suo Modulo, se il sito ce l'ha; altrimenti la sua casella. */
const officeHref = (officeUrl: string | null | undefined) => officeUrl ?? `mailto:${CONTACT}`

/**
 * «Scrivi alla segreteria». Di carta accanto a un'altra azione; pieno (`primary`) dove è l'azione sola della pagina,
 * perché ogni pagina ha al più un tasto pieno (TSb, `docs/design/principi.md`).
 */
export function WriteToOffice({ officeUrl, primary }: { officeUrl: string | null | undefined; primary?: boolean }) {
  return (
    <a class={primary ? 'btn' : 'btn sec'} href={officeHref(officeUrl)}>
      Scrivi alla segreteria
    </a>
  )
}

/** Ciò che la riga d'errore del modulo può dire: la mail senza `@`, la richiesta non partita, troppe richieste. */
const NEW_LINK_ERRORS = {
  'no-at': 'Controlla la mail: sembra mancare la @.',
  'not-sent': 'Non siamo riusciti a mandare la richiesta. Riprova tra poco; se non va, scrivi alla segreteria.',
  wait: 'Hai già chiesto un link da poco. Aspetta 10 minuti e riprova.',
} as const
type NewLinkError = keyof typeof NEW_LINK_ERRORS

/**
 * «Mandami un nuovo link»: un modulo HTML normale, che va anche con JavaScript spento. Lo script (`/static/entra.js`)
 * ci aggiunge il controllo della `@` prima dell'invio e l'attesa dopo il tocco, con le due righe nascoste qui sotto.
 * La riga d'errore c'è sempre, vuota e nascosta finché non serve: lo script la riempie senza crearla. Solo l'errore
 * della mail rende il campo «non valido»; gli altri due riguardano l'invio, non ciò che è scritto. Una sola istanza
 * per pagina: gli `id` sono fissi.
 */
function NewLinkForm({ email, error }: { email?: string; error?: NewLinkError }) {
  const invalid = error === 'no-at'
  return (
    <form id="nuovo-link" method="post" action="/nuovo-link" novalidate>
      <label for="nuovo-link-mail">La tua mail</label>
      <input
        id="nuovo-link-mail"
        name="email"
        type="email"
        inputmode="email"
        autocomplete="email"
        autocapitalize="none"
        autocorrect="off"
        spellcheck={false}
        maxlength={254}
        value={email || undefined}
        aria-invalid={invalid ? 'true' : undefined}
        aria-describedby={error ? 'nuovo-link-errore' : undefined}
        autofocus={invalid}
      />
      <p id="nuovo-link-errore" class="errore" role="alert" data-manca={NEW_LINK_ERRORS['no-at']} hidden={!error}>
        {error && NEW_LINK_ERRORS[error]}
      </p>
      <div class="tasto-e-link">
        <button type="submit" class="btn">
          Mandami un nuovo link
        </button>
        <a href="/privacy">Come usiamo i tuoi dati</a>
      </div>
      <p id="nuovo-link-lento" role="status" hidden>
        Ci mette più del solito. Aspetta ancora un momento.
      </p>
      <p id="nuovo-link-senza-rete" role="alert" hidden>
        Non c’è connessione. Controlla il Wi-Fi o i dati del telefono, poi tocca «Riprova».
      </p>
    </form>
  )
}

/** `/nuovo-link` col modulo: vuoto, o con ciò che il socio ha scritto e la riga che dice cosa non va. */
export function NewLinkPage(props: { email?: string; error?: NewLinkError; officeUrl?: string | null }) {
  return (
    <>
      <h1>Mandami un nuovo link</h1>
      {/* Chi arriva qui da solo non ha il testo di «Questo link non funziona più» sopra: la riga dice quale mail. */}
      <p>Scrivi la mail che hai dato a RAMI. Se è nell’elenco dei soci, ti mandiamo un link nuovo.</p>
      <NewLinkForm email={props.email} error={props.error} />
      {props.error === 'not-sent' && <WriteToOffice officeUrl={props.officeUrl} />}
    </>
  )
}

/** Il titolo della pagina dopo l'invio: «Mandami un nuovo link» era l'ordine, e l'ordine è stato eseguito. */
export const NEW_LINK_SENT_TITLE = 'Richiesta mandata'

/**
 * La richiesta è partita, o no: la pagina è la stessa per ogni mail, nell'elenco o no, e non ripete ciò che è stato
 * scritto. La vetrina non sa chi è socio, e non deve dirlo a chi prova delle mail. Il titolo dice cosa è successo, non
 * ripete il tasto che si è toccato.
 */
export function NewLinkSentPage({ officeUrl }: { officeUrl: string | null | undefined }) {
  return (
    <>
      <h1>{NEW_LINK_SENT_TITLE}</h1>
      <p>
        Fatto. Se questa mail è nell’elenco dei soci, tra pochi minuti ti arriva un link. Guarda anche nella posta
        indesiderata.
      </p>
      <p>
        Non arriva? Forse hai usato un’altra mail per iscriverti: scrivi alla segreteria o chiedi il link su WhatsApp.
      </p>
      {/* Prima la strada che il socio fa da sé, poi la segreteria. Torna al modulo vuoto: la mail di prima non si ripete. */}
      <a class="btn sec" href="/nuovo-link">
        Riprova con un’altra mail
      </a>
      <WriteToOffice officeUrl={officeUrl} />
    </>
  )
}

/**
 * `/entra`, in quattro pezzi, di cui se ne vede uno. Di partenza «Questo browser non riesce ad aprire il link»: lo
 * script (`/static/entra.js`, in testa alla pagina) lo nasconde appena parte, e mostra il tasto se dopo il `#` c'è la
 * chiave, «Il link non è arrivato intero» se la chiave è a metà, oppure cosa fare se non c'è. Non è un `<noscript>`:
 * in Chromium con JavaScript spento non si vedeva (20/11/2026).
 * Con la chiave nell'indirizzo il tasto c'è sempre, anche per chi è già dentro: chi tocca un link nuovo entra con
 * quello. Sotto i quattro pezzi, «Mandami un nuovo link», visibile di partenza: senza JavaScript c'è, e lo script lo
 * nasconde solo quando mostra il tasto. Non c'è per chi è già dentro, né quando non entra nessuno.
 */
export function EnterPage(props: {
  /** C'è una sessione valida. */
  inside: boolean
  /** Il segreto e l'elenco degli ingressi ci sono: altrimenti non entra nessuno, e la pagina lo dice. */
  ready: boolean
  officeUrl: string | null | undefined
}) {
  return (
    <>
      <div class="senza-js">
        <h1>Entra nella Bussola</h1>
        <p>Questo browser non riesce ad aprire il link. Aprilo con Chrome o Safari.</p>
        {/* Senza JavaScript il modulo c'è, qui sotto: la riga lo indica solo quando c'è davvero. */}
        {props.ready && !props.inside && <p>Se non ci riesci, chiedi qui sotto un link nuovo.</p>}
      </div>
      <div id="entra-chiave" hidden>
        <h1>Ciao! Tocca il tasto per entrare.</h1>
        <form id="entra" method="post" action="/entra">
          <input type="hidden" name="t" />
          <button type="submit" class="btn">
            Entra nella Bussola
          </button>
        </form>
        {/* Senza rete al momento del tocco (flusso A): la richiesta non parte e la chiave resta nell'indirizzo; il
            tasto diventa «Riprova». La mostra lo script. */}
        <p id="entra-senza-rete" role="alert" hidden>
          Non c’è connessione. Il link resta valido: riprova tra poco.
        </p>
        {/* L'attesa (flussi-critici, «Regole comuni»): dopo 1 secondo il tasto dice «Un attimo…» e non riparte; dopo 8
            compare questa riga. La mostra lo script. */}
        <p id="entra-lento" role="status" hidden>
          Ci mette più del solito. Aspetta ancora un momento.
        </p>
        <p class="dopo-tasto">
          Non serve nessuna password. Una volta dentro, il telefono si ricorda di te finché puoi entrare: quota in
          regola, o da rinnovare fino al 31/3.
        </p>
        <p class="small">Per ritrovarci più in fretta: tocca i tre puntini e scegli «Apri nel browser».</p>
      </div>
      {/* Il link ha `t=` ma non la chiave intera: troncato o rovinato per strada. Lo si dice subito, senza far
          toccare un tasto che risponderebbe «Questo link non funziona più». */}
      <div id="entra-chiave-rotta" hidden>
        <h1>Il link non è arrivato intero</h1>
        {/* Il «qui sotto» c'è solo se sotto c'è il modulo: chi è già dentro non lo ha, e va alla Home. */}
        {props.ready && !props.inside ? (
          <p>Toccalo di nuovo dalla mail o da WhatsApp. Se non va ancora, chiedine uno nuovo qui sotto.</p>
        ) : props.ready ? (
          <>
            <p>Toccalo di nuovo dalla mail o da WhatsApp. Intanto sei già dentro.</p>
            <a class="btn" href="/">
              Vai alla Home
            </a>
          </>
        ) : (
          <>
            <p>Toccalo di nuovo dalla mail o da WhatsApp.</p>
            {/* Non entra nessuno e sotto non c'è il modulo: a chi ha il link a metà resta la segreteria. */}
            <p>Se non va ancora, scrivi alla segreteria.</p>
            {/* Dei pezzi se ne vede uno: in questo la segreteria è l'azione sola. */}
            <WriteToOffice officeUrl={props.officeUrl} primary />
          </>
        )}
      </div>
      <div id="entra-senza-chiave" hidden>
        {!props.ready ? (
          <>
            <Trouble />
            <WriteToOffice officeUrl={props.officeUrl} primary />
          </>
        ) : props.inside ? (
          <>
            <h1>Sei già dentro</h1>
            <a class="btn" href="/">
              Vai alla Home
            </a>
          </>
        ) : (
          <>
            <h1>Entra nella Bussola</h1>
            <p>Per entrare tocca il link che hai ricevuto per mail o su WhatsApp.</p>
            <p>Non lo trovi? Chiedine uno nuovo qui sotto.</p>
          </>
        )}
      </div>
      {props.ready && !props.inside && <NewLinkForm />}
    </>
  )
}

/**
 * Un solo testo per ogni link che non apre: sbagliato, sconosciuto, scaduto o ritirato. Non dà indizi a chi prova. Il
 * passo dopo è chiederne uno nuovo, lì sotto.
 */
export function LinkGonePage() {
  return (
    <>
      <h1>Questo link non funziona più</h1>
      <p>
        Succede quando un link è vecchio o è stato ritirato. Usa l’ultima mail che hai ricevuto, oppure chiedine uno
        nuovo qui sotto.
      </p>
      <NewLinkForm />
    </>
  )
}

/** Il link è giusto, ma il socio oggi non entra: come pagare la quota, con la causale col suo numero. */
export function DuesPage(props: {
  memberNumber: string
  year: string
  dues: SiteDues | null
  officeUrl: string | null | undefined
}) {
  return (
    <>
      {/* Il titolo è anche lo stato, con la sua forma: mezzo cerchio, come nella schermata `1-ingresso` del disegno. */}
      <h1>
        <span class="stato warn">
          <span class="dot mezzo" aria-hidden="true"></span>
          La tua quota non risulta
        </span>
      </h1>
      <p>
        {props.dues
          ? `Per entrare serve la quota dell’anno: sono ${formatEuro(props.dues.amount)}, con un bonifico.`
          : 'Per entrare serve la quota dell’anno.'}{' '}
        Se l’hai già pagata, scrivici: la cerchiamo noi.
      </p>
      <PayDetails title="Come pagare" dues={props.dues} reason={duesReason(props.year, props.memberNumber)} />
      {/* I «Copia» aiutano a pagare; l'azione della pagina è scrivere alla segreteria. */}
      <WriteToOffice officeUrl={props.officeUrl} primary />
    </>
  )
}

/** Manca il segreto, o un'istantanea dell'entrata: non entra nessuno, e non dipende da chi legge. */
function Trouble() {
  return (
    <>
      <h1>Adesso non riusciamo a farti entrare</h1>
      <p>
        Non dipende da te né dal tuo link: in questo momento la Bussola non riesce a controllare chi entra. Riprova fra
        qualche minuto, dallo stesso link.
      </p>
      <p>Se non va ancora, scrivi alla segreteria.</p>
    </>
  )
}

/** La richiesta non è partita da una pagina della Bussola: al posto del «Forbidden» nudo di `hono/csrf`. */
function CrossSitePage({ officeUrl }: { officeUrl: string | null | undefined }) {
  return (
    <>
      <h1>Riprova dal link che hai ricevuto</h1>
      <p>
        La richiesta non è arrivata da una pagina della Bussola, e per sicurezza l’abbiamo fermata. Tocca di nuovo il
        link che hai ricevuto per mail o su WhatsApp. Se non ce l’hai più, ricomincia da qui.
      </p>
      {/* `/entra` senza chiave mostra già il modulo: è il «ricomincia» per chi arriva da `/entra` e da `/nuovo-link`. */}
      <a class="btn" href="/entra">
        Ricomincia
      </a>
      <p>Se non va ancora, scrivi alla segreteria.</p>
      <WriteToOffice officeUrl={officeUrl} />
    </>
  )
}

const sameOrigin = csrf()

/** La POST arriva da un altro sito, o senza dire da dove: `hono/csrf` la rifiuta. */
export async function crossSite(c: Context<BussolaEnv>): Promise<boolean> {
  try {
    await sameOrigin(c, async () => {})
    return false
  } catch {
    return true
  }
}

const officeUrlOf = async (c: Context<BussolaEnv>) => (await loadSite(c.env.BUSSOLA))?.officeUrl

/**
 * GET /entra: la pagina, e nient'altro. Legge soltanto: nessun cookie, nessuna scrittura. Dall'archivio il minimo
 * (T9c): l'elenco degli ingressi, che dice se entra qualcuno e se chi ha il cookie è dentro; il sito solo quando non
 * entra nessuno, perché solo allora la pagina mostra «Scrivi alla segreteria». Senza il segreto non entra nessuno, e gli
 * ingressi non servono.
 */
async function enterPage(c: Context<BussolaEnv>, now: Date) {
  const secret = sessionSecret(c)
  const entry = secret ? await loadEntry(c.env.BUSSOLA) : null
  const ready = secret !== null && entry !== null
  const inside = secret !== null && entry !== null && sessionMember(await readSession(c, secret), entry, now) !== null
  // Quando entra qualcuno, la pagina non ha il tasto della segreteria (EnterPage): il sito non si legge.
  const officeUrl = ready ? null : await officeUrlOf(c)
  return c.render(<EnterPage inside={inside} ready={ready} officeUrl={officeUrl} />, {
    title: 'Entra nella Bussola',
    // Per il riquadro dell'anteprima che WhatsApp e le altre chat fanno da sé: uguale per tutti, niente di personale.
    description: 'Il link personale per la Bussola di RAMI. Non serve nessuna password.',
    bare: true,
    script: 'entra',
  })
}

/**
 * POST /entra: la chiave dal corpo. Entra solo chi ha un link che vale ed è nell'elenco degli ingressi. Dall'archivio
 * il minimo (T9c): una chiave senza la forma di un link non vale per nessuno, e riceve la risposta di ogni link che non
 * apre senza leggere niente; una della forma giusta legge ingressi e impronte insieme, la giusta come la sbagliata; il
 * sito solo per «Riprova fra poco» e per la quota, che mostrano il tasto della segreteria e come si paga.
 */
async function enter(c: Context<BussolaEnv>, now: Date) {
  const kv = c.env.BUSSOLA
  const secret = sessionSecret(c)
  const trouble = async () => {
    c.status(503)
    return c.render(
      <>
        <Trouble />
        <WriteToOffice officeUrl={await officeUrlOf(c)} primary />
      </>,
      { title: 'Riprova fra poco', bare: true },
    )
  }
  const gone = () => {
    c.status(403)
    return c.render(<LinkGonePage />, { title: 'Questo link non funziona più', bare: true, script: 'entra' })
  }
  if (!secret) return trouble()
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>)
  if (!isLinkKey(form.t)) return gone()
  const [entry, links] = await Promise.all([loadEntry(kv), loadLinks(kv)])
  // Prima di guardare la chiave: così la risposta è la stessa per una chiave giusta e per una sbagliata.
  if (!entry || !links) return trouble()
  const today = romeDate(now)
  const outcome = await checkLink(form.t, links, entry, today)
  if (outcome.kind === 'enter') {
    await startSession(c, secret, outcome.member, now)
    return c.redirect('/', 303)
  }
  if (outcome.kind !== 'dues') return gone()
  const site = await loadSite(kv)
  c.status(403)
  return c.render(
    <DuesPage
      memberNumber={outcome.memberNumber}
      year={today.slice(0, 4)}
      dues={site?.dues ?? null}
      officeUrl={site?.officeUrl}
    />,
    { title: 'La tua quota non risulta', bare: true, script: 'copia' },
  )
}

const NEW_LINK_PAGE = { title: 'Mandami un nuovo link', bare: true, script: 'entra' } as const

/**
 * POST /nuovo-link: prima ciò che si vede da qui (la `@`, la porta configurata, il conto di questo browser), poi la
 * stessa risposta per ogni mail. La richiesta alla porta parte dopo la risposta, firma compresa: il tempo di risposta
 * non dice se la mail è nell'elenco, né quanto ci mette Google.
 */
async function askNewLink(c: Context<BussolaEnv>, now: Date) {
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>)
  const email = typeof form.email === 'string' ? form.email.trim() : ''
  // Ciò che torna nel campo: quanto il campo ammette, anche se qualcuno ha mandato di più.
  const written = email.slice(0, 254)
  const again = async (status: 400 | 429 | 503, error: NewLinkError, officeUrl?: string | null) => {
    c.status(status)
    return c.render(<NewLinkPage email={written} error={error} officeUrl={officeUrl} />, NEW_LINK_PAGE)
  }
  if (!email.includes('@')) return again(400, 'no-at')
  const door = doorOf(c.env)
  if (!door) return again(503, 'not-sent', await officeUrlOf(c))
  const tally = tallyOf(c, now.getTime())
  if (!tally.allowed) return again(429, 'wait')
  saveTally(c, tally)
  await afterResponse(c, askForLink(door, email))
  return c.render(<NewLinkSentPage officeUrl={await officeUrlOf(c)} />, {
    ...NEW_LINK_PAGE,
    title: NEW_LINK_SENT_TITLE,
  })
}

/**
 * Sugli indirizzi dei soci, prima di ogni pagina. L'informativa resta aperta; `/entra`, `/esci` e `/nuovo-link` si
 * rispondono qui;
 * ogni altra pagina vuole una sessione valida, altrimenti rimanda a `/entra`. Chi passa è un socio: `person` è sempre
 * null (nessun tasto del rappresentante, nessuna Riservata) e l'istantanea riservata non si carica. Tutto con
 * `Cache-Control: no-store`. Sugli altri indirizzi non fa niente: lì c'è Access.
 */
export const membersDoor: MiddlewareHandler<BussolaEnv> = async (c, next) => {
  if (!onMembersHost(c) || c.req.path === '/privacy') return next()
  c.header('Cache-Control', 'no-store')
  const { path, method } = c.req
  const reading = method === 'GET' || method === 'HEAD'
  const now = new Date()

  if (!reading && (await crossSite(c))) {
    c.status(403)
    return c.render(<CrossSitePage officeUrl={await officeUrlOf(c)} />, { title: 'Riprova dal link', bare: true })
  }
  if (path === '/entra' && reading) return enterPage(c, now)
  if (path === '/entra' && method === 'POST') return enter(c, now)
  if (path === '/nuovo-link' && reading) return c.render(<NewLinkPage />, NEW_LINK_PAGE)
  if (path === '/nuovo-link' && method === 'POST') return askNewLink(c, now)
  if (path === '/esci' && method === 'POST') {
    endSession(c)
    return c.redirect('/entra', 303)
  }

  // Sulle altre pagine, senza un cookie dalla firma buona il KV non si legge: chi passa a caso viene rimandato e non
  // costa letture. `/entra` ne fa al più una a visita, l'elenco degli ingressi (T9c, `entra-letture.test.tsx`).
  const secret = sessionSecret(c)
  const session = secret ? await readSession(c, secret) : null
  const member = session ? sessionMember(session, await loadEntry(c.env.BUSSOLA), now) : null
  if (!member) return c.redirect('/entra', 302)
  c.set('member', member)
  c.set('person', null)
  c.set('reserved', null)
  c.set('accessEmail', '')
  // La misura dell'uso (O5): il socio che apre una pagina conta una volta al mese, dopo la risposta.
  if (method === 'GET') await countLater(c, countMember(member.memberNumber, now, c.env.BUSSOLA))
  return next()
}
