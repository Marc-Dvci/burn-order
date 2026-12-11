import calibration from '../data/calibration.json'
import { optionFor, wanted, type Slots, type Want } from '../core/advice'
import type { Pack } from '../core/pack'
import { percent, ROLE_LABEL } from '../core/scout'
import { otherTeam, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { Portrait } from './Portrait'

type Props = { pack: Pack; series: SeriesState; us: string; outlook: Outlook | null; pending: boolean }

const games = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`

/** What the opponent wants, with one recommended option per champion: ban it, or take it first. */
export function Advice({ pack, series, us, outlook, pending }: Props) {
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const result = outlook ? wanted(pack, series, outlook, us) : null
  const next = result?.next
  const number = series.games.length
  return (
    <aside className={`advice ${pending ? 'is-pending' : ''}`} aria-busy={pending} aria-labelledby="advice-title">
      <header>
        <p className="eyebrow">Your move{next ? ` · next you ${next}` : ''}</p>
        <h2 id="advice-title">What {name(them)} wants</h2>
        <p className="hint">
          {next === 'pick'
            ? `Your next action is a pick, and a pick is burned for both teams until the series ends. Sorted by the chance ${name(them)} plays it before the series ends.`
            : `A ban lasts one game. Sorted by the chance ${name(them)} picks it later in Game ${number}.`}
        </p>
      </header>
      {result
        ? <ol className="wants">{result.rows.map(w => <WantRow key={w.champion} want={w} next={next ?? null} slots={result.slots} />)}</ol>
        : <p className="empty">Simulating the rest of the series…</p>}
      {outlook && (
        <p className="footnote">
          {outlook.rollouts} finishes of the series simulated from this slot, with the forecast drafting for both teams and
          game winners drawn from team strength and side. Chances are calibrated on {calibration.fittedOn.series} series played from May to June 2026.
          {' '}{name(us)} win the series in {percent(outlook.seriesWins[us] ?? 0)} of finishes
          {series.bestOf === 5 && number < 5 ? `; Game 5 is reached in ${percent(outlook.reach[5] ?? 0)}` : ''}.
        </p>
      )}
    </aside>
  )
}

function WantRow({ want, next, slots }: { want: Want; next: 'pick' | 'ban' | null; slots: Slots }) {
  const theirs = want.theirs
  const ours = want.ours
  const option = optionFor(want, next, slots)
  return (
    <li className={option.kind === 'take' ? 'is-take' : ''}>
      <Portrait champion={want.champion} size={36} eager decorative />
      <span className="want-main">
        <span className="want-name">{want.champion}</span>
        <span className="want-proof">{theirs ? `${theirs.player} · ${ROLE_LABEL[theirs.role]} · ${games(theirs.games)}${theirs.wins === null ? '' : `, ${theirs.wins}–${theirs.games - theirs.wins}`}` : 'not in their pools this season'}</span>
        <span className="want-option">
          <b>{option.label}</b>
          {option.kind === 'take' || option.kind === 'ban or take'
            ? <> · {ours!.player} {games(ours!.games)}{ours!.wins === null ? '' : `, ${ours!.wins}–${ours!.games - ours!.wins}`} · you would play it later in {percent(want.ourLater)}</>
            : option.kind === 'expect' ? ' · no ban left for you this game' : ours ? ` · ${ours.player} ${games(ours.games)}` : ''}
        </span>
      </span>
      <span className="want-p">
        <span title="Chance they pick it later in this game"><b>{percent(want.thisGame)}</b> this game</span>
        <span title="Chance they pick it before the series ends"><b>{percent(want.restOfSeries)}</b> series</span>
      </span>
    </li>
  )
}
