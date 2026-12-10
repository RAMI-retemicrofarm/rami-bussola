// /io (T9), per tutti quelli che entrano. Il socio ci trova fino a quando vale la sua quota, la causale da copiare per
// rinnovarla, l'IBAN ed «Esci». Chi entra con Access ci trova i suoi ruoli a parole e, se ha il ruolo segreteria,
// «Segreteria» come primo tasto, di carta: quel tasto sta solo qui, mai nella barra, ed è solo un link (chi entra
// davvero nella pagina della segreteria lo decide «Accessi»). Nessun nome: la vetrina non ne ha.
// Da T10, seconda parte, «I tuoi impegni»: per chi ha preso un impegno «A che punto sono» e «Ho consegnato», due
// moduli HTML che vanno anche col JavaScript spento. Li vede solo l'incaricato, cioè chi ha il numero socio scritto
// nell'impegno; la porta lo ricontrolla comunque nel Foglio.
import { COMMITMENT_STATUS_LABELS, duesReason, PROGRESS_MAX } from '@bussola/condiviso'
import type {
  CalendarDate,
  EntryMember,
  ReservedPerson,
  ReservedSnapshot,
  Role,
  SiteCommitment,
  SiteDues,
} from '@bussola/condiviso'
import { deliveredText, sheetUrl, type ActionTexts } from './bacheca.tsx'
import { RESERVED_ORIGIN } from './security.ts'
import { groupLabel, PrivacyLink, Signal } from './ui.tsx'

/** «31/3/2028»: la data corta, senza zeri davanti. */
export function shortDate(date: CalendarDate): string {
  const [year, month, day] = date.split('-').map(Number)
  return `${day}/${month}/${year}`
}

// La causale del bonifico sta in condiviso, uguale alle mail del motore: entra.tsx la prende da qui.
export { duesReason }

/** La causale da leggere: «n.» e il numero socio non si separano quando lo schermo è stretto. Il testo è lo stesso. */
function reasonShown(reason: string) {
  const at = reason.lastIndexOf('n. ')
  if (at < 0) return reason
  return (
    <>
      {reason.slice(0, at)}
      <span class="nowrap">{reason.slice(at)}</span>
    </>
  )
}

/** L'IBAN come si legge sui moduli, a gruppi di quattro. */
const groupedIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ')

/**
 * Un testo da copiare, col suo tasto. Il testo si legge e si seleziona anche senza JavaScript; il tasto è nascosto
 * finché lo script (`/static/copia.js`) non c'è, così non resta un tasto che non fa niente.
 */
function Copyable(props: { label: string; what: string; value: string; shown?: unknown }) {
  return (
    <div class="da-copiare">
      <p class="small">{props.label}</p>
      <p>
        <strong>{props.shown ?? props.value}</strong>
      </p>
      <button type="button" class="btn sec mini" aria-label={`Copia ${props.what}`} data-copia={props.value} hidden>
        Copia
      </button>
      <span class="vh" role="status"></span>
    </div>
  )
}

/** Come si paga la quota: l'IBAN, se le Impostazioni della segreteria ce l'hanno, e la causale. */
export function PayDetails(props: { title: string; dues: SiteDues | null; reason: string }) {
  return (
    <section class="card pagamento" aria-labelledby="come-pagare">
      <h2 id="come-pagare">{props.title}</h2>
      {props.dues && (
        <Copyable label="IBAN" what="l’IBAN" value={props.dues.iban} shown={groupedIban(props.dues.iban)} />
      )}
      <Copyable label="Causale del bonifico" what="la causale" value={props.reason} shown={reasonShown(props.reason)} />
    </section>
  )
}

const ROLE_LABELS: Record<Exclude<Role, 'rep'>, string> = {
  board: 'Direttivo',
  office: 'Segreteria',
  keeper: 'Cura della Bussola',
}

