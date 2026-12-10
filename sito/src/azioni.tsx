// Le azioni dei soci verso la porta (T10): «Mi candido» e «Voglio partecipare» e, per l'incaricato, «A che punto sono»
// e «Ho consegnato». Valgono sugli indirizzi dei soci, dove chi passa è entrato dal suo link, e su pages.dev, dietro
// Access. Il numero socio viene solo da chi è entrato, mai dal modulo: la porta lo riceve nel contenuto firmato e
// ricontrolla nel Foglio. «Confermo la consegna» sta solo su pages.dev, con la mail del JWT verificato. La pagina
// aspetta l'esito, perché deve dire com'è andata. Dall'archivio il minimo (il criterio di T9c,
// bacheca-letture.test.tsx): un indirizzo senza la forma giusta si ferma prima del sito e della porta; senza la spunta,
// o con un testo che la porta rifiuterebbe, la porta non si chiama.
import {
  applyPayload,
  cleanProgressText,
  confirmPayload,
  deliverPayload,
  hasEmail,
  contactIn,
  isCommitmentId,
  joinPayload,
  PROGRESS_MAX,
  progressPayload,
  romeDate,
  romeDateTime,
} from '@bussola/condiviso'
import type { Context, MiddlewareHandler } from 'hono'
import {
  ActionOutcomePage,
  actionOutcomeStatus,
  actionOutcomeTitle,
  type ActionTexts,
  ApplyOutcomePage,
  applyOutcomeTitle,
  ApplyPage,
  CommitmentNotFound,
  CommitmentSheet,
  CommitmentsPage,
  commitmentFilter,
} from './bacheca.tsx'
import { doorOf, sendAction } from './door.ts'
import { crossSite } from './entra.tsx'
import type { BussolaEnv } from './env.ts'
import { GroupPage, JoinOutcomePage, joinOutcomeTitle } from './gruppi.tsx'
import { loadSite, memberWorks } from './identity.ts'
import { CONFIRM_TEXTS, ReservedCommitmentNotFound, reservedSheetUrl } from './impegni.tsx'
import {
  BACK_TO_IO,
  DELIVER_TEXTS,
  DeliverFormPage,
  PROGRESS_TEXTS,
  ProgressFormPage,
  type ProgressError,
} from './io.tsx'
import { onMembersHost } from './security.ts'

type C = Context<BussolaEnv>

/** Il numero socio di chi guarda: dal suo link sugli indirizzi dei soci, dalle Persone della Riservata su pages.dev. */
export const viewerNumber = (c: C): string | null =>
  c.get('member')?.memberNumber ?? c.get('person')?.memberNumber ?? null

const today = () => romeDate(new Date())

/**
 * La forma di un id di GdL come la porta lo accetta (`parseJoinPayload` in condiviso/src/actions.ts): un testo senza
 * spazi, di al più 40 caratteri. Se il GdL c'è lo dice il sito; se c'è davvero, la porta nel Foglio.
 */
const GROUP_ID = /^\S{1,40}$/

/** La POST arriva da un altro sito: al posto del «Forbidden» nudo di `hono/csrf`, come sugli indirizzi dei soci. */
function CrossSitePage() {
  return (
    <>
      <h1>Riprova dalla pagina della Bussola</h1>
      <p>
        La richiesta non è arrivata da una pagina della Bussola, e per sicurezza l’abbiamo fermata. Torna alla pagina e
        tocca di nuovo il tasto.
      </p>
      <a class="btn" href="/">
        Vai alla Home
      </a>
    </>
  )
}

/**
 * Su pages.dev il controllo dell'origine delle POST dei soci, quello che sugli indirizzi dei soci fa già la porta dei
 * soci (entra.tsx) prima di ogni pagina. Va prima di leggere il modulo e prima della porta.
 */
export const sameOriginForm: MiddlewareHandler<BussolaEnv> = async (c, next) => {
  if (onMembersHost(c) || !(await crossSite(c))) return next()
  c.status(403)
  return c.render(<CrossSitePage />, { title: 'Riprova dalla pagina' })
}

