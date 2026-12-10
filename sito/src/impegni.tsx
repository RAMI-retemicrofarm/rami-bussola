// Gli impegni nella Riservata (T6): «Da approvare», diviso fra chi aspetta il Coordinamento e chi aspetta il
// Direttivo, coi respinti e il loro motivo; «Impegni», con la quota dei coperti (O10) e il compenso pagato senza scheda
// approvata; la scheda di un impegno in sette blocchi, a /riservata/impegni/:id. Chi prende un impegno si dice col GdL
// o col ruolo, mai col nome; chi verifica e chi propone col numero socio e il ruolo nella Riservata. Da T10, seconda
// parte, la scheda ha «A che punto sono», il giorno della consegna e, solo per chi verifica, «Confermo la consegna».
import {
  commitmentCoverage,
  COMMITMENT_OUTCOME_LABELS,
  COMMITMENT_PAY_LABELS,
  COMMITMENT_STATUS_LABELS,
  COMMITMENT_TERM_LABELS,
  COVERAGE_TARGET_PERCENT,
  coverageLabel,
  isCovered,
  toCover,
  type CalendarDate,
  type ReservedCommitment,
  type ReservedPerson,
  type ReservedSnapshot,
  type Role,
} from '@bussola/condiviso'
import { ProgressNotes, type ActionTexts } from './bacheca.tsx'
import { formatDay, formatEuro, groupLabel, plannedAndSpent, Signal } from './ui.tsx'

/** La scheda di un impegno nella Riservata. */
export const reservedSheetUrl = (id: string) => `/riservata/impegni/${encodeURIComponent(id)}`
export const confirmUrl = (id: string) => `${reservedSheetUrl(id)}/conferma`

/** I testi della pagina dopo «Confermo la consegna». */
export const CONFIRM_TEXTS: ActionTexts = {
  done: {
    title: 'Consegna confermata',
    text: 'L’impegno si chiude come completato, e l’incaricato riceve una mail, con la segreteria in copia. La scheda si aggiorna entro 10 minuti.',
  },
  already: {
    title: 'Consegna già confermata',
    text: (on) =>
      on
        ? `La consegna è già stata confermata il ${on}: l’impegno è chiuso.`
        : 'La consegna è già stata confermata: l’impegno è chiuso.',
  },
  failed: {
    title: 'Consegna non confermata',
    text: 'Non siamo riusciti a confermare la consegna. Riprova più tardi; se non va, scrivi alla segreteria.',
  },
}

/** Un impegno che la Riservata non ha, o i dati della Riservata che non sono ancora arrivati. */
export function ReservedCommitmentNotFound({ snapshotMissing }: { snapshotMissing: boolean }) {
  return (
    <>
      <h1>Impegno non trovato</h1>
      <p>
        {snapshotMissing
          ? 'I dati della Riservata non sono ancora arrivati.'
          : 'Questo impegno non c’è, o non è di quest’anno.'}
      </p>
      {/* L'azione sola della pagina: il tasto è pieno (TSb). */}
      <a class="btn" href="/riservata">
        Torna alla Riservata
      </a>
    </>
  )
}

/**
 * «Confermo la consegna»: un tasto, e la riga che dice cosa succede. Lo vede solo chi verifica, cioè la persona della
 * Riservata col numero socio di «chi verifica»; la porta ricontrolla con la mail del JWT.
 */
function ConfirmForm({ commitment }: { commitment: ReservedCommitment }) {
  return (
    <form method="post" action={confirmUrl(commitment.id)}>
      <p>L’impegno si chiude come completato, e l’incaricato riceve una mail.</p>
      <button type="submit" class="btn">
        Confermo la consegna
      </button>
    </form>
  )
}

/** Chi guarda è chi verifica: ha un numero socio, ed è quello di «chi verifica». */
export const isVerifier = (person: ReservedPerson | null, commitment: ReservedCommitment) =>
  !!person?.memberNumber && person.memberNumber === commitment.verifierNumber

/**
 * Denaro uscito prima della ratifica: c'è dello speso, e la scheda non è approvata dal Direttivo. Vale per ogni
 * impegno, anche senza la retribuzione scritta o ancora «da scrivere»: «nessun compenso senza scheda».
 */
