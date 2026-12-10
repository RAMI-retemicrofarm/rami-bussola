// /gruppi e /gruppi/<id>: cosa fa ogni GdL, chi lo segue, come si partecipa, dove e quando, il prossimo incontro e
// come contattarlo. I referenti col nome solo se hanno dato il consenso, gli altri col ruolo; mai mail né telefoni:
// il contatto è la chat del gruppo se è aperta ai soci, altrimenti la segreteria. Su pages.dev il rappresentante vede
// anche il prossimo incontro del suo gruppo non visibile ai soci, e i suoi tasti. Da T10, dopo «Come si partecipa»,
// «Voglio partecipare»: col consenso il referente riceve nome e mail del socio, e gli scrive. È un modulo HTML, che va
// anche col JavaScript spento; se il GdL non ha un referente con la mail, si scrive alla segreteria.
import {
  nextMeeting,
  type CalendarDate,
  type DoorAnswer,
  type LocalDateTime,
  type Referent,
  type ReservedPerson,
  type SiteGroup,
  type SiteSnapshot,
} from '@bussola/condiviso'
import { WriteToOffice } from './entra.tsx'
import { repGroupId, type Works } from './identity.ts'
import { CONTACT } from './privacy.tsx'
import { formatDay, formatMeeting, MeetingCard, PrivacyLink } from './ui.tsx'

/** Il messaggio quando l'istantanea del sito non c'è ancora. */
export const SITE_MISSING = 'I gruppi non sono ancora arrivati dal Foglio. Riprova fra qualche minuto.'

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('it') + text.slice(1)

/** «Lia Prova, referente»; senza consenso solo «Referente». */
const referentLabel = (referent: Referent) =>
  referent.name ? `${referent.name}, ${referent.role}` : capitalize(referent.role)

/** Il prossimo incontro del gruppo: per il suo rappresentante anche quelli non visibili ai soci. */
function groupMeeting(
  groupId: string,
  site: SiteSnapshot,
  reserved: Works | null,
  person: ReservedPerson | null,
  now: LocalDateTime,
) {
  if (reserved && repGroupId(person) === groupId) {
    const meeting = nextMeeting(reserved.meetings, now, groupId)
    if (meeting) return { meeting, internal: !meeting.membersCanSee }
  }
  const meeting = nextMeeting(site.meetings, now, groupId)
  return meeting ? { meeting, internal: false } : null
}

export function GroupsPage(props: { site: SiteSnapshot | null; now: LocalDateTime; today: CalendarDate }) {
  const { site } = props
  return (
    <>
      <h1>Gruppi</h1>
      <p class="sub">I Gruppi di Lavoro (GdL): cosa fanno, chi li segue e come si partecipa.</p>
      {!site ? (
        <p role="status">{SITE_MISSING}</p>
      ) : site.groups.length === 0 ? (
        <p role="status">Non ci sono ancora gruppi.</p>
      ) : (
        <ul class="elenco">
          {site.groups.map((group) => {
            const meeting = nextMeeting(site.meetings, props.now, group.id)
            return (
              <li class="card">
                <a class="voce" href={groupUrl(group.id)}>
                  {group.name}
                </a>
                {group.mission && <p>{group.mission}</p>}
                {meeting && <p class="small">Prossimo incontro: {formatMeeting(meeting.startsAt, props.today)}</p>}
              </li>
            )
          })}
        </ul>
      )}
      <a class="btn sec" href="/primo-giorno">
        Il primo giorno: come si entra in un gruppo
      </a>
    </>
  )
}

/**
 * «Come contattarlo». La chat è sempre di secondo piano, come «Entra su Meet» qui sopra: un solo tasto pieno per
 * pagina. Lo è «Voglio partecipare»; senza (`primary`) lo è «Scrivi alla segreteria», se c'è.
 */
function Contact({ group, officeUrl, primary }: { group: SiteGroup; officeUrl: string | null; primary: boolean }) {
  if (group.chatUrl)
    return (
      <>
        <p>La chat del gruppo è aperta ai soci: entra e presentati.</p>
        <a class="btn sec" href={group.chatUrl}>
          Entra nella chat del gruppo
        </a>
      </>
    )
  return (
    <>
      <p>La chat del gruppo è solo per chi partecipa. Scrivi alla segreteria: ti mette in contatto coi referenti.</p>
      {officeUrl && (
        <a class={primary ? 'btn' : 'btn sec'} href={officeUrl}>
          Scrivi alla segreteria
        </a>
      )}
    </>
  )
}

