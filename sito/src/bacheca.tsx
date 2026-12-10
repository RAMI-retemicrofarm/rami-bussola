// La bacheca degli impegni (T10), per i soci e per chi entra con Access: /impegni coi filtri Aperti, Presi e Miei, la
// scheda in sette blocchi a /impegni/<id>, e «Mi candido», con la rilettura in cinque righe e la spunta. I filtri sono
// link e «Mi candido» è un modulo HTML: tutto va anche col JavaScript spento. Chi ha preso un impegno, chi verifica e
// chi propone si dicono col ruolo o col GdL, mai col nome né col numero: il numero di chi l'ha preso serve solo per
// «Miei». La bacheca degli aperti è la parte dell'incubatore che vedono i soci: le idee che aspettano un'approvazione
// restano nella Riservata. La Riservata ha la sua scheda, con i numeri soci, in impegni.tsx. Da T10, seconda parte, la
// scheda ha le righe di «A che punto sono» e il giorno della consegna; l'incaricato le scrive da Io (io.tsx).
import {
  COMMITMENT_PAY_LABELS,
  COMMITMENT_TERM_LABELS,
  type CalendarDate,
  type CommitmentStatus as CommitmentStatusName,
  type DoorAnswer,
  type ProgressNote,
  type SiteCommitment,
  type SiteSnapshot,
} from '@bussola/condiviso'
import { WriteToOffice } from './entra.tsx'
import { CONTACT } from './privacy.tsx'
import { formatDay, formatEuro, groupLabel, PrivacyLink, Signal } from './ui.tsx'

export const COMMITMENT_FILTERS = ['aperti', 'presi', 'miei'] as const
export type CommitmentFilter = (typeof COMMITMENT_FILTERS)[number]

/** Il filtro dalla query; quello sconosciuto vale «aperti». */
export const commitmentFilter = (value: string | undefined): CommitmentFilter =>
  COMMITMENT_FILTERS.includes(value as CommitmentFilter) ? (value as CommitmentFilter) : 'aperti'

const filterUrl = (filter: CommitmentFilter) => (filter === 'aperti' ? '/impegni' : `/impegni?filtro=${filter}`)

export const sheetUrl = (id: string) => `/impegni/${encodeURIComponent(id)}`
export const applyUrl = (id: string) => `${sheetUrl(id)}/candidati`

/** Gli aperti, che cercano qualcuno: la bacheca, la Home e il conto accanto ad «Aperti». */
export const openCommitments = (site: SiteSnapshot | null) =>
  site?.commitments.filter((commitment) => commitment.status === 'open') ?? []

type GroupName = (id: string) => string | undefined

export const groupNamesOf = (site: SiteSnapshot | null): GroupName => {
  const names = new Map(site?.groups.map((group) => [group.id, group.name]))
  return (id) => names.get(id)
}

/** Il valore che manca, sempre da solo (in un `dd`, in una riga, dopo un « · »): con l'iniziale come gli altri (TSb). */
const NOT_YET = 'Non ancora scritto'

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('it') + text.slice(1)

/**
 * Il cantiere o GdL: il GdL col suo nome, quando il motore l'ha riconosciuto (nel Foglio può esserci l'id, «GDL-orti»,
 * che a un socio non dice niente); altrimenti com'è scritto.
 */
export function forText(commitment: SiteCommitment, groupName: GroupName): string {
  const group = commitment.groupId ? groupName(commitment.groupId) : undefined
  return group ? groupLabel(group) : commitment.forLabel || NOT_YET
}

/**
 * «Preso · una persona di Semi e Biodiversità»: col ruolo, o col GdL, o con ciò che è scritto. Mai un nome. Un impegno
 * consegnato dice «Consegnato · …», come in Io e in Riservata (collaudo di T10, seconda parte); preso e in corso
 * restano «Preso».
 */
export function takenText(commitment: SiteCommitment, groupName: GroupName): string {
  const group = commitment.groupId ? groupName(commitment.groupId) : undefined
  const who = commitment.assigneeRole || (group ? groupLabel(group) : commitment.forLabel)
  const label = commitment.status === 'delivered' ? 'Consegnato' : 'Preso'
  return who ? `${label} · ${who}` : label
}

const daysText = (days: number) => (days === 1 ? '1 giornata' : `${String(days).replace('.', ',')} giornate`)