const formOf = async (c: C) => c.req.parseBody().catch(() => ({}) as Record<string, unknown>)

/** 404: l'impegno non c'è, o l'istantanea del sito non è ancora arrivata. */
const notFound = (c: C, siteMissing: boolean) => {
  c.status(404)
  return c.render(<CommitmentNotFound siteMissing={siteMissing} />, {
    title: 'Impegno non trovato',
    section: 'impegni',
  })
}

/**
 * 403 a una POST per un impegno o un GdL con la forma giusta ma che non è nell'istantanea del sito: la porta non si
 * chiama, e la pagina dice il rifiuto come quando lo dice la porta. La GET resta 404, «non trovato».
 */
const REFUSED = { outcome: 'refused' } as const

/** L'impegno dell'indirizzo, se ha la forma di un impegno ed è nel sito; il sito non si legge per un id malformato. */
async function commitmentOf(c: C) {
  const id = c.req.param('id') ?? ''
  if (!isCommitmentId(id)) return { site: null, commitment: undefined, wellFormed: false }
  const site = await loadSite(c.env.BUSSOLA)
  return { site, commitment: site?.commitments.find((candidate) => candidate.id === id), wellFormed: true }
}

/** GET /impegni: la bacheca, coi filtri. */
export const commitmentsPage = async (c: C) =>
  c.render(
    <CommitmentsPage
      site={await loadSite(c.env.BUSSOLA)}
      memberNumber={viewerNumber(c)}
      filter={commitmentFilter(c.req.query('filtro'))}
      today={today()}
    />,
    { title: 'Impegni', section: 'impegni' },
  )

/** GET /impegni/<id>: la scheda. */
export async function commitmentSheet(c: C) {
  const { site, commitment, wellFormed } = await commitmentOf(c)
  if (!site || !commitment) return notFound(c, wellFormed && !site)
  return c.render(
    <CommitmentSheet commitment={commitment} site={site} memberNumber={viewerNumber(c)} today={today()} />,
    {
      title: commitment.title,
      section: 'impegni',
    },
  )
}

/** GET /impegni/<id>/candidati: la rilettura e la spunta; senza numero socio, la riga che dice dove candidarsi. */
export async function applyPage(c: C) {
  const { site, commitment, wellFormed } = await commitmentOf(c)
  if (!site || !commitment) return notFound(c, wellFormed && !site)
  const memberNumber = viewerNumber(c)
  if (!memberNumber) c.status(403)
  return c.render(<ApplyPage commitment={commitment} site={site} memberNumber={memberNumber} today={today()} />, {
    title: 'Mi candido',
    section: 'impegni',
  })
}

/**
 * POST /impegni/<id>/candidati. Lo stato dell'impegno non si guarda qui: un aperto che nel Foglio è appena stato preso
 * lo sa solo la porta, che rifiuta, e la pagina dice «Non puoi farlo per questo impegno.».
 */
export async function apply(c: C) {
  const { site, commitment, wellFormed } = await commitmentOf(c)
  if (!site) return notFound(c, wellFormed)
  const page = { title: 'Mi candido', section: 'impegni' } as const
  if (!commitment) {
    c.status(403)
    return c.render(
      <ApplyOutcomePage answer={REFUSED} commitment={null} today={today()} officeUrl={site.officeUrl} />,
      {
        ...page,
        title: applyOutcomeTitle(REFUSED),
      },
    )
  }
  const memberNumber = viewerNumber(c)
  if (!memberNumber) {
    c.status(403)
    return c.render(<ApplyPage commitment={commitment} site={site} memberNumber={null} today={today()} />, page)
  }
  const form = await formOf(c)
  if (form.letto !== 'si') {
    c.status(400)
    return c.render(
      <ApplyPage commitment={commitment} site={site} memberNumber={memberNumber} today={today()} unchecked />,
      page,
    )
  }
  const door = doorOf(c.env)
  const answer = door
    ? await sendAction(door, 'apply', applyPayload({ memberNumber, commitmentId: commitment.id }))
    : null
  c.status(answer?.outcome === 'refused' ? 403 : answer && answer.outcome !== 'full' ? 200 : 503)
  return c.render(
    <ApplyOutcomePage answer={answer} commitment={commitment} today={today()} officeUrl={site.officeUrl} />,
    { ...page, title: applyOutcomeTitle(answer) },
  )
}

