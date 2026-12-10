import { romeDate, romeDateTime, usageArea } from '@bussola/condiviso'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { accessGuard } from './access.ts'
import {
  apply,
  applyPage,
  commitmentSheet,
  commitmentsPage,
  confirm,
  deliver,
  join,
  progress,
  sameOriginForm,
  viewerNumber,
} from './azioni.tsx'
import { CantieriPage, projectFilter } from './cantieri.tsx'
import { SearchPage } from './cerca.tsx'
import { membersDoor } from './entra.tsx'
import type { BussolaEnv } from './env.ts'
import { GroupPage, GroupsPage } from './gruppi.tsx'
import { HomePage } from './home.tsx'
import { CommitmentPage, ReservedCommitmentNotFound } from './impegni.tsx'
import {
  canEnter,
  findPerson,
  loadEntry,
  loadMembers,
  loadReserved,
  loadSite,
  memberWorks,
  type Works,
} from './identity.ts'
import { commitmentsOf, IoPage } from './io.tsx'
import { LinkPage } from './link.tsx'
import { FirstDayPage } from './primo-giorno.tsx'
import { PrivacyPage } from './privacy.tsx'
import { renderer } from './renderer.tsx'
import { RiservataPage } from './riservata.tsx'
import { entryMember } from './session.ts'
import { count, countLater } from './usage.ts'
import { noIndex, noStore, onMembersHost, reservedOnPagesDev, ROBOTS_TXT, securityHeaders } from './security.ts'

const app = new Hono<BussolaEnv>()

// L'ordine conta: le intestazioni valgono per ogni risposta; robots.txt e gli indirizzi dei soci vengono prima di
// Access.
app.use(securityHeaders, noIndex, renderer)
app.get('/robots.txt', (c) => c.text(ROBOTS_TXT))
app.use('/riservata', reservedOnPagesDev)
app.use('/riservata/*', reservedOnPagesDev)

// L'informativa è uguale per tutti e cambia di rado: una cache breve basta perché una correzione arrivi presto.
const privacy = (c: Context<BussolaEnv>, bare = false) => {
  c.header('Cache-Control', 'public, max-age=300')
  return c.render(<PrivacyPage />, { title: 'Come usiamo i dati', bare })
}

// Gli indirizzi dei soci stanno senza Access (T9, ADR 0003): si entra col link personale, e chi passa di qui ha una
// sessione valida. L'informativa resta aperta a tutti, senza leggere il KV.
app.use(membersDoor)

/** Solo su pages.dev e sulle anteprime: sugli indirizzi dei soci Access non si guarda mai, e la Riservata non c'è. */
const behindAccess =
  (handler: MiddlewareHandler<BussolaEnv>): MiddlewareHandler<BussolaEnv> =>
  (c, next) =>
    onMembersHost(c) ? next() : handler(c, next)

app.use(behindAccess(accessGuard))
app.use(
  behindAccess(async (c, next) => {
    const reserved = await loadReserved(c.env.BUSSOLA)
    c.set('reserved', reserved)
    c.set('person', await findPerson(c.get('accessEmail'), reserved))
    c.set('member', null)
    return next()
  }),
)
// Access ferma chi non è nella sua lista, che chi cura la Bussola tiene a mano da «Persone della Riservata». La
// Function ricontrolla sul Foglio: chi ne esce non vede più i dati, anche se è rimasto nella lista di Access. Senza
// istantanea non c'è niente da proteggere, e le pagine lo dicono a parole.
// Access ricorda la mail per un mese: il rifiuto dice con quale si è entrati, e «Entra con un'altra mail» porta
// all'uscita di Access, che cancella la sessione e riporta alla stessa pagina, dove Access chiede di nuovo la mail.
// Nel ritorno va solo il percorso: la domanda dell'indirizzo, come una ricerca, non si porta dietro.
app.use(async (c, next) => {
  if (!c.get('reserved') || canEnter(c.get('person'))) return next()
  c.status(403)
  c.header('Cache-Control', 'no-store')
  const email = c.get('accessEmail')
  // Con lo zoom al 200% la mail si spezzava a metà parola (TSb): un «wbr» dopo la chiocciola la manda a capo lì.
  const at = email ? email.lastIndexOf('@') + 1 : 0
  const here = new URL(c.req.url)
  const logout = `/cdn-cgi/access/logout?returnTo=${encodeURIComponent(here.origin + here.pathname)}`
  return c.render(
    <>
      <h1>Non puoi entrare</h1>
      {email && (
        <p>
          Stai usando la mail{' '}
          <strong>
            {at > 0 ? (
              <>
                {email.slice(0, at)}
                <wbr />
                {email.slice(at)}
              </>
            ) : (
              email
            )}
          </strong>
          .
        </p>
      )}
      <p>Questa parte della Bussola è per Direttivo, Coordinamento e segreteria.</p>
      <p>Se ne fai parte, chiedi a chi cura la Bussola di aggiungere la tua mail alle Persone della Riservata.</p>
      <p>Se a RAMI hai dato un’altra mail, entra con quella.</p>
      <a class="btn" href={logout}>
        Entra con un’altra mail
      </a>
    </>,
    { title: 'Non puoi entrare', bare: true },
  )
})