export const paidWithoutApproval = (commitment: ReservedCommitment) =>
  (commitment.spent ?? 0) > 0 && commitment.ratifiedOn === null

/** «Preso · una persona di Semi e Biodiversità», «Preso · GdL Orti e Suoli», «Chiuso · completato». */
export function statusText(commitment: ReservedCommitment, groupName: (id: string) => string | undefined): string {
  const label = COMMITMENT_STATUS_LABELS[commitment.status]
  if (commitment.status === 'closed')
    return commitment.outcome ? `${label} · ${COMMITMENT_OUTCOME_LABELS[commitment.outcome]}` : label
  if (commitment.status !== 'taken' && commitment.status !== 'ongoing' && commitment.status !== 'delivered')
    return label
  const group = commitment.groupId ? groupName(commitment.groupId) : undefined
  // Senza ruolo né GdL, il cantiere o l'organo come è scritto: «Preso · Coordinamento». Un valore che il motore non
  // riconosce è già in «Da controllare».
  const who = commitment.assigneeRole || (group ? groupLabel(group) : commitment.forLabel)
  return who ? `${label} · ${who}` : label
}

const groupNames = (snapshot: ReservedSnapshot) => {
  const names = new Map(snapshot.groups.map((group) => [group.id, group.name]))
  return (id: string) => names.get(id)
}

/** Il cantiere o GdL, come la segreteria l'ha scritto o come l'ha riconosciuto il motore. */
const forText = (commitment: ReservedCommitment, groupName: (id: string) => string | undefined) => {
  const group = commitment.groupId ? groupName(commitment.groupId) : undefined
  return group && group === commitment.forLabel ? groupLabel(group) : commitment.forLabel
}

/**
 * Il titolo della riga, che apre la scheda (TSb): al posto del tasto «Apri la scheda», un tocco sul nome. La parte
 * nascosta dice dove porta a chi usa un lettore di schermo; l'area da 44 px la dà «.voce».
 */
function SheetTitle({ commitment }: { commitment: ReservedCommitment }) {
  return (
    <h3>
      <a class="voce" href={reservedSheetUrl(commitment.id)}>
        {commitment.title}
        <span class="vh"> · apri la scheda</span>
      </a>
    </h3>
  )
}

/** Una scheda che aspetta: il titolo, per chi, e la data da cui aspetta. */
function Waiting(props: {
  commitment: ReservedCommitment
  since: string
  groupName: (id: string) => string | undefined
}) {
  const { commitment } = props
  const where = forText(commitment, props.groupName)
  return (
    <article class="riga">
      <div>
        <SheetTitle commitment={commitment} />
        <p class="small">
          {where && `${where} · `}
          {props.since}
        </p>
      </div>
    </article>
  )
}

/**
 * Le righe di «Da approvare»: chi aspetta il Coordinamento, chi aspetta il Direttivo, e i respinti dell'anno. La
 * Riservata ne prende anche il numero del gruppo, così il numero e le righe non vanno ognuno per conto suo.
 */
export function toApproveRows(snapshot: ReservedSnapshot, today: CalendarDate) {
  const year = Number(today.slice(0, 4))
  return {
    proposed: snapshot.commitments.filter((commitment) => commitment.status === 'proposed'),
    approved: snapshot.commitments.filter((commitment) => commitment.status === 'approved'),
    rejected: snapshot.commitments.filter((commitment) => commitment.status === 'rejected' && commitment.year === year),
  }
}

/** «Da approvare»: le proposte che aspettano il Coordinamento, quelle che aspettano il Direttivo, e i respinti. */
export function ToApprove({ snapshot, today }: { snapshot: ReservedSnapshot; today: CalendarDate }) {
  const groupName = groupNames(snapshot)
  const { proposed, approved, rejected } = toApproveRows(snapshot, today)
  const date = (value: CalendarDate | null) => (value ? formatDay(value, today) : 'una data non scritta')
  return (
    <div class="righe">
      {proposed.length === 0 && approved.length === 0 && <p>Nessuna scheda aspetta il Coordinamento o il Direttivo.</p>}
      {proposed.length > 0 && (
        <>
          <p class="gruppo">Aspettano il Coordinamento</p>
          {proposed.map((commitment) => (
            <Waiting
              commitment={commitment}
              since={`Proposto il ${date(commitment.proposedOn)}`}
              groupName={groupName}
            />
          ))}
        </>
      )}
      {approved.length > 0 && (
        <>
          <p class="gruppo">Aspettano il Direttivo</p>
          {approved.map((commitment) => (
            <Waiting
              commitment={commitment}
              since={`Approvato dal Coordinamento il ${date(commitment.coordinationOn)}`}
              groupName={groupName}
            />
          ))}
        </>
      )}
      {rejected.length > 0 && (
        <>
          <p class="gruppo">Respinti</p>
          {rejected.map((commitment) => (
            <article class="riga">
              <div>
                <h3>{commitment.title}</h3>
                <p>
                  <span class="etichetta">Motivo:</span> {commitment.rejectionReason || 'non scritto.'}
                </p>
              </div>
            </article>
          ))}
        </>
      )}
    </div>
  )
}