/** I ruoli a parole: «Direttivo», «Rappresentante del GdL Orti e Suoli», «Segreteria», «Cura della Bussola». */
function roleLabels(person: ReservedPerson, groups: ReservedSnapshot['groups']): string[] {
  const group = groups.find((candidate) => candidate.id === person.groupId)
  return person.roles.map((role) =>
    role === 'rep' ? (group ? `Rappresentante del ${groupLabel(group.name)}` : 'Rappresentante') : ROLE_LABELS[role],
  )
}

/** Gli stati in cui l'impegno è dell'incaricato: preso, in corso, consegnato. Gli aperti non sono di nessuno. */
const MINE: readonly SiteCommitment['status'][] = ['taken', 'ongoing', 'delivered']

/** Gli impegni del sito presi da quel socio, nell'ordine dell'istantanea. */
export const commitmentsOf = (commitments: readonly SiteCommitment[] | undefined, memberNumber: string | null) =>
  memberNumber === null
    ? []
    : (commitments ?? []).filter(
        (commitment) => commitment.assigneeNumber === memberNumber && MINE.includes(commitment.status),
      )

export const progressUrl = (id: string) => `/io/impegni/${encodeURIComponent(id)}/a-che-punto`
export const deliverUrl = (id: string) => `/io/impegni/${encodeURIComponent(id)}/consegnato`

/** Le righe d'errore di «A che punto sono» e di «Ho consegnato»: ciò che la porta rifiuterebbe, detto prima. */
export const PROGRESS_ERRORS = {
  email: 'Togli gli indirizzi mail: la riga si vede a tutti i soci.',
  phone: 'Togli i numeri di telefono: la riga si vede a tutti i soci.',
  length: `Scrivi da 3 a ${PROGRESS_MAX} caratteri.`,
  other: 'Nel testo c’è un carattere che non si può usare: riscrivilo con lettere, numeri e punteggiatura.',
} as const
export type ProgressError = keyof typeof PROGRESS_ERRORS

export const DELIVER_UNCHECKED = 'Spunta «Ho finito e consegnato ciò che la scheda chiede» per segnare la consegna.'

/**
 * «A che punto sono»: una casella con l'etichetta, la riga d'aiuto e «Aggiungi», col link all'informativa accanto.
 * Gli id portano quello dell'impegno, perché in Io ce ne possono essere più d'uno. Tornata con l'errore, la casella
 * tiene ciò che era scritto e prende il fuoco, con la riga rossa sotto.
 */
export function ProgressForm(props: { commitment: SiteCommitment; error?: ProgressError; text?: string }) {
  const id = `a-che-punto-${props.commitment.id}`
  return (
    <form method="post" action={progressUrl(props.commitment.id)} class="a-che-punto">
      <label for={id}>A che punto sono</label>
      <textarea
        id={id}
        name="testo"
        rows={3}
        minlength={3}
        maxlength={PROGRESS_MAX}
        required
        aria-describedby={props.error ? `${id}-aiuto ${id}-errore` : `${id}-aiuto`}
        aria-invalid={props.error ? 'true' : undefined}
        autofocus={!!props.error}
      >
        {props.text ?? ''}
      </textarea>
      <p id={`${id}-aiuto`} class="small">
        Si vede nella scheda dell’impegno, per tutti i soci. Niente indirizzi mail né numeri di telefono.
      </p>
      {props.error && (
        <p id={`${id}-errore`} class="errore" role="alert">
          {PROGRESS_ERRORS[props.error]}
        </p>
      )}
      <div class="tasto-e-link">
        <button type="submit" class="btn sec" aria-label={`Aggiungi: ${props.commitment.title}`}>
          Aggiungi
        </button>
        <PrivacyLink />
      </div>
    </form>
  )
}

/**
 * «Ho consegnato»: la spunta, obbligatoria, e il tasto. Senza spunta il server non manda niente. Il tasto è pieno,
 * salvo `secondary`: quando la pagina ne ha più d'uno, è di carta su ognuno (scelta del titolare del 30/11, «Pieno
 * solo se è uno»).
 */