// La misura dell'uso (O5): su pages.dev contano Direttivo e rappresentanti, una volta al mese. Non ferma mai la
// pagina: se KV non risponde, quella visita non si conta. Il socio entrato dal suo link lo conta la porta dei soci.
app.use(async (c, next) => {
  const person = c.get('person')
  const area = c.req.method === 'GET' ? usageArea(person, 'riservata') : null
  if (person && area) {
    const identity = { memberNumber: person.memberNumber, email: c.get('accessEmail') }
    await countLater(c, count(identity, area, new Date(), c.env.BUSSOLA))
  }
  return next()
})

/** Le date di oggi, a Roma: il giorno per le scadenze, giorno e ora per gli incontri. */
const now = () => {
  const instant = new Date()
  return { today: romeDate(instant), now: romeDateTime(instant) }
}

/**
 * I lavori in corso che una pagina mostra: su pages.dev dall'istantanea riservata; sugli indirizzi dei soci da quella
 * del sito, coi cantieri aperti senza i Moduli (T9). Lì la riservata non si carica.
 */
const worksOf = (c: Context<BussolaEnv>, site: () => Promise<Works | null>) =>
  onMembersHost(c) ? site() : c.get('reserved')

app.get('/', noStore, async (c) => {
  const site = await loadSite(c.env.BUSSOLA)
  const works = await worksOf(c, async () => memberWorks(site))
  return c.render(<HomePage site={site} reserved={works} person={c.get('person')} {...now()} />, { section: 'home' })
})

app.get('/cantieri', noStore, async (c) =>
  c.render(
    <CantieriPage
      snapshot={await worksOf(c, async () => memberWorks(await loadSite(c.env.BUSSOLA)))}
      person={c.get('person')}
      today={romeDate(new Date())}
      filter={projectFilter(c.req.query('filtro'))}
    />,
    { title: 'Cantieri', section: 'cantieri' },
  ),
)

app.get('/gruppi', noStore, async (c) =>
  c.render(<GroupsPage site={await loadSite(c.env.BUSSOLA)} {...now()} />, { title: 'Gruppi', section: 'gruppi' }),
)

app.get('/gruppi/:id', noStore, async (c) => {
  const site = await loadSite(c.env.BUSSOLA)
  const group = site?.groups.find((candidate) => candidate.id === c.req.param('id'))
  if (!site || !group) {
    c.status(404)
    return c.render(
      <>
        <h1>Gruppo non trovato</h1>
        <p>{site ? 'Questo gruppo non c’è, o ha cambiato nome.' : 'I gruppi non sono ancora arrivati dal Foglio.'}</p>
        {/* L'azione sola della pagina: il tasto è pieno (TSb). */}
        <a class="btn" href="/gruppi">
          Guarda i Gruppi
        </a>
      </>,
      { title: 'Gruppo non trovato', section: 'gruppi' },
    )
  }
  const works = await worksOf(c, async () => memberWorks(site))
  return c.render(
    <GroupPage
      group={group}
      site={site}
      reserved={works}
      person={c.get('person')}
      memberNumber={viewerNumber(c)}
      {...now()}
    />,
    { title: group.name, section: 'gruppi' },
  )
})

// «Voglio partecipare» (T10): su pages.dev col controllo dell'origine, che sugli indirizzi dei soci fa la loro porta.
app.post('/gruppi/:id/partecipa', noStore, sameOriginForm, join)

// La bacheca degli impegni (T10), per tutti quelli che entrano; «Mi candido» come «Voglio partecipare».
app.get('/impegni', noStore, commitmentsPage)
app.get('/impegni/:id', noStore, commitmentSheet)
app.get('/impegni/:id/candidati', noStore, applyPage)
app.post('/impegni/:id/candidati', noStore, sameOriginForm, apply)