/**
 * Le righe di «Impegni»: quelli dell'anno, e sotto quelli degli anni prima ancora aperti. Come per «Da approvare», la
 * Riservata ne prende il numero del gruppo e quante hanno il compenso senza scheda.
 */
export function commitmentRows(snapshot: ReservedSnapshot, today: CalendarDate) {
  const year = Number(today.slice(0, 4))
  return {
    ofYear: snapshot.commitments.filter((commitment) => commitment.year === year),
    others: snapshot.commitments.filter((commitment) => commitment.year !== year),
  }
}

/** Gli impegni che si vedono subito; gli altri stanno dietro un «details», come le delibere (TSb). */
const SHOWN_COMMITMENTS = 5

/** Chi sale in vista: prima il compenso senza scheda, poi chi è da coprire e non è coperto, poi gli altri. */
const commitmentRank = (commitment: ReservedCommitment) =>
  paidWithoutApproval(commitment) ? 0 : toCover(commitment) && !isCovered(commitment) ? 1 : 2

/**
 * Le righe in vista e quelle dietro «altre», ognuna divisa fra l'anno e gli anni prima, nell'ordine della scelta. I
 * compensi senza scheda restano in vista tutti, anche oltre cinque: sono il rosso del gruppo. A parità, l'ordine di
 * prima (l'ordinamento è stabile).
 */
function shownCommitments(snapshot: ReservedSnapshot, today: CalendarDate) {
  const { ofYear, others } = commitmentRows(snapshot, today)
  const ranked = [...ofYear, ...others].sort((a, b) => commitmentRank(a) - commitmentRank(b))
  const count = Math.max(SHOWN_COMMITMENTS, ranked.filter(paidWithoutApproval).length)
  const thisYear = new Set(ofYear)
  const split = (rows: ReservedCommitment[]) => ({
    ofYear: rows.filter((commitment) => thisYear.has(commitment)),
    others: rows.filter((commitment) => !thisYear.has(commitment)),
  })
  return { shown: split(ranked.slice(0, count)), hidden: split(ranked.slice(count)) }
}