/**
 * POST /gruppi/<id>/partecipa. Come per «Mi candido», se il GdL ha un referente con la mail lo decide la porta: la
 * pagina del gruppo il modulo lo mostra solo quando il sito dice di sì.
 */
export async function join(c: C) {
  const id = c.req.param('id') ?? ''
  const site = GROUP_ID.test(id) ? await loadSite(c.env.BUSSOLA) : null
  const group = site?.groups.find((candidate) => candidate.id === id)
  if (site && !group) {
    c.status(403)
    return c.render(<JoinOutcomePage answer={REFUSED} group={null} today={today()} officeUrl={site.officeUrl} />, {
      title: joinOutcomeTitle(REFUSED),
      section: 'gruppi',
    })
  }
  if (!site || !group) {
    c.status(404)
    return c.render(
      <>
        <h1>Gruppo non trovato</h1>
        <p>Questo gruppo non c’è, o ha cambiato nome.</p>
        {/* L'unica azione della pagina: il tasto pieno. */}
        <a class="btn" href="/gruppi">
          Guarda i Gruppi
        </a>
      </>,
      { title: 'Gruppo non trovato', section: 'gruppi' },
    )
  }
  const memberNumber = viewerNumber(c)
  const form = memberNumber ? await formOf(c) : {}
  if (!memberNumber || form.consenso !== 'si') {
    // Senza numero socio la pagina del gruppo dice da dove si chiede; senza la spunta, la riga d'errore.
    c.status(memberNumber ? 400 : 403)
    const instant = new Date()
    return c.render(
      <GroupPage
        group={group}
        site={site}
        reserved={onMembersHost(c) ? memberWorks(site) : c.get('reserved')}
        person={c.get('person')}
        now={romeDateTime(instant)}
        today={romeDate(instant)}
        memberNumber={memberNumber}
        joinUnchecked={!!memberNumber}
      />,
      { title: group.name, section: 'gruppi' },
    )
  }
  const door = doorOf(c.env)
  const answer = door ? await sendAction(door, 'join', joinPayload({ memberNumber, groupId: group.id })) : null
  c.status(answer?.outcome === 'refused' ? 403 : answer && answer.outcome !== 'full' ? 200 : 503)
  return c.render(<JoinOutcomePage answer={answer} group={group} today={today()} officeUrl={site.officeUrl} />, {
    title: joinOutcomeTitle(answer),
    section: 'gruppi',
  })
}

/**
 * Perché un testo di «A che punto sono» non passa `cleanProgressText`, nell'ordine in cui conviene dirlo: prima ciò
 * che non deve uscire (una mail, una chiocciola, un telefono, con lo stesso riconoscimento delle istantanee), poi la
 * lunghezza. Ciò che resta è un carattere di controllo.
 */
export function progressError(raw: string): ProgressError {
  const flat = raw.replace(/\s+/g, ' ').trim()
  if (flat.includes('@') || hasEmail(flat)) return 'email'
  if (contactIn(flat)) return 'phone'
  if (flat.length < 3 || flat.length > PROGRESS_MAX) return 'length'
  return 'other'
}

/** Il rifiuto detto dal sito, prima della porta, con la sua strada indietro. */
function refuseAction(c: C, texts: ActionTexts, back: { href: string; label: string }, officeUrl?: string | null) {
  c.status(403)
  return c.render(
    <ActionOutcomePage answer={REFUSED} texts={texts} today={today()} officeUrl={officeUrl} back={back} />,
    { title: actionOutcomeTitle(REFUSED, texts), section: back.href === '/io' ? 'io' : 'riservata' },
  )
}