/** «fino al 30 gennaio», ma «fino all’8 marzo»: uno, otto e undici si leggono con la vocale davanti. */
function untilText(date: CalendarDate, today: CalendarDate) {
  const day = Number(date.slice(8, 10))
  return `${day === 1 || day === 8 || day === 11 ? 'fino all’' : 'fino al '}${formatDay(date, today)}`
}

/** «5 giornate · fino al 30 gennaio · a progetto», con ciò che c'è. */
export function timeText(commitment: SiteCommitment, today: CalendarDate): string {
  const parts = [
    commitment.days !== null ? daysText(commitment.days) : null,
    commitment.until ? untilText(commitment.until, today) : null,
    commitment.term ? COMMITMENT_TERM_LABELS[commitment.term].toLocaleLowerCase('it') : null,
  ].filter((part) => part !== null)
  return parts.length ? parts.join(' · ') : NOT_YET
}

/** Il compenso nascosto ai soci: la card, la scheda e la rilettura dicono che c'è, non la cifra. */
const HIDDEN_FEE = 'C’è un compenso: la cifra non è pubblicata sulla Bussola.'

/** Il compenso con la cifra nascosta: la cifra la manda il motore solo se «si vede ai soci». */
const hiddenFee = (commitment: SiteCommitment) => commitment.pay === 'paid' && commitment.fee === null

/** «Compenso: 250 €», «C’è un compenso: la cifra non è pubblicata sulla Bussola.», «Rimborso spese». */
export function payText(commitment: SiteCommitment): string {
  if (!commitment.pay) return NOT_YET
  if (hiddenFee(commitment)) return HIDDEN_FEE
  const label = COMMITMENT_PAY_LABELS[commitment.pay]
  return commitment.fee !== null && commitment.pay === 'paid' ? `${label}: ${formatEuro(commitment.fee)}` : label
}

/** Il testo di payText chiuso dal punto, per la rilettura: quello del compenso nascosto ce l'ha già. */
const sentence = (text: string) => (text.endsWith('.') ? text : `${text}.`)

/** Lo stato con la sua forma: aperto, o preso col ruolo. */
function CommitmentStatus({ commitment, groupName }: { commitment: SiteCommitment; groupName: GroupName }) {
  return commitment.status === 'open' ? (
    <Signal tone="ok" shape="dot">
      Aperto
    </Signal>
  ) : (
    <Signal tone="ok" shape="pieno">
      {takenText(commitment, groupName)}
    </Signal>
  )
}

function CommitmentCard(props: { commitment: SiteCommitment; groupName: GroupName; today: CalendarDate }) {
  const { commitment } = props
  return (
    <article class="card" id={commitment.id}>
      <h2 class="scheda-titolo">{commitment.title}</h2>
      {/* «descrizione»: al più due righe nella card; la scheda la dà tutta. */}
      {commitment.what && <p class="testo-libero descrizione">{commitment.what}</p>}
      {/* «fisso»: due colonne di misura fissa, così le etichette stanno allo stesso posto in ogni card. */}
      <dl class="dati fisso">
        <dt>Per</dt>
        <dd>{forText(commitment, props.groupName)}</dd>
        <dt>Tempo</dt>
        <dd>{timeText(commitment, props.today)}</dd>
        {/* Sempre, così un impegno col compenso senza la cifra non sembra volontario. */}
        <dt>Pagamento</dt>
        <dd>{payText(commitment)}</dd>
      </dl>
      <CommitmentStatus commitment={commitment} groupName={props.groupName} />
      <a class="btn sec mini" href={sheetUrl(commitment.id)} aria-label={`Apri la scheda: ${commitment.title}`}>
        Apri la scheda
      </a>
    </article>
  )
}

/** Senza l'istantanea del sito: la parola «Foglio» è della segreteria, il socio non la sa. */
const SITE_MISSING_IMPEGNI =
  'Gli impegni non si vedono per ora. Riprova fra qualche minuto; se non va, scrivi alla segreteria.'

const EMPTY: Record<CommitmentFilter, string> = {
  aperti: 'Non ci sono impegni aperti, per ora. Se hai un’idea, c’è un posto qui sotto.',
  presi: 'Nessun impegno è ancora stato preso.',
  miei: 'Non hai ancora preso nessun impegno.',
}

