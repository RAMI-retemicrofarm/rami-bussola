import { jsxRenderer } from 'hono/jsx-renderer'
import type { BussolaEnv } from './env.ts'
import { feedbackUrl } from './feedback.ts'
import { canEnter } from './identity.ts'
import { onMembersHost } from './security.ts'

export type Section = 'home' | 'cantieri' | 'gruppi' | 'impegni' | 'io' | 'riservata'

/** Gli script delle pagine: file statici di `public/static/`, perché la CSP non lascia partire quelli in linea. */
export type PageScript = 'entra' | 'copia'

declare module 'hono' {
  interface ContextRenderer {
    (
      content: string | Promise<string>,
      /** `bare`: senza la barra, per chi non può entrare. `script`: lo script della pagina, in testa. */
      props?: { title?: string; section?: Section; bare?: boolean; script?: PageScript; description?: string },
    ): Response | Promise<Response>
  }
}

const icon = {
  stroke: 'currentColor',
  fill: 'none',
  'stroke-width': '2',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
}

const HomeIcon = () => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" {...icon}>
    <path d="M4 11l8-7 8 7" />
    <path d="M6 9.5V20h12V9.5" />
    <path d="M10 20v-5h4v5" />
  </svg>
)

const GroupsIcon = () => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" {...icon}>
    <circle cx="9" cy="8" r="3" />
    <circle cx="17" cy="9" r="2.5" />
    <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
    <path d="M15 14.5c.6-.3 1.3-.5 2-.5 2.8 0 5 2.2 5 5" />
  </svg>
)

const CantieriIcon = () => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" {...icon}>
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M8 9l2 2 4-4" />
    <path d="M8 15h8" />
  </svg>
)

/** La bandierina della schermata 6: un impegno è un lavoro che qualcuno prende in carico. */
const CommitmentsIcon = () => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" {...icon}>
    <path d="M5 21V4" />
    <path d="M5 4h12l-2.5 4 2.5 4H5" />
  </svg>
)

const LockIcon = () => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" {...icon}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
)

const PersonIcon = () => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" {...icon}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" />
  </svg>
)

/**
 * La barra ha solo voci che portano a pagine che esistono: Home, Cantieri, Gruppi, Impegni (da T10) e Io (da T9), per
 * tutti quelli che entrano; «Riservata», per ultima, solo per chi ha un ruolo. «Segreteria» non sta mai qui: sta in Io.
 */
function Bar({ section, reserved }: { section?: Section; reserved: boolean }) {
  const item = (href: string, name: Section, label: string, Icon: typeof LockIcon) => (
    <a href={href} class={section === name ? 'on' : undefined} aria-current={section === name ? 'page' : undefined}>
      <Icon />
      {label}
    </a>
  )
  return (
    <nav class="barra" aria-label="Sezioni">
      {item('/', 'home', 'Home', HomeIcon)}
      {item('/cantieri', 'cantieri', 'Cantieri', CantieriIcon)}
      {item('/gruppi', 'gruppi', 'Gruppi', GroupsIcon)}
      {item('/impegni', 'impegni', 'Impegni', CommitmentsIcon)}
      {item('/io', 'io', 'Io', PersonIcon)}
      {reserved && item('/riservata', 'riservata', 'Riservata', LockIcon)}
    </nav>
  )
}

/** «Cantieri · Bussola»; un nome che dice già «Bussola», come «Entra nella Bussola», resta com'è. */
const pageTitle = (title: string | undefined) =>
  !title ? 'Bussola · RAMI' : title.includes('Bussola') ? title : `${title} · Bussola`

export const renderer = jsxRenderer<BussolaEnv>(({ children, title, section, bare, script, description }, c) => {
  const reserved = canEnter(c.get('person'))
  // Sugli indirizzi dei soci la fascia la vede solo il socio entrato (T9): non su /entra, che aprono anche le
  // anteprime delle chat, né sulle pagine di chi non è riuscito a entrare, né sull'informativa.
  const feedback = !onMembersHost(c) || c.get('member') ? feedbackUrl(c.env.BETA_FEEDBACK_URL) : null
  return (
    <html lang="it">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{pageTitle(title)}</title>
        {/* Solo `/entra` ha una descrizione: è la pagina che le chat aprono da sé per il riquadro dell'anteprima, e
            senza prenderebbero il primo testo che trovano. */}
        {description && <meta name="description" content={description} />}
        {description && <meta property="og:title" content={pageTitle(title)} />}
        {description && <meta property="og:description" content={description} />}
        <link href="/static/style.css" rel="stylesheet" />
        {script && <script src={`/static/${script}.js`}></script>}
      </head>
      <body>
        {/* Le fasce stanno nell'header, a tutta larghezza: chi si muove fra i landmark le incontra. Prima quella della
            versione di prova (TB), su ogni pagina; poi quella della Riservata. */}
        <header>
          <div class="testata">
            <p class="marchio">
              Bussola <span class="small">· RAMI</span>
            </p>
          </div>
          {feedback && (
            <p class="prova">
              <span>Versione di prova</span>
              <span aria-hidden="true">·</span>
              <a href={feedback}>Dicci com’è andata</a>
            </p>
          )}
          {section === 'riservata' && (
            <p class="stanza">
              <LockIcon />
              Solo Direttivo, Coordinamento e segreteria
            </p>
          )}
        </header>
        <main id="contenuto">{children}</main>
        {!bare && <Bar section={section} reserved={reserved} />}
      </body>
    </html>
  )
})