export function DeliverForm(props: { commitment: SiteCommitment; unchecked?: boolean; secondary?: boolean }) {
  const id = `consegnato-${props.commitment.id}`
  return (
    <form method="post" action={deliverUrl(props.commitment.id)}>
      <p class="spunta">
        <input
          id={id}
          type="checkbox"
          name="consegnato"
          value="si"
          required
          autofocus={props.unchecked}
          aria-invalid={props.unchecked ? 'true' : undefined}
          aria-describedby={props.unchecked ? `${id}-errore` : undefined}
        />
        <label for={id}>Ho finito e consegnato ciò che la scheda chiede</label>
      </p>
      {props.unchecked && (
        <p id={`${id}-errore`} class="errore" role="alert">
          {DELIVER_UNCHECKED}
        </p>
      )}
      <button
        type="submit"
        class={props.secondary ? 'btn sec' : 'btn'}
        aria-label={`Ho consegnato: ${props.commitment.title}`}
      >
        Ho consegnato
      </button>
    </form>
  )
}

/** Un impegno di «I tuoi impegni»: il titolo verso la scheda, lo stato a parole e, se non è consegnato, i due moduli. */
function MyCommitment({
  commitment,
  today,
  secondary,
}: {
  commitment: SiteCommitment
  today: CalendarDate
  /** Più di un «Ho consegnato» nella pagina: il tasto è di carta. */
  secondary: boolean
}) {
  const delivered = commitment.status === 'delivered'
  return (
    <article class="card" id={`impegno-${commitment.id}`} aria-labelledby={`impegno-${commitment.id}-titolo`}>
      <h3 id={`impegno-${commitment.id}-titolo`}>
        <a class="voce" href={sheetUrl(commitment.id)}>
          {commitment.title}
        </a>
      </h3>
      <Signal tone="ok" shape={delivered ? 'pieno' : 'dot'}>
        {COMMITMENT_STATUS_LABELS[commitment.status]}
      </Signal>
      {delivered ? (
        <p>{deliveredText(commitment.deliveredOn, today)}: ora lo controlla chi verifica.</p>
      ) : (
        <>
          <ProgressForm commitment={commitment} />
          <DeliverForm commitment={commitment} secondary={secondary} />
        </>
      )}
    </article>
  )
}

/** «Torna a Io», in cima alle pagine che rimostrano un modulo con l'errore. */
const BackToIo = () => (
  <p>
    <a class="btn sec mini" href="/io">
      Torna a Io
    </a>
  </p>
)

/** «A che punto sono» tornato con l'errore: il modulo da solo, col testo scritto e la riga che dice cosa cambiare. */
export function ProgressFormPage(props: { commitment: SiteCommitment; error: ProgressError; text: string }) {
  return (
    <>
      <BackToIo />
      <h1>A che punto sono</h1>
      <p class="sub">Per «{props.commitment.title}».</p>
      <ProgressForm commitment={props.commitment} error={props.error} text={props.text} />
    </>
  )
}

/** «Ho consegnato» tornato senza la spunta. */
export function DeliverFormPage(props: { commitment: SiteCommitment }) {
  return (
    <>
      <BackToIo />
      <h1>Ho consegnato</h1>
      <p class="sub">Per «{props.commitment.title}».</p>
      <DeliverForm commitment={props.commitment} unchecked />
    </>
  )
}

/** I testi della pagina dopo «Aggiungi». */
export const PROGRESS_TEXTS: ActionTexts = {
  done: { title: 'Riga aggiunta', text: 'La riga entra nella scheda entro 10 minuti.' },
  already: {
    title: 'Riga già aggiunta',
    text: (on) => (on ? `Hai già aggiunto questa riga il ${on}.` : 'Hai già aggiunto questa riga.'),
  },
  failed: {
    title: 'Riga non aggiunta',
    text: 'Non siamo riusciti ad aggiungere la riga. Riprova più tardi; se non va, scrivi alla segreteria.',
  },
}