export function CommitmentsPage(props: {
  site: SiteSnapshot | null
  /** Il numero socio di chi guarda: dal suo link, o dalle Persone della Riservata. Senza, «Miei» non c'è. */
  memberNumber: string | null
  filter: CommitmentFilter
  today: CalendarDate
}) {
  const { site, memberNumber } = props
  const heading = (
    <>
      <h1>Impegni</h1>
      <p class="sub">Lavori da prendere per l’associazione, ognuno con la sua scheda.</p>
    </>
  )
  if (!site)
    return (
      <>
        {heading}
        <p role="status">{SITE_MISSING_IMPEGNI}</p>
        {/* L'unica azione della pagina: il tasto pieno. */}
        <WriteToOffice officeUrl={undefined} primary />
      </>
    )
  const groupName = groupNamesOf(site)
  const open = openCommitments(site)
  const shown: Record<CommitmentFilter, SiteCommitment[]> = {
    aperti: open,
    presi: site.commitments.filter((commitment) => commitment.status !== 'open'),
    miei: site.commitments.filter((commitment) => memberNumber !== null && commitment.assigneeNumber === memberNumber),
  }
  // «Miei» c'è solo per chi ha un numero socio: per gli altri il filtro vale «aperti».
  const filter = props.filter === 'miei' && !memberNumber ? 'aperti' : props.filter
  // Il conto su tutti e tre: col conto su uno solo, gli altri due sembravano un errore.
  const filters: [CommitmentFilter, string][] = [
    ['aperti', `Aperti (${open.length})`],
    ['presi', `Presi (${shown.presi.length})`],
    ...(memberNumber ? [['miei', `Miei (${shown.miei.length})`] as [CommitmentFilter, string]] : []),
  ]
  const commitments = shown[filter]
  return (
    <>
      {heading}
      <nav class="filtri" aria-label="Filtra gli impegni">
        {filters.map(([value, label]) => (
          <a href={filterUrl(value)} aria-current={value === filter ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {commitments.length === 0 && <p role="status">{EMPTY[filter]}</p>}
      {commitments.length === 0 && filter === 'miei' && (
        <a class="voce" href={filterUrl('aperti')}>
          Guarda gli impegni aperti
        </a>
      )}
      {commitments.map((commitment) => (
        <CommitmentCard commitment={commitment} groupName={groupName} today={props.today} />
      ))}
      <section aria-labelledby="idea">
        <h2 id="idea">Hai un’idea?</h2>
        <p>Parlane col rappresentante del tuo GdL. Se non sei in un GdL, scrivi alla segreteria:</p>
        {/* L'indirizzo resta scritto, e si tocca: «voce» è alta 44 px. */}
        <a class="voce" href={`mailto:${CONTACT}`}>
          {CONTACT}
        </a>
        <p>Non sei ancora in un GdL? Il primo giorno ti spiega come entrare.</p>
        <a class="btn sec" href="/primo-giorno">
          Il primo giorno: come si entra in un gruppo
        </a>
      </section>
    </>
  )
}

/** La riga per chi non ha un numero socio: si candida dal suo link, sull'indirizzo dei soci. */
const FROM_PERSONAL_LINK =
  'Ci si candida dal proprio link personale di socio, quello che arriva per mail o su WhatsApp.'

/** «Ci si candida dal proprio link»: e per chi l'ha perso, la strada per chiederlo. */
function FromPersonalLink({ officeUrl }: { officeUrl: string | null | undefined }) {
  return (
    <>
      <p>{FROM_PERSONAL_LINK}</p>
      <p>Non lo trovi? Scrivi alla segreteria.</p>
      <WriteToOffice officeUrl={officeUrl} />
    </>
  )
}

/** «Torna alla scheda», di carta; pieno (`only`) dove è l'unica azione della pagina. */
function BackToSheet({ commitment, only = false }: { commitment: SiteCommitment; only?: boolean }) {
  return (
    <p>
      <a class={only ? 'btn mini' : 'btn sec mini'} href={sheetUrl(commitment.id)}>
        Torna alla scheda
      </a>
    </p>
  )
}

/** «05/11/2026»: il giorno di una riga di «A che punto sono», sempre con l'anno, come in un diario. */
export function numericDay(date: CalendarDate): string {
  const [year, month, day] = date.split('-')
  return `${day}/${month}/${year}`
}

/** Il giorno della consegna a parole: «Consegnato il 20 novembre», o solo «Consegnato» se il giorno non c'è. */
export const deliveredText = (deliveredOn: CalendarDate | null, today: CalendarDate) =>
  deliveredOn ? `Consegnato il ${formatDay(deliveredOn, today)}` : 'Consegnato'

/**
 * «A che punto sono» (T10, seconda parte): le righe dell'incaricato, la più nuova in cima (le ordina il motore), col
 * giorno e il testo; per un consegnato, prima la consegna. Niente, se non c'è niente da dire. Serve anche alla
 * scheda in Riservata (impegni.tsx), che ha le stesse note.
 */
export function ProgressNotes({
  commitment,
  today,
}: {
  commitment: { status: CommitmentStatusName; progress: ProgressNote[]; deliveredOn: CalendarDate | null }
  today: CalendarDate
}) {
  const delivered = commitment.status === 'delivered'
  if (!delivered && !commitment.progress.length) return null
  return (
    <section aria-labelledby="a-che-punto">
      <h2 id="a-che-punto">A che punto sono</h2>
      {delivered && (
        <Signal tone="ok" shape="pieno">
          {deliveredText(commitment.deliveredOn, today)}
        </Signal>
      )}
      {commitment.progress.length > 0 && (
        <dl class="dati impilato note">
          {commitment.progress.map((note) => (
            <>
              <dt>
                <time datetime={note.on}>{numericDay(note.on)}</time>
              </dt>
              <dd class="testo-libero">{note.text}</dd>
            </>
          ))}
        </dl>
      )}
    </section>
  )
}

/** La scheda in sette blocchi, coi titoli della schermata 6. In fondo «Mi candido», se l'impegno è aperto. */
export function CommitmentSheet(props: {
  commitment: SiteCommitment
  site: SiteSnapshot
  memberNumber: string | null
  today: CalendarDate
}) {
  const { commitment, today } = props
  const groupName = groupNamesOf(props.site)
  const day = (value: CalendarDate | null, missing: string) => (value ? formatDay(value, today) : missing)
  const proposer = commitment.proposerRole ? capitalize(commitment.proposerRole) : NOT_YET
  return (
    <>
      <p>
        <a class="btn sec mini" href="/impegni">
          Torna agli impegni
        </a>
      </p>
      <h1>{commitment.title}</h1>
      <CommitmentStatus commitment={commitment} groupName={groupName} />

      {/* I testi liberi del Modulo tengono i loro a capo: «testo-libero» li mostra, senza HTML. */}
      <h2>Cosa si fa</h2>
      <p class="testo-libero">{commitment.what || NOT_YET}</p>

      <h2>Per quale cantiere o GdL</h2>
      <p>{forText(commitment, groupName)}</p>

      <h2>Quanto tempo e fino a quando</h2>
      <p>{timeText(commitment, today)}</p>

      {/* «impilato»: le etichette sopra e il testo sotto, sul telefono (la stilista, style.css). */}
      <h2>Cosa consegni e chi controlla</h2>
      <dl class="dati impilato">
        <dt>Consegni</dt>
        <dd class="testo-libero">{commitment.deliverables || NOT_YET}</dd>
        <dt>Chi controlla</dt>
        <dd>{commitment.verifierRole ? capitalize(commitment.verifierRole) : NOT_YET}</dd>
      </dl>

      <h2>Come vieni pagato o rimborsato</h2>
      <dl class="dati impilato">
        <dt>Come</dt>
        {/* Senza la cifra una riga sola, che dice che il compenso c'è: «Compenso» due volte si leggeva come un errore. */}
        <dd>{hiddenFee(commitment) ? HIDDEN_FEE : commitment.pay ? COMMITMENT_PAY_LABELS[commitment.pay] : NOT_YET}</dd>
        {commitment.pay === 'paid' && commitment.fee !== null && (
          <>
            <dt>Compenso</dt>
            <dd>{formatEuro(commitment.fee)}</dd>
          </>
        )}
      </dl>

      <h2>Chi l’ha approvato</h2>
      <dl class="dati impilato">
        <dt>Proposto da</dt>
        {/* Senza chi propone, la data va a parte: attaccata a «Non ancora scritto» si leggeva «scritto il …» (TSb). */}
        <dd>
          {proposer}
          {commitment.proposedOn &&
            `${commitment.proposerRole ? ', il' : '; proposto il'} ${formatDay(commitment.proposedOn, today)}`}
        </dd>
        <dt>Delibera del Coordinamento</dt>
        <dd>{day(commitment.coordinationOn, 'Non scritta')}</dd>
        <dt>Ratifica del Direttivo</dt>
        <dd>{formatDay(commitment.ratifiedOn, today)}</dd>
      </dl>

      <h2>Se serve smettere</h2>
      <dl class="dati impilato">
        <dt>Se vuoi smettere</dt>
        <dd class="testo-libero">{commitment.howToLeave || NOT_YET}</dd>
        <dt>Se l’associazione lo chiude</dt>
        <dd class="testo-libero">{commitment.howToRevoke || NOT_YET}</dd>
      </dl>

      <ProgressNotes commitment={commitment} today={today} />

      {/* L'incaricato scrive da Io: qui solo la strada, e solo per lui (i moduli non stanno nella scheda). */}
      {props.memberNumber !== null &&
        commitment.assigneeNumber === props.memberNumber &&
        (commitment.status === 'taken' || commitment.status === 'ongoing') && (
          <p>
            <a class="btn sec" href={`/io#impegno-${commitment.id}`}>
              Scrivi a che punto sei, in Io
            </a>
          </p>
        )}

      {commitment.status === 'open' &&
        (props.memberNumber ? (
          <div class="tasto-e-link">
            <a class="btn" href={applyUrl(commitment.id)}>
              Mi candido
            </a>
            <PrivacyLink />
          </div>
        ) : (
          <FromPersonalLink officeUrl={props.site.officeUrl} />
        ))}
    </>
  )
}

/** Un impegno che non c'è, o un indirizzo che non ha la forma di un impegno. */
export function CommitmentNotFound({ siteMissing = false }: { siteMissing?: boolean }) {
  return (
    <>
      <h1>Impegno non trovato</h1>
      <p>{siteMissing ? SITE_MISSING_IMPEGNI : 'Questo impegno non c’è, o non è più sulla bacheca.'}</p>
      {siteMissing && <WriteToOffice officeUrl={undefined} />}
      {/* Un tasto solo è pieno; con «Scrivi alla segreteria» accanto, tutti e due di carta. */}
      <a class={siteMissing ? 'btn sec' : 'btn'} href="/impegni">
        Guarda gli impegni
      </a>
    </>
  )
}

export const APPLY_UNCHECKED = 'Spunta «Ho letto la scheda» per candidarti.'

/**
 * «Mi candido»: la rilettura in cinque righe di cosa si accetta, la spunta «Ho letto la scheda» e il tasto. La spunta
 * è `required`, e il server la ricontrolla: senza, la pagina torna con la riga d'errore e la porta non si chiama.
 */
export function ApplyPage(props: {
  commitment: SiteCommitment
  site: SiteSnapshot
  memberNumber: string | null
  today: CalendarDate
  unchecked?: boolean
}) {
  const { commitment, today } = props
  const groupName = groupNamesOf(props.site)
  if (!props.memberNumber)
    return (
      <>
        <BackToSheet commitment={commitment} />
        <h1>Mi candido</h1>
        <FromPersonalLink officeUrl={props.site.officeUrl} />
      </>
    )
  if (commitment.status !== 'open')
    return (
      <>
        <BackToSheet commitment={commitment} only />
        <h1>Non ci si può più candidare</h1>
        <p>Questo impegno è già preso.</p>
      </>
    )
  // Qui sta dentro la frase «Controlla: …», e il valore che manca resta minuscolo (TSb).
  const verifier = commitment.verifierRole ? capitalize(commitment.verifierRole) : 'non ancora scritto'
  return (
    <>
      <BackToSheet commitment={commitment} />
      <h1>Prima di candidarti</h1>
      <p class="sub">Rileggi cosa accetti per «{commitment.title}».</p>
      <dl class="dati impilato">
        <dt>Cosa si fa</dt>
        <dd class="testo-libero">{commitment.what || NOT_YET}</dd>
        <dt>Per quale cantiere o GdL</dt>
        <dd>{forText(commitment, groupName)}</dd>
        <dt>Quanto tempo e fino a quando</dt>
        <dd>{timeText(commitment, today)}</dd>
        <dt>Cosa consegni e chi controlla</dt>
        <dd class="testo-libero">
          {commitment.deliverables || 'Consegne non ancora scritte.'} Controlla: {verifier}.
        </dd>
        <dt>Come vieni pagato o rimborsato</dt>
        <dd>{sentence(payText(commitment))}</dd>
      </dl>
      <form method="post" action={applyUrl(commitment.id)}>
        <p class="spunta">
          <input
            id="candidatura-letto"
            type="checkbox"
            name="letto"
            value="si"
            required
            // Tornata con l'errore, la pagina porta il fuoco sulla spunta: il telefono scorre lì, con la riga rossa sotto.
            autofocus={props.unchecked}
            aria-invalid={props.unchecked ? 'true' : undefined}
            aria-describedby={props.unchecked ? 'candidatura-errore' : undefined}
          />
          <label for="candidatura-letto">Ho letto la scheda</label>
        </p>
        {props.unchecked && (
          <p id="candidatura-errore" class="errore" role="alert">
            {APPLY_UNCHECKED}
          </p>
        )}
        <div class="tasto-e-link">
          <button type="submit" class="btn">
            Conferma la candidatura
          </button>
          <PrivacyLink />
        </div>
      </form>
    </>
  )
}

/** Il titolo della pagina dopo «Conferma la candidatura», per ogni esito della porta. */
export function applyOutcomeTitle(answer: DoorAnswer | null): string {
  if (answer?.outcome === 'done') return 'Candidatura mandata'
  if (answer?.outcome === 'already') return 'Candidatura già mandata'
  if (answer?.outcome === 'refused') return 'Non puoi candidarti'
  return 'Candidatura non mandata'
}

/**
 * Com'è andata «Mi candido», a parole. `null` è tutto ciò che non è un esito: la porta non configurata, che non
 * risponde o che risponde qualcosa che non si legge. Allora, come per `full`, la candidatura non è partita. Senza
 * l'impegno, che non è nell'istantanea del sito, il rifiuto detto dal sito, senza «Torna alla scheda».
 */
export function ApplyOutcomePage(props: {
  answer: DoorAnswer | null
  commitment: SiteCommitment | null
  today: CalendarDate
  officeUrl: string | null
}) {
  const { answer, commitment } = props
  const title = <h1>{applyOutcomeTitle(answer)}</h1>
  // Fatto o già fatto, «Torna agli impegni» è l'unica azione: il tasto pieno della pagina.
  const back = (
    <a class="btn" href="/impegni">
      Torna agli impegni
    </a>
  )
  if (answer?.outcome === 'done')
    return (
      <>
        {title}
        {/* Il sito non sa se chi ha proposto è indicato: lo sa la porta, nel Foglio. */}
        <p>
          Candidatura mandata. La riceve la segreteria e, se è indicato, chi ha proposto l’impegno. Chi lo prende lo
          decide il Coordinamento.
        </p>
        {back}
      </>
    )
  if (answer?.outcome === 'already')
    return (
      <>
        {title}
        <p>
          {answer.on
            ? `Hai già mandato la candidatura il ${formatDay(answer.on, props.today)}.`
            : 'Hai già mandato la candidatura per questo impegno.'}{' '}
          Non serve rifarla: chi prende l’impegno lo decide il Coordinamento.
        </p>
        {back}
      </>
    )
  if (answer?.outcome === 'refused')
    return (
      <>
        {title}
        <p>Non puoi farlo per questo impegno.</p>
        <p>Forse è appena stato preso: guarda gli altri impegni aperti.</p>
        {/* La strada che la riga propone è il tasto pieno; «Torna alla scheda», se c'è, resta di carta. */}
        <a class="btn" href="/impegni">
          Guarda gli impegni
        </a>
        {commitment && <BackToSheet commitment={commitment} />}
      </>
    )
  if (answer?.outcome === 'noEmail')
    return (
      <>
        {title}
        <p>Non abbiamo una tua mail, e non sapremmo dove risponderti. Scrivi alla segreteria.</p>
        <WriteToOffice officeUrl={props.officeUrl} primary />
      </>
    )
  return (
    <>
      {title}
      <p>Non siamo riusciti a mandare la candidatura. Riprova più tardi; se non va, scrivi alla segreteria.</p>
      {/* Pieno solo se non c'è «Torna alla scheda» accanto. */}
      <WriteToOffice officeUrl={props.officeUrl} primary={!commitment} />
      {commitment && <BackToSheet commitment={commitment} />}
    </>
  )
}

/** I testi della pagina dopo un'azione sull'impegno: il titolo e la riga per «fatto», «già fatto» e «non riuscito». */
export type ActionTexts = {
  done: { title: string; text: string }
  already: { title: string; text: (on: string | null) => string }
  failed: { title: string; text: string }
}

/** Il titolo della pagina dopo un'azione sull'impegno, per ogni esito della porta. */
export function actionOutcomeTitle(answer: DoorAnswer | null, texts: ActionTexts): string {
  if (answer?.outcome === 'done') return texts.done.title
  if (answer?.outcome === 'already') return texts.already.title
  if (answer?.outcome === 'refused') return 'Non puoi farlo'
  return texts.failed.title
}

/** Lo stato della risposta: il rifiuto 403; fatto o già fatto 200; tutto il resto, che non è partito, 503. */
export const actionOutcomeStatus = (answer: DoorAnswer | null) =>
  answer?.outcome === 'refused' ? 403 : answer?.outcome === 'done' || answer?.outcome === 'already' ? 200 : 503

/** Il rifiuto, detto dalla porta o dal sito: la frase del cartamodello per le azioni sugli impegni. */
export const REFUSED_TEXT = 'Non puoi farlo per questo impegno.'

/**
 * Com'è andata un'azione sull'impegno da Io o dalla Riservata («A che punto sono», «Ho consegnato», «Confermo la
 * consegna»), sul modello di ApplyOutcomePage. `null` è tutto ciò che non è un esito, come la scorta finita: l'azione
 * non è partita. Sempre la strada per tornare da dove si è partiti.
 */
export function ActionOutcomePage(props: {
  answer: DoorAnswer | null
  texts: ActionTexts
  today: CalendarDate
  officeUrl: string | null | undefined
  back: { href: string; label: string }
}) {
  const { answer, texts } = props
  // Fatto o già fatto, tornare è l'unica azione e il tasto è pieno; con «Scrivi alla segreteria» accanto, di carta.
  const back = (only: boolean) => (
    <a class={only ? 'btn' : 'btn sec'} href={props.back.href}>
      {props.back.label}
    </a>
  )
  const title = <h1>{actionOutcomeTitle(answer, texts)}</h1>
  if (answer?.outcome === 'done' || answer?.outcome === 'already')
    return (
      <>
        {title}
        <p>
          {answer.outcome === 'done'
            ? texts.done.text
            : texts.already.text(answer.on ? formatDay(answer.on, props.today) : null)}
        </p>
        {back(true)}
      </>
    )
  if (answer?.outcome === 'refused')
    return (
      <>
        {title}
        <p>{REFUSED_TEXT}</p>
        <p>Se pensi che sia un errore, scrivi alla segreteria.</p>
        <WriteToOffice officeUrl={props.officeUrl} />
        {back(false)}
      </>
    )
  return (
    <>
      {title}
      <p>{texts.failed.text}</p>
      <WriteToOffice officeUrl={props.officeUrl} />
      {back(false)}
    </>
  )
}

/** «Cerchiamo persone: N impegni» in Home: gli aperti, fino a tre, e la bacheca. Non c'è se non ce n'è nessuno. */
export function PeopleWanted({ site, today }: { site: SiteSnapshot | null; today: CalendarDate }) {
  const open = openCommitments(site)
  if (!open.length) return null
  const groupName = groupNamesOf(site)
  return (
    <>
      <h2 id="cerchiamo-persone">Cerchiamo persone: {open.length === 1 ? '1 impegno' : `${open.length} impegni`}</h2>
      {/* «righe»: le righe sotto il titolo, senza scatola; il tasto viene dopo l'elenco, non fra le righe. */}
      <div class="righe">
        {open.slice(0, 3).map((commitment) => (
          <article class="riga">
            <div>
              <h3>
                {/* «voce»: il link a tutta riga, alto 44 px, come nella ricerca. */}
                <a class="voce" href={sheetUrl(commitment.id)}>
                  {commitment.title}
                </a>
              </h3>
              <p class="small">
                {forText(commitment, groupName)} · {timeText(commitment, today)}
              </p>
            </div>
          </article>
        ))}
      </div>
      <a class="btn sec" href="/impegni">
        Vedi gli impegni
      </a>
    </>
  )
}
