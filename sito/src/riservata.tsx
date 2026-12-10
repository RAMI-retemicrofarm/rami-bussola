// /riservata, nell'ordine della schermata 4 e del cartamodello: i tre numeri in cima e, da TSb, nove gruppi chiusi
// (dalla prova in cinque del 26/10 si scorreva troppo: prima c'erano i salti, poi la scelta del titolare del 29/11 di
// gruppi che fanno da indice, col nome, il numero e ciò che chiede di agire), i cantieri fermi o in ritardo
// con la quota degli aggiornati (O4), chi chiede aiuto, le scadenze a 30 giorni con gli adempimenti fatti in ritardo
// (O7), da T6 le schede da approvare e gli impegni coi coperti (O10), i numeri dei soci con la riga dei rinnovi (O8,
// da T4), le ultime delibere, le questioni aperte e il budget per cantiere e impegno. Chi segue è un ruolo, mai un
// nome: lo controlla il motore (readRole), la pagina mostra il ruolo così com'è. Dei soci arrivano solo i numeri
// (v1/soci.json): mai un nome né una mail.
import {
  deadlineCounts,
  deadlinesToWatch,
  freshProjects,
  lateDutiesDone,
  lateDutiesYears,
  projectSignals,
  recentResolutions,
  RENEWAL_TARGET_PERCENT,
  renewalsLabel,
  type BudgetLine,
  type CalendarDate,
  type MembersSnapshot,
  type ReservedBudget,
  type ReservedProject,
  type ReservedResolution,
  type ReservedSnapshot,
  type WatchedDeadline,
} from '@bussola/condiviso'
import { commitmentRows, Commitments, paidWithoutApproval, ToApprove, toApproveRows } from './impegni.tsx'
import {
  formatDay,
  formatInstant,
  groupLabel,
  KIND_LABELS,
  lateLabel,
  pastLabel,
  plannedAndSpent,
  Signal,
  staleLabel,
} from './ui.tsx'

/** Le delibere che si vedono subito; le altre stanno dietro un «details». */
const SHOWN_RESOLUTIONS = 5

/** Il bersaglio di O4: almeno l'80% dei cantieri aperti aggiornati da meno di 30 giorni. */
const FRESH_TARGET = 80

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** Una cosa senza nessuno che la segue: le righe la dicono in rosso, il titolo del gruppo la conta. */
const unowned = (role: string) => !role.trim()

/** «Segue: il tesoriere», oppure il triangolo rosso: una cosa senza nessuno chiede una persona. */
function Owner({ role }: { role: string }) {
  return unowned(role) ? (
    <Signal tone="bad" shape="tri">
      Nessuno la segue
    </Signal>
  ) : (
    <p>Segue: {role}</p>
  )
}

/** La riga rossa sul titolo di un gruppo, «2 in ritardo»: a zero non c'è. */
const alert = (count: number, words: string) => (count > 0 ? [`${count} ${words}`] : [])

/**
 * Un gruppo della Riservata (TSb, pezzo 17 di docs/design/componenti.md): parte chiuso, e si apre col dito e con la
 * tastiera. Sul titolo il nome, il numero delle righe e, in rosso col triangolo, quante chiedono di agire. Dentro
 * «summary» solo il titolo e degli span: il suo contenuto può essere solo testo, più un titolo.
 */
function Group(props: { id: string; title: string; count: number | null; alerts?: string[]; children: unknown }) {
  return (
    <details class="sezione" id={props.id}>
      <summary>
        <h2 class="testa">
          {props.title}
          {props.count !== null && <span class="conto"> · {props.count}</span>}
        </h2>
        {(props.alerts ?? []).map((words) => (
          <span class="stato bad">
            <span class="tri" aria-hidden="true"></span>
            {words}
          </span>
        ))}
      </summary>
      {props.children}
    </details>
  )
}