app.get('/link', noStore, async (c) =>
  c.render(<LinkPage site={await loadSite(c.env.BUSSOLA)} person={c.get('person')} />, { title: 'Link' }),
)

app.get('/primo-giorno', noStore, async (c) =>
  c.render(<FirstDayPage site={await loadSite(c.env.BUSSOLA)} />, { title: 'Il primo giorno' }),
)

app.get('/cerca', noStore, async (c) => {
  const site = await loadSite(c.env.BUSSOLA)
  const works = await worksOf(c, async () => memberWorks(site))
  return c.render(<SearchPage query={c.req.query('q') ?? ''} site={site} reserved={works} person={c.get('person')} />, {
    title: 'Cerca',
  })
})

// Io (T9), per tutti quelli che entrano: il socio dal suo link, e chi entra con Access. Chi entra con Access e ha un
// numero socio che sta nell'elenco degli ingressi ci trova anche la sua quota. Da T10 «I tuoi impegni», con gli
// impegni dell'istantanea del sito, già letta per la quota.
app.get('/io', noStore, async (c) => {
  const kv = c.env.BUSSOLA
  const person = c.get('person')
  const today = romeDate(new Date())
  const [site, entry] = await Promise.all([loadSite(kv), person?.memberNumber ? loadEntry(kv) : null])
  const member = c.get('member') ?? (person?.memberNumber ? entryMember(entry, person.memberNumber, today) : null)
  return c.render(
    <IoPage
      member={member}
      person={person}
      reserved={c.get('reserved')}
      dues={site?.dues ?? null}
      viaAccess={!onMembersHost(c)}
      commitments={commitmentsOf(site?.commitments, viewerNumber(c))}
      today={today}
    />,
    { title: 'Io', section: 'io', ...(member && { script: 'copia' as const }) },
  )
})

// «A che punto sono» e «Ho consegnato» (T10), dell'incaricato, come «Mi candido».
app.post('/io/impegni/:id/a-che-punto', noStore, sameOriginForm, progress)
app.post('/io/impegni/:id/consegnato', noStore, sameOriginForm, deliver)

app.get('/riservata', noStore, async (c) =>
  c.render(
    <RiservataPage
      snapshot={c.get('reserved')}
      members={await loadMembers(c.env.BUSSOLA)}
      today={romeDate(new Date())}
    />,
    { title: 'Riservata', section: 'riservata' },
  ),
)

// La scheda di un impegno in sette blocchi (T6), dietro Access e il controllo delle Persone della Riservata.
app.get('/riservata/impegni/:id', noStore, (c) => {
  const snapshot = c.get('reserved')
  const commitment = snapshot?.commitments.find((candidate) => candidate.id === c.req.param('id'))
  if (!snapshot || !commitment) {
    c.status(404)
    return c.render(<ReservedCommitmentNotFound snapshotMissing={!snapshot} />, {
      title: 'Impegno non trovato',
      section: 'riservata',
    })
  }
  return c.render(
    <CommitmentPage
      commitment={commitment}
      snapshot={snapshot}
      person={c.get('person')}
      today={romeDate(new Date())}
    />,
    { title: commitment.title, section: 'riservata' },
  )
})

// «Confermo la consegna» (T10), di chi verifica: solo qui, dietro Access, con la mail del JWT.
app.post('/riservata/impegni/:id/conferma', noStore, sameOriginForm, confirm)

// Su pages.dev l'informativa sta dietro Access come il resto (ADR 0001), con la barra; sugli indirizzi dei soci è
// aperta a tutti, senza barra.
app.get('/privacy', (c) => privacy(c, onMembersHost(c)))

// Un indirizzo che non esiste (TSb, pezzo 22 «Momento a tutta pagina»): una pagina della Bussola al posto del «404 Not
// Found» nudo di Hono. Arriva qui solo chi è passato dalle porte: sugli indirizzi dei soci chi ha una sessione (gli altri
// li rimanda a /entra membersDoor), dietro Access chi è nelle Persone; lì anche /entra, /nuovo-link ed /esci, che
// vivono solo sugli indirizzi dei soci. La barra c'è, senza una voce scelta; la pagina non legge niente.
app.notFound((c) => {
  c.status(404)
  c.header('Cache-Control', 'no-store')
  return c.render(
    <div class="momento">
      <h1>Questa pagina non c’è</h1>
      <p class="sub">Forse il link è vecchio, o è stato copiato a metà.</p>
      <a class="btn" href="/">
        Vai alla Home
      </a>
    </div>,
    { title: 'Pagina non trovata' },
  )
})

export default app