/** «Impegni»: la quota dei coperti dell'anno, il tasto del Modulo, e ogni impegno col suo stato. */
export function Commitments({ snapshot, today }: { snapshot: ReservedSnapshot; today: CalendarDate }) {
  const groupName = groupNames(snapshot)
  const coverage = commitmentCoverage(snapshot.commitments, Number(today.slice(0, 4)))
  const { ofYear, others } = commitmentRows(snapshot, today)
  const { shown, hidden } = shownCommitments(snapshot, today)
  const hiddenCount = hidden.ofYear.length + hidden.others.length
  // Due righe per impegno (TSb): il titolo, e sotto per chi è e lo stato.
  const row = (commitment: ReservedCommitment) => (
    <article class="riga">
      <div>
        <SheetTitle commitment={commitment} />
        <p class="small">
          {forText(commitment, groupName) || 'Cantiere o GdL non scritto'} · {statusText(commitment, groupName)}
        </p>
        {paidWithoutApproval(commitment) && (
          <Signal tone="bad" shape="tri">
            Compenso senza scheda approvata
          </Signal>
        )}
      </div>
    </article>
  )
  return (
    <>
      {coverage.percent === null ? (
        // I respinti e i ritirati non si coprono, ma si elencano sotto: allora la frase dice «da coprire».
        <p>{ofYear.length > 0 ? 'Nessun impegno da coprire quest’anno.' : 'Nessun impegno quest’anno.'}</p>
      ) : (
        <>
          <p class="quota">
            <b>{coverageLabel(coverage)}</b>
          </p>
          {coverage.percent >= COVERAGE_TARGET_PERCENT ? (
            <Signal tone="ok" shape="pieno">
              Obiettivo raggiunto
            </Signal>
          ) : (
            <Signal tone="warn" shape="dot">
              Obiettivo: almeno l’{COVERAGE_TARGET_PERCENT}%
            </Signal>
          )}
        </>
      )}
      {/* In cima, prima delle righe (TSb): con le righe lunghe, in fondo non si trovava. */}
      {snapshot.commitmentFormUrl && (
        <>
          <p>La scheda di un impegno da scrivere si completa col Modulo.</p>
          <a class="btn sec" href={snapshot.commitmentFormUrl}>
            Proponi un impegno
          </a>
        </>
      )}
      {(ofYear.length > 0 || others.length > 0) && (
        <div class="righe">
          <CommitmentSections rows={shown} row={row} />
          {hiddenCount > 0 && (
            <details class="altre">
              <summary>{hiddenCount === 1 ? 'L’altro impegno' : `Gli altri ${hiddenCount} impegni`}</summary>
              <CommitmentSections rows={hidden} row={row} />
            </details>
          )}
        </div>
      )}
    </>
  )
}

/** Quelli dell'anno, e sotto la loro riga quelli degli anni prima: la riga solo se ce n'è almeno uno. */
function CommitmentSections(props: {
  rows: { ofYear: ReservedCommitment[]; others: ReservedCommitment[] }
  row: (commitment: ReservedCommitment) => unknown
}) {
  const { rows, row } = props
  return (
    <>
      {rows.ofYear.map(row)}
      {rows.others.length > 0 && (
        <>
          <p class="gruppo">Degli anni prima, ancora aperti</p>
          {rows.others.map(row)}
        </>
      )}
    </>
  )
}

const ROLE_LABELS: Record<Role, string> = {
  board: 'Direttivo',
  rep: 'rappresentante',
  office: 'segreteria',
  keeper: 'cura della Bussola',
}

/**
 * Un campo vuoto della scheda, da solo in un «dd» o in un paragrafo: comincia maiuscolo come gli altri valori («Orti e
 * Suoli», «Da 3 a 6 mesi»), dal 30/11 (TSb). Dentro una frase resta minuscolo.
 */
const NOT_YET = 'Non ancora scritto'

/** «socio n. 12 · Direttivo»: il numero, e i ruoli che ha nelle Persone della Riservata. Mai il nome. */
function memberText(snapshot: ReservedSnapshot, number: string | null): string {
  if (!number) return NOT_YET
  const roles = snapshot.people.find((person) => person.memberNumber === number)?.roles ?? []
  return roles.length
    ? `socio n. ${number} · ${roles.map((role) => ROLE_LABELS[role]).join(', ')}`
    : `socio n. ${number}`
}

const orNotYet = (value: string) => value || NOT_YET

/**
 * Un importo che il tesoriere non ha scritto, a parole come gli altri campi vuoti: un «—» da solo non si legge. Questo
 * sta dentro la frase del budget, e resta minuscolo; da solo, nel «Compenso», è NOT_YET.
 */
const euroOrNotYet = (amount: number | null) => (amount === null ? 'non ancora scritto' : formatEuro(amount))

/** «Previsto 800 € · speso 200 € (25%)», o a parole l'importo che manca. */
const budgetText = (commitment: ReservedCommitment) =>
  commitment.planned !== null && commitment.spent !== null
    ? `Previsto ${plannedAndSpent(commitment)}`
    : `Previsto ${euroOrNotYet(commitment.planned)} · speso ${euroOrNotYet(commitment.spent)}`