/** Una scadenza: cosa, tipo e data, il ritardo a parole e chi la segue. */
/** Una riga delle scadenze. Il titolo è un h4: sta sotto il suo titoletto, che è un h3 (TSe). */
function DeadlineRow({ item: { deadline, signals }, today }: { item: WatchedDeadline; today: CalendarDate }) {
  return (
    <article class="riga">
      <div>
        <h4>{deadline.what}</h4>
        <p class="small">
          {KIND_LABELS[deadline.kind]} · {formatDay(deadline.dueOn, today)}
        </p>
        {signals.lateByDays !== null && (
          <Signal tone="bad" shape="tri">
            {lateLabel(signals.lateByDays)}
          </Signal>
        )}
        {signals.overdueByDays !== null && (
          <Signal tone="warn" shape="dot">
            {pastLabel(signals.overdueByDays)}
          </Signal>
        )}
        <Owner role={deadline.ownerRole} />
      </div>
    </article>
  )
}

/**
 * Una delibera. Col verbale nel Drive la riga si apre dal titolo (TSb), al posto del tasto «Apri il verbale»: la parte
 * nascosta dice dove porta a chi usa un lettore di schermo, e l'area da 44 px la dà «.voce».
 */
function Resolution({ resolution, today }: { resolution: ReservedResolution; today: CalendarDate }) {
  return (
    <article class="riga">
      <div>
        <h3>
          {resolution.minutesUrl ? (
            <a class="voce" href={resolution.minutesUrl}>
              {resolution.subject}
              <span class="vh"> · apri il verbale</span>
            </a>
          ) : (
            resolution.subject
          )}
        </h3>
        <p class="small">
          {resolution.body} · {formatDay(resolution.date, today)}
          {resolution.ratifiedOn && ` · ratificata il ${formatDay(resolution.ratifiedOn, today)}`}
        </p>
        {!resolution.minutesUrl && (
          <Signal tone="warn" shape="dot">
            Verbale non ancora nel Drive
          </Signal>
        )}
      </div>
    </article>
  )
}

/** La somma di una colonna, ai centesimi; null se nessuna riga ha l'importo. */
function total(lines: readonly BudgetLine[], column: 'planned' | 'spent'): number | null {
  const amounts = lines.map((line) => line[column]).filter((amount): amount is number => amount !== null)
  return amounts.length ? Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100 : null
}

// Niente tabella a più colonne: a 320 px e con lo zoom al 200% ogni riga va a capo e non scorre.
function Budget({ budget, today }: { budget: ReservedBudget; today: CalendarDate }) {
  if (!budget.lines.length) return <p>Il tesoriere non ha ancora inserito i numeri.</p>
  const totals = { planned: total(budget.lines, 'planned'), spent: total(budget.lines, 'spent') }
  return (
    <div class="righe">
      {budget.lines.map((line) => (
        <article class="riga">
          <div>
            <h3>{line.label}</h3>
            <p>Previsto {plannedAndSpent(line)}</p>
          </div>
        </article>
      ))}
      <p class="totale">
        <b>Totale:</b> previsto {plannedAndSpent(totals)}
      </p>
      {budget.updatedOn && <p class="piccolo">Aggiornato dal tesoriere il {formatDay(budget.updatedOn, today)}.</p>}
    </div>
  )
}

/**
 * Finché il libro soci non è nel Foglio soci i conteggi sono tutti a zero: «0 in regola» e «Rinnovi: 0 su 0» sarebbero
 * numeri finti. Basta una riga, anche di un receduto, perché i numeri siano veri.
 */
const hasRegister = (members: MembersSnapshot) => members.counts.members + members.counts.left > 0