export const groupUrl = (id: string) => `/gruppi/${encodeURIComponent(id)}`
export const joinUrl = (id: string) => `${groupUrl(id)}/partecipa`

const CONSENT = 'Il referente può ricevere la mia mail'
export const JOIN_UNCHECKED = `Spunta «${CONSENT}» per mandare la richiesta.`
const OFFICE_ONLY = 'Per entrare in questo gruppo scrivi alla segreteria:'

/**
 * «Voglio partecipare», se il GdL ha un referente con la mail e chi guarda ha un numero socio. La spunta del consenso
 * è `required`, e il server la ricontrolla: senza, la pagina torna con la riga d'errore e la porta non si chiama.
 */
function JoinForm(props: { group: SiteGroup; memberNumber: string | null; unchecked?: boolean }) {
  const { group } = props
  if (!group.hasReferentMail)
    return (
      <>
        <p>{OFFICE_ONLY}</p>
        {/* L'indirizzo resta scritto, e si tocca: «voce» è alta 44 px. Il tasto «Scrivi alla segreteria» è in fondo. */}
        <a class="voce" href={`mailto:${CONTACT}`}>
          {CONTACT}
        </a>
      </>
    )
  if (!props.memberNumber)
    return <p>Si chiede di entrare dal proprio link personale di socio, quello che arriva per mail o su WhatsApp.</p>
  return (
    <form method="post" action={joinUrl(group.id)}>
      <p>Se vuoi che il referente ti scriva, gli arrivano il tuo nome e la tua mail.</p>
      <p class="spunta">
        <input
          id="partecipa-consenso"
          type="checkbox"
          name="consenso"
          value="si"
          required
          // Tornata con l'errore, la pagina porta il fuoco sulla spunta: il telefono scorre lì, con la riga rossa sotto.
          autofocus={props.unchecked}
          aria-invalid={props.unchecked ? 'true' : undefined}
          aria-describedby={props.unchecked ? 'partecipa-errore' : undefined}
        />
        <label for="partecipa-consenso">{CONSENT}</label>
      </p>
      {props.unchecked && (
        <p id="partecipa-errore" class="errore" role="alert">
          {JOIN_UNCHECKED}
        </p>
      )}
      <div class="tasto-e-link">
        <button type="submit" class="btn">
          Voglio partecipare
        </button>
        <PrivacyLink />
      </div>
    </form>
  )
}

/** Il titolo della pagina dopo «Voglio partecipare», per ogni esito della porta. */
export function joinOutcomeTitle(answer: DoorAnswer | null): string {
  if (answer?.outcome === 'done') return 'Richiesta mandata'
  if (answer?.outcome === 'already') return 'Hai già chiesto di entrare'
  if (answer?.outcome === 'refused') return 'Non puoi chiedere di entrare'
  return 'Richiesta non mandata'
}

/**
 * Com'è andata «Voglio partecipare», a parole. `null` è tutto ciò che non è un esito: la porta non configurata, che non
 * risponde o che risponde qualcosa che non si legge. Allora, come per `full`, la richiesta non è partita. Senza il
 * gruppo, che non è nell'istantanea del sito, il rifiuto detto dal sito, col tasto verso i Gruppi.
 */