/** La scheda in sette blocchi. */
export function CommitmentPage({
  commitment,
  snapshot,
  person,
  today,
}: {
  commitment: ReservedCommitment
  snapshot: ReservedSnapshot
  /** Chi guarda: «Confermo la consegna» c'è solo se è chi verifica. */
  person: ReservedPerson | null
  today: CalendarDate
}) {
  const groupName = groupNames(snapshot)
  const day = (value: CalendarDate | null) => (value ? formatDay(value, today) : 'Non ancora')
  return (
    <>
      <p>
        <a class="btn sec mini" href="/riservata">
          Torna alla Riservata
        </a>
      </p>
      <h1>{commitment.title}</h1>
      <p class="sub">
        {statusText(commitment, groupName)} · impegno del {commitment.year}
      </p>
      {commitment.status === 'rejected' && (
        <Signal tone="warn" shape="dot">
          Respinto. Motivo: {commitment.rejectionReason || 'non scritto.'}
        </Signal>
      )}
      {paidWithoutApproval(commitment) && (
        <Signal tone="bad" shape="tri">
          Compenso senza scheda approvata
        </Signal>
      )}

      {/* I testi liberi del Modulo tengono i loro a capo: «testo-libero» li mostra, senza HTML. */}
      <h2>1. Cosa si fa</h2>
      <p class="testo-libero">{orNotYet(commitment.what)}</p>

      <h2>2. Per quale cantiere o GdL</h2>
      <p>{orNotYet(forText(commitment, groupName))}</p>

      <h2>3. Quanto tempo</h2>
      <dl class="dati">
        <dt>Giornate</dt>
        <dd>{commitment.days === null ? 'Non ancora scritte' : String(commitment.days).replace('.', ',')}</dd>
        <dt>Fino a quando</dt>
        <dd>{day(commitment.until)}</dd>
        <dt>Tipo</dt>
        <dd>{commitment.term ? COMMITMENT_TERM_LABELS[commitment.term] : NOT_YET}</dd>
      </dl>

      <h2>4. Cosa si consegna e chi verifica</h2>
      <dl class="dati">
        <dt>Consegne</dt>
        <dd class="testo-libero">{orNotYet(commitment.deliverables)}</dd>
        <dt>Chi verifica</dt>
        <dd>{memberText(snapshot, commitment.verifierNumber)}</dd>
      </dl>

      <h2>5. Come si è pagati</h2>
      <dl class="dati">
        <dt>Retribuzione</dt>
        <dd>{commitment.pay ? COMMITMENT_PAY_LABELS[commitment.pay] : 'Non ancora scritta'}</dd>
        {commitment.pay === 'paid' && (
          <>
            <dt>Compenso</dt>
            <dd>{commitment.fee === null ? NOT_YET : formatEuro(commitment.fee)}</dd>
            <dt>Si vede ai soci</dt>
            <dd>{commitment.feeVisible ? 'Sì' : 'No: vedono il tipo e le giornate, non la cifra'}</dd>
          </>
        )}
        <dt>Budget</dt>
        <dd>{budgetText(commitment)}</dd>
      </dl>

      <h2>6. Chi l’ha approvato</h2>
      <dl class="dati">
        <dt>Proposto da</dt>
        {/* Senza chi propone, la data va a parte: attaccata a «Non ancora scritto» si leggeva «scritto il …» (TSb). */}
        <dd>
          {memberText(snapshot, commitment.proposedBy)}
          {commitment.proposedOn &&
            `${commitment.proposedBy ? ' il' : '; proposto il'} ${formatDay(commitment.proposedOn, today)}`}
        </dd>
        <dt>Delibera del Coordinamento</dt>
        <dd>{day(commitment.coordinationOn)}</dd>
        <dt>Ratifica del Direttivo</dt>
        <dd>{day(commitment.ratifiedOn)}</dd>
      </dl>

      <h2>7. Se serve smettere</h2>
      <dl class="dati">
        <dt>Come si lascia</dt>
        <dd class="testo-libero">{orNotYet(commitment.howToLeave)}</dd>
        <dt>Come si revoca</dt>
        <dd class="testo-libero">{orNotYet(commitment.howToRevoke)}</dd>
      </dl>

      <ProgressNotes commitment={commitment} today={today} />
      {commitment.status === 'closed' && commitment.closedOn && (
        <Signal tone="ok" shape="pieno">
          Chiuso il {formatDay(commitment.closedOn, today)}
          {commitment.outcome && ` · ${COMMITMENT_OUTCOME_LABELS[commitment.outcome]}`}
        </Signal>
      )}
      {commitment.status === 'delivered' && isVerifier(person, commitment) && <ConfirmForm commitment={commitment} />}
    </>
  )
}