/**
 * POST /io/impegni/<id>/a-che-punto e /io/impegni/<id>/consegnato, dell'incaricato. Che chi manda sia l'incaricato
 * non si guarda qui: lo decide la porta nel Foglio, che rifiuta, e la pagina dice «Non puoi farlo per questo
 * impegno.». Qui si ferma solo ciò che il sito sa già: l'impegno che non ha, chi non ha un numero socio, il testo che
 * la porta rifiuterebbe e la spunta che manca.
 */
async function assigneeAction(c: C, action: 'progress' | 'deliver') {
  const texts = action === 'progress' ? PROGRESS_TEXTS : DELIVER_TEXTS
  const { site, commitment, wellFormed } = await commitmentOf(c)
  if (!site) return notFound(c, wellFormed)
  const memberNumber = viewerNumber(c)
  if (!commitment || !memberNumber) return refuseAction(c, texts, BACK_TO_IO, site.officeUrl)
  const page = { title: action === 'progress' ? 'A che punto sono' : 'Ho consegnato', section: 'io' } as const
  const form = await formOf(c)
  let payload: string
  if (action === 'progress') {
    const raw = typeof form.testo === 'string' ? form.testo : ''
    const text = cleanProgressText(raw)
    if (text === null) {
      c.status(400)
      return c.render(<ProgressFormPage commitment={commitment} error={progressError(raw)} text={raw} />, page)
    }
    payload = progressPayload({ memberNumber, commitmentId: commitment.id, text })
  } else {
    if (form.consegnato !== 'si') {
      c.status(400)
      return c.render(<DeliverFormPage commitment={commitment} />, page)
    }
    payload = deliverPayload({ memberNumber, commitmentId: commitment.id })
  }
  const door = doorOf(c.env)
  const answer = door ? await sendAction(door, action, payload) : null
  c.status(actionOutcomeStatus(answer))
  return c.render(
    <ActionOutcomePage answer={answer} texts={texts} today={today()} officeUrl={site.officeUrl} back={BACK_TO_IO} />,
    { ...page, title: actionOutcomeTitle(answer, texts) },
  )
}

/** POST /io/impegni/<id>/a-che-punto: «A che punto sono». */
export const progress = (c: C) => assigneeAction(c, 'progress')

/** POST /io/impegni/<id>/consegnato: «Ho consegnato». */
export const deliver = (c: C) => assigneeAction(c, 'deliver')

/**
 * POST /riservata/impegni/<id>/conferma: «Confermo la consegna», solo su pages.dev (sugli indirizzi dei soci la
 * Riservata rimanda lì). La mail è quella del JWT verificato, mai del modulo; se è di chi verifica, e se l'impegno è
 * consegnato, lo decide la porta. Qui si ferma solo l'impegno che l'istantanea riservata non ha.
 */
export async function confirm(c: C) {
  const id = c.req.param('id') ?? ''
  const snapshot = c.get('reserved')
  if (!isCommitmentId(id) || !snapshot) {
    c.status(404)
    return c.render(<ReservedCommitmentNotFound snapshotMissing={!snapshot} />, {
      title: 'Impegno non trovato',
      section: 'riservata',
    })
  }
  const commitment = snapshot.commitments.find((candidate) => candidate.id === id)
  const email = c.get('accessEmail')
  if (!commitment || !email)
    return refuseAction(c, CONFIRM_TEXTS, { href: '/riservata', label: 'Torna alla Riservata' })
  const back = { href: reservedSheetUrl(commitment.id), label: 'Torna alla scheda' }
  const door = doorOf(c.env)
  const answer = door ? await sendAction(door, 'confirm', confirmPayload({ email, commitmentId: commitment.id })) : null
  c.status(actionOutcomeStatus(answer))
  return c.render(
    <ActionOutcomePage answer={answer} texts={CONFIRM_TEXTS} today={today()} officeUrl={undefined} back={back} />,
    { title: actionOutcomeTitle(answer, CONFIRM_TEXTS), section: 'riservata' },
  )
}