/** I numeri dei soci: i conteggi per stato e, da gennaio ad aprile, la riga dei rinnovi. Solo numeri. */
function Members({ members, today }: { members: MembersSnapshot | null; today: CalendarDate }) {
  if (!members) return <p>I numeri dei soci non sono ancora arrivati dalla segreteria.</p>
  const { counts, renewals } = members
  if (!hasRegister(members)) return <p>L’anagrafica dei soci non è ancora nella Bussola.</p>
  const year = Number(members.asOf.slice(0, 4))
  return (
    <>
      <div class="numeri">
        <p class="card">
          <b>{counts.inGoodStanding}</b> in regola
        </p>
        <p class="card">
          <b>{counts.dueForRenewal}</b> da rinnovare
        </p>
        <p class="card">
          <b>{counts.notInGoodStanding}</b> non in regola
        </p>
        <p class="card">
          <b>{counts.paidAhead}</b> già in regola per il {year + 1}
        </p>
      </div>
      <div class="righe">
        <p class="riga">
          Soci non receduti: {counts.members} · receduti: {counts.left}
        </p>
        {renewals && (
          <>
            <p class="quota">
              <b>{renewalsLabel(renewals)}</b>
            </p>
            {renewals.percent > RENEWAL_TARGET_PERCENT ? (
              <Signal tone="ok" shape="pieno">
                Obiettivo raggiunto
              </Signal>
            ) : (
              <Signal tone="warn" shape="dot">
                Obiettivo: oltre il {RENEWAL_TARGET_PERCENT}% al {Number(renewals.until.slice(3))}/
                {Number(renewals.until.slice(0, 2))}
              </Signal>
            )}
          </>
        )}
        <p class="piccolo">
          Contati il {formatDay(members.asOf, today)}: chi è in regola si calcola dai pagamenti registrati.
        </p>
      </div>
    </>
  )
}