export function JoinOutcomePage(props: {
  answer: DoorAnswer | null
  group: SiteGroup | null
  today: CalendarDate
  officeUrl: string | null
}) {
  const { answer, group } = props
  const title = <h1>{joinOutcomeTitle(answer)}</h1>
  const office = answer === null || answer.outcome === 'full' || answer.outcome === 'noEmail'
  // Il «Torna a…» è pieno quando è l'azione sola della pagina (TSb); accanto alla segreteria resta di carta.
  const backClass = office || answer?.outcome === 'noReferent' ? 'btn sec' : 'btn'
  const back = group ? (
    <a class={backClass} href={groupUrl(group.id)}>
      Torna al gruppo
    </a>
  ) : (
    <a class={backClass} href="/gruppi">
      Guarda i Gruppi
    </a>
  )
  const text =
    answer?.outcome === 'done'
      ? 'Fatto: il referente riceve il tuo nome e la tua mail, e ti scriverà.'
      : answer?.outcome === 'already'
        ? answer.on
          ? `Hai già chiesto di entrare il ${formatDay(answer.on, props.today)}. Il referente ha il tuo nome e la tua mail.`
          : 'Hai già chiesto di entrare in questo gruppo. Il referente ha il tuo nome e la tua mail.'
        : answer?.outcome === 'refused'
          ? 'Non puoi farlo per questo gruppo.'
          : answer?.outcome === 'noReferent'
            ? `Questo gruppo non ha un referente a cui mandarla. Scrivi a ${CONTACT}: ti mette in contatto col gruppo.`
            : answer?.outcome === 'noEmail'
              ? 'Non abbiamo una tua mail, e il referente non saprebbe dove scriverti. Scrivi alla segreteria: ti mette in contatto col gruppo.'
              : 'Non siamo riusciti a mandare la richiesta. Riprova più tardi; se non va, scrivi alla segreteria.'
  return (
    <>
      {title}
      <p>{text}</p>
      {answer?.outcome === 'noReferent' && (
        <a class="btn" href={`mailto:${CONTACT}`}>
          Scrivi alla segreteria
        </a>
      )}
      {office && <WriteToOffice officeUrl={props.officeUrl} />}
      {back}
    </>
  )
}

export function GroupPage(props: {
  group: SiteGroup
  site: SiteSnapshot
  reserved: Works | null
  person: ReservedPerson | null
  now: LocalDateTime
  today: CalendarDate
  /** Il numero socio di chi guarda (T10): senza, «Voglio partecipare» non c'è. */
  memberNumber?: string | null
  /** La richiesta è arrivata senza la spunta del consenso. */
  joinUnchecked?: boolean
}) {
  const { group, site } = props
  const next = groupMeeting(group.id, site, props.reserved, props.person, props.now)
  const mine = repGroupId(props.person) === group.id
  // «Voglio partecipare» è il tasto pieno della pagina quando c'è; allora Meet e chat sono di secondo piano.
  const joinShown = group.hasReferentMail && !!props.memberNumber
  const reservedGroup = props.reserved?.groups.find((candidate) => candidate.id === group.id)
  return (
    <>
      <h1>{group.name}</h1>
      <p class="sub">{group.mission || 'Gruppo di Lavoro di RAMI.'}</p>
      {mine && (
        <section class="card mia" aria-labelledby="mio-gruppo">
          <h2 id="mio-gruppo">È il tuo gruppo</h2>
          <a class="btn sec" href="/cantieri?filtro=mio">
            Aggiorna il tuo gruppo
          </a>
          {reservedGroup?.newMeetingUrl && (
            <a class="btn sec" href={reservedGroup.newMeetingUrl}>
              Aggiungi un incontro
            </a>
          )}
        </section>
      )}

      <h2>Chi lo segue</h2>
      {group.referents.length ? (
        <ul class="referenti">
          {group.referents.map((referent) => (
            <li>{referentLabel(referent)}</li>
          ))}
        </ul>
      ) : (
        <p>Il gruppo non ha ancora un referente.</p>
      )}

      <h2>Come si partecipa</h2>
      <p>{group.howToJoin || 'Scrivi alla segreteria: ti mette in contatto coi referenti.'}</p>
      <JoinForm group={group} memberNumber={props.memberNumber ?? null} unchecked={props.joinUnchecked} />

      <h2>Dove e quando</h2>
      <p>{group.whereWhen || 'Il gruppo non l’ha ancora scritto.'}</p>

      <h2 id="incontro">Prossimo incontro</h2>
      {next ? (
        <div class="card">
          <MeetingCard meeting={next.meeting} internal={next.internal} secondary today={props.today} />
        </div>
      ) : (
        <p>Nessun incontro in calendario nei prossimi 60 giorni.</p>
      )}

      <h2>Come contattarlo</h2>
      <Contact group={group} officeUrl={site.officeUrl} primary={!joinShown} />
    </>
  )
}