/** I testi della pagina dopo «Ho consegnato». */
export const DELIVER_TEXTS: ActionTexts = {
  done: { title: 'Consegna segnata', text: 'Consegna segnata: chi verifica riceve una mail, la segreteria in copia.' },
  already: {
    title: 'Consegna già segnata',
    text: (on) =>
      `${on ? `Hai già segnato la consegna il ${on}.` : 'Hai già segnato la consegna.'} Ora la controlla chi verifica.`,
  },
  failed: {
    title: 'Consegna non segnata',
    text: 'Non siamo riusciti a segnare la consegna. Riprova più tardi; se non va, scrivi alla segreteria.',
  },
}

export const BACK_TO_IO = { href: '/io', label: 'Torna a Io' } as const

export function IoPage(props: {
  /** Il socio, con fino a quando entra: chi è entrato dal link, o chi entra con Access e sta negli ingressi. */
  member: EntryMember | null
  person: ReservedPerson | null
  reserved: Pick<ReservedSnapshot, 'groups' | 'officePageUrl'> | null
  dues: SiteDues | null
  /** Su pages.dev: i ruoli, la riga della Riservata, e niente «Esci». */
  viaAccess: boolean
  /** Gli impegni presi da chi guarda (`commitmentsOf`): con nessuno, la sezione non c'è. */
  commitments: SiteCommitment[]
  today: CalendarDate
}) {
  const { member, person, reserved } = props
  const officePage = person?.roles.includes('office') ? (reserved?.officePageUrl ?? null) : null
  // Quanti «Ho consegnato» ha la pagina: con più di uno, tutti di carta.
  const toDeliver = props.commitments.filter((commitment) => commitment.status !== 'delivered').length
  return (
    <>
      <h1>Io</h1>
      {officePage && (
        <>
          {/* Di carta, sempre (scelta del titolare del 30/11): il pieno, se c'è, è di «I tuoi impegni». */}
          <a class="btn sec" href={officePage}>
            Segreteria
          </a>
          {/* La pagina sta dentro Google, che chiede il suo account: lo si dice prima (docs/design/sistema.md). */}
          <p class="small">Entra con l’account della segreteria.</p>
        </>
      )}
      {props.viaAccess && (
        <>
          <h2>I tuoi ruoli</h2>
          {person && reserved ? (
            <ul class="elenco righe ruoli">
              {roleLabels(person, reserved.groups).map((label) => (
                <li>{label}</li>
              ))}
            </ul>
          ) : (
            <p role="status">I tuoi ruoli non sono ancora arrivati dal Foglio. Riprova fra qualche minuto.</p>
          )}
        </>
      )}
      {member && (
        <>
          <section class="card pagamento" aria-labelledby="la-tua-quota">
            <h2 id="la-tua-quota">La tua quota</h2>
            <Signal tone="ok" shape="pieno">
              Vale fino al {shortDate(member.until)}
            </Signal>
          </section>
          <PayDetails
            title="Per rinnovare"
            dues={props.dues}
            reason={duesReason(member.until.slice(0, 4), member.memberNumber)}
          />
        </>
      )}
      {props.commitments.length > 0 && (
        <section aria-labelledby="i-tuoi-impegni">
          <h2 id="i-tuoi-impegni">I tuoi impegni</h2>
          {props.commitments.map((commitment) => (
            <MyCommitment commitment={commitment} today={props.today} secondary={toDeliver > 1} />
          ))}
        </section>
      )}
      {props.viaAccess ? (
        <p class="small">
          Per la Riservata entra sempre da {new URL(RESERVED_ORIGIN).host}: dal link dei soci non si vede.
        </p>
      ) : (
        <form method="post" action="/esci">
          {/* «discreto»: di solo testo, una parola sottolineata in un'area da 44 px (scelta del titolare del 29/11). */}
          <button type="submit" class="btn discreto">
            Esci
          </button>
        </form>
      )}
    </>
  )
}