export function RiservataPage(props: {
  snapshot: ReservedSnapshot | null
  /** I numeri dei soci (da T4); null finché la segreteria non li ha pubblicati. */
  members?: MembersSnapshot | null
  today: CalendarDate
}) {
  const { snapshot, today } = props
  const heading = (
    <>
      <h1>Riservata</h1>
      {/* Chi aggiorna cosa sta in fondo, dopo l'ultimo gruppo (TSb): in cima rimandava i gruppi oltre lo schermo. */}
      <p class="sub">Il quadro dell’associazione.</p>
    </>
  )
  if (!snapshot)
    return (
      <>
        {heading}
        <p role="status">I dati della Riservata non sono ancora arrivati dal Foglio. Riprova fra qualche minuto.</p>
      </>
    )

  const groups = new Map(snapshot.groups.map((group) => [group.id, group.name]))
  const groupName = (project: ReservedProject) => groupLabel(groups.get(project.groupId) ?? project.groupId)
  const flagged = snapshot.projects
    .map((project) => ({ project, signals: projectSignals(project, today, snapshot.staleDays) }))
    .filter(({ signals }) => signals.needsUpdate)
    .sort(
      (a, b) =>
        (b.signals.lateByDays ?? -1) - (a.signals.lateByDays ?? -1) ||
        (b.signals.daysSinceUpdate ?? Infinity) - (a.signals.daysSinceUpdate ?? Infinity),
    )
  const helpWanted = snapshot.projects.filter((project) => project.helpWanted)
  const fresh = freshProjects(snapshot.projects, today)
  const counts = deadlineCounts(snapshot.deadlines, today)
  const watched = deadlinesToWatch(snapshot.deadlines, today)
  // Le scadenze in tre parti, ognuna col titoletto che dice ciò che dicono le sue righe (TSe, scelta del titolare del
  // 2/12): «In ritardo» gli adempimenti col triangolo rosso; «Passate» le altre già passate, le misure col pallino, che
  // non sono un ritardo (`condiviso/src/deadlines.ts`); «Nei prossimi 30 giorni» le prossime, che il numero in cima
  // conta. Prima le misure passate stavano sotto «In ritardo».
  const late = watched.filter(({ signals }) => signals.daysLeft < 0 && signals.lateByDays !== null)
  const past = watched.filter(({ signals }) => signals.daysLeft < 0 && signals.lateByDays === null)
  const upcoming = watched.filter(({ signals }) => signals.daysLeft >= 0)
  const lateDuties = watched.filter(({ signals }) => signals.lateByDays !== null).length
  const row = (item: WatchedDeadline) => <DeadlineRow item={item} today={today} />
  const noUpcoming = <p>Nessuna scadenza nei prossimi 30 giorni.</p>
  const resolutions = recentResolutions(snapshot.resolutions, today)
  const hidden = resolutions.slice(SHOWN_RESOLUTIONS)
  // I numeri sui titoli dei gruppi vengono dalle stesse righe che i gruppi disegnano, e le righe rosse dagli stessi
  // stati che le righe scrivono col triangolo: il titolo non va per conto suo.
  const toApprove = toApproveRows(snapshot, today)
  const commitments = commitmentRows(snapshot, today)
  const commitmentList = [...commitments.ofYear, ...commitments.others]
  const unpaid = commitmentList.filter(paidWithoutApproval).length
  const members = props.members ?? null

  return (
    <>
      {heading}
      <div class="numeri">
        <p class="card">
          <b>{flagged.length}</b> {plural(flagged.length, 'cantiere fermo o in ritardo', 'cantieri fermi o in ritardo')}
        </p>
        <p class="card">
          <b>{counts.next}</b>{' '}
          {plural(counts.next, 'scadenza nei prossimi 30 giorni', 'scadenze nei prossimi 30 giorni')}
        </p>
        {/* Il rosso c'è solo col triangolo (TSb). */}
        {counts.unowned ? (
          <p class="card allerta">
            <span class="tri" aria-hidden="true"></span>
            <b>{counts.unowned}</b> {plural(counts.unowned, 'scadenza senza nessuno', 'scadenze senza nessuno')}
          </p>
        ) : (
          <p class="card">
            <b>0</b> scadenze senza nessuno
          </p>
        )}
      </div>
      {lateDuties > 0 && (
        <Signal tone="bad" shape="tri">
          {plural(lateDuties, '1 adempimento in ritardo', `${lateDuties} adempimenti in ritardo`)}
        </Signal>
      )}

      <Group
        id="cantieri"
        title="Cantieri fermi o in ritardo"
        count={flagged.length}
        alerts={alert(flagged.filter(({ signals }) => signals.lateByDays !== null).length, 'in ritardo')}
      >
        {fresh.percent === null ? (
          <p>Nessun cantiere aperto.</p>
        ) : (
          <>
            <p class="quota">
              <b>{`Cantieri aggiornati da meno di 30 giorni: ${fresh.fresh} su ${fresh.open} (${fresh.percent}%)`}</b>
            </p>
            {fresh.percent >= FRESH_TARGET ? (
              <Signal tone="ok" shape="pieno">
                Obiettivo raggiunto
              </Signal>
            ) : (
              <Signal tone="warn" shape="dot">
                Obiettivo: almeno l’{FRESH_TARGET}%
              </Signal>
            )}
          </>
        )}
        <div class="righe">
          {flagged.length === 0 && <p>Nessun cantiere fermo o in ritardo.</p>}
          {flagged.map(({ project, signals }) => (
            <article class="riga">
              <div>
                <h3>{project.title}</h3>
                <p class="small">{groupName(project)}</p>
                {signals.lateByDays !== null && (
                  <Signal tone="bad" shape="tri">
                    {lateLabel(signals.lateByDays)}
                  </Signal>
                )}
                {signals.stale && (
                  <Signal tone="warn" shape="dot">
                    {staleLabel(signals.daysSinceUpdate)}
                  </Signal>
                )}
              </div>
            </article>
          ))}
        </div>
      </Group>

      <Group id="aiuto" title="Chiedono aiuto" count={helpWanted.length}>
        <div class="righe">
          {helpWanted.length === 0 && <p>Nessun cantiere chiede aiuto.</p>}
          {helpWanted.map((project) => (
            <article class="riga">
              <div>
                <h3>{project.title}</h3>
                <p class="small">{groupName(project)}</p>
                <p>
                  <span class="etichetta">Serve aiuto:</span> {project.helpWanted}
                </p>
              </div>
            </article>
          ))}
        </div>
      </Group>

      {/* «Scadenze», e non più «Scadenze dei prossimi 30 giorni» (TSe): il numero conta tutte le righe del gruppo, come
          negli altri gruppi, anche le passate; i 30 giorni li dice il titoletto delle prossime, che c'è sempre quando
          ce n'è una, e che ha tante righe quante ne conta la carta in cima. Un titoletto senza righe sotto non c'è.
          I titoletti sono titoli (h3) e le righe stanno un livello sotto (h4): chi usa un lettore di schermo passa da
          un titolo all'altro, e «Nei prossimi 30 giorni», uscito dal titolo del gruppo, lo deve incontrare (dalla
          revisione di TSe). L'aspetto è quello delle etichette di prima. */}
      <Group
        id="scadenze"
        title="Scadenze"
        count={watched.length}
        alerts={[
          ...alert(lateDuties, 'in ritardo'),
          ...alert(watched.filter(({ signals }) => signals.unowned).length, 'senza nessuno'),
        ]}
      >
        <div class="righe">
          {late.length > 0 && (
            <>
              <h3 class="gruppo">In ritardo</h3>
              {late.map(row)}
            </>
          )}
          {past.length > 0 && (
            <>
              <h3 class="gruppo">Passate</h3>
              {past.map(row)}
            </>
          )}
          {upcoming.length > 0 ? (
            <>
              <h3 class="gruppo">Nei prossimi 30 giorni</h3>
              {upcoming.map(row)}
            </>
          ) : (
            noUpcoming
          )}
          {lateDutiesYears(today).map((year) => (
            <p class="totale">
              Adempimenti fatti in ritardo nel {year}: {lateDutiesDone(snapshot.deadlines, year)}
            </p>
          ))}
        </div>
      </Group>

      <Group
        id="approvare"
        title="Da approvare"
        count={toApprove.proposed.length + toApprove.approved.length + toApprove.rejected.length}
      >
        <ToApprove snapshot={snapshot} today={today} />
      </Group>

      <Group
        id="impegni"
        title="Impegni"
        count={commitmentList.length}
        alerts={alert(unpaid, plural(unpaid, 'compenso senza scheda', 'compensi senza scheda'))}
      >
        <Commitments snapshot={snapshot} today={today} />
      </Group>

      {/* Il numero dei soci è quello dei soci in regola, il primo dei riquadri; senza l'anagrafica non c'è. */}
      <Group id="soci" title="Soci" count={members && hasRegister(members) ? members.counts.inGoodStanding : null}>
        <Members members={members} today={today} />
      </Group>

      <Group id="delibere" title="Ultime delibere" count={resolutions.length}>
        <div class="righe">
          {resolutions.length === 0 && <p>Nessuna delibera negli ultimi 12 mesi.</p>}
          {resolutions.slice(0, SHOWN_RESOLUTIONS).map((resolution) => (
            <Resolution resolution={resolution} today={today} />
          ))}
          {hidden.length > 0 && (
            <details class="altre">
              <summary>
                {hidden.length === 1
                  ? 'L’altra delibera degli ultimi 12 mesi'
                  : `Le altre ${hidden.length} delibere degli ultimi 12 mesi`}
              </summary>
              {hidden.map((resolution) => (
                <Resolution resolution={resolution} today={today} />
              ))}
            </details>
          )}
        </div>
      </Group>

      <Group
        id="questioni"
        title="Questioni aperte"
        count={snapshot.issues.length}
        alerts={alert(snapshot.issues.filter((issue) => unowned(issue.ownerRole)).length, 'senza nessuno')}
      >
        <div class="righe">
          {snapshot.issues.length === 0 && <p>Nessuna questione aperta.</p>}
          {snapshot.issues.map((issue) => (
            <article class="riga">
              <div>
                <h3>{issue.what}</h3>
                {issue.since && <p class="small">Aperta dal {formatDay(issue.since, today)}</p>}
                <Owner role={issue.ownerRole} />
              </div>
            </article>
          ))}
        </div>
      </Group>

      <Group id="budget" title="Budget per cantiere e impegno" count={snapshot.budget.lines.length}>
        <Budget budget={snapshot.budget} today={today} />
      </Group>

      <p class="piccolo">
        Cantieri e richieste d’aiuto li aggiornano i rappresentanti dei GdL, gli impegni chi li propone e chi li prende,
        il resto la segreteria e il tesoriere.
      </p>
      <p class="piccolo">Aggiornato il {formatInstant(snapshot.publishedAt)}.</p>
    </>
  )
}
