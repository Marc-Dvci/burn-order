import { calibrationOf, wanted, type Option, type Want } from '../core/advice'
import { liveOption, type Projection } from '../core/liveAdvice'
import type { Pack } from '../core/pack'
import { percent, ROLE_LABEL } from '../core/scout'
import { otherTeam, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { Portrait } from './Portrait'

type Props = { pack: Pack; series: SeriesState; us: string; outlook: Outlook | null; pending: boolean; choice: Projection }

const games = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`

/** What the opponent wants, with one recommended option per champion: ban it, or take it first. */
export function Advice({ pack, series, us, outlook, pending, choice }: Props) {
  const them = otherTeam(series, us)
  const calibration = calibrationOf(pack)
  const fitted = calibration?.fittedOn
  const span = pack.scout[them]?.days ? 'in the past year' : 'this season'
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const result = outlook ? wanted(pack, series, outlook, us) : null
  const next = result?.next
  const check = calibration?.check
  const sample = next === 'pick' ? check?.restOfSeries : check?.thisGame
  const number = series.games.length
  const options = result?.rows.map(w => liveOption(w, next ?? null, result.slots, choice)) ?? []
  const same = options.length > 1 && options.every(o => o.label === options[0].label) ? options[0] : null
  return (
    <aside className={`advice ${pending ? 'is-pending' : ''}`} aria-busy={pending} aria-labelledby="advice-title">
      <header>
        <p className="eyebrow">Opponent demand{next ? ` · next you ${next}` : ''}</p>
        <h2 id="advice-title">What {name(them)} wants</h2>
        <p className="hint">
          {next === 'pick'
            ? `A pick removes a champion for the series. Use the series column to spot picks both teams want.`
            : `A ban lasts one game. Start with the champions ${name(them)} is most likely to pick in Game ${number}.`}
          {!same && <> Each row shows one option.</>}
          {same && <> <b>{same.label}</b> for all {options.length}.</>}
        </p>
      </header>
      {result
        ? <ol className="wants">{result.rows.map((w, i) => <WantRow key={w.champion} want={w} option={options[i]} shared={!!same} span={span} />)}</ol>
        : <p className="empty">Playing out the rest of the series…</p>}
      {outlook && (
        <div className="footnote">
          <p>Pick estimates from {outlook.rollouts} simulated series finishes. {fitted
            ? 'Calibrated on ' + fitted.series + ' series before ' + fitted.before + '.'
            : 'Each percentage shows how often the champion was picked in the simulations.'}</p>
          {check && sample && next && <details className="forecast-check">
            <summary>Forecast results on {check.series} series</summary>
            <p>
            The top five covered {(sample.topFive * 100).toFixed(1)}% of remaining picks
            {next === 'pick' ? ' across the series' : ' in the current game'} vs {(sample.meta * 100).toFixed(1)}% for league popularity.
            {' '}95% interval for the difference, {sample.interval.map(x => (x > 0 ? '+' : '') + (x * 100).toFixed(1)).join(' to ')} points.
            </p>
          </details>}
          <details className="series-baseline">
            <summary>Series outlook by score, strength and side</summary>
            <p>At this score, team strength and side give the following baseline.
              {' '}{name(us)} win the series {percent(outlook.seriesWins[us] ?? 0)} of the time.</p>
          </details>
        </div>
      )}
    </aside>
  )
}

function WantRow({ want, option, shared, span }: { want: Want; option: Option; shared: boolean; span: string }) {
  const { theirs, ours } = want
  const ourProof = ours && (option.kind === 'take' || option.kind === 'ban or take') ? `${ours.player}, ${ours.wins === null ? games(ours.games) : `${ours.wins}–${ours.games - ours.wins}`}` : ''
  return (
    <li className={option.kind === 'take' ? 'is-take' : ''}>
      <Portrait champion={want.champion} size={36} decorative />
      <span className="want-main">
        <span className="want-name">{want.champion}</span>
        <span className="want-proof">{theirs ? `${theirs.player}, ${theirs.wins === null ? games(theirs.games) : `${theirs.wins}–${theirs.games - theirs.wins} ${span}`}` : `not in their pools ${span}`}</span>
        {(!shared || ourProof) && (
          <span className="want-option" title={option.kind === 'take' || option.kind === 'ban or take' ? `You would play it later in ${percent(want.ourLater)} of finishes` : undefined}>
            {!shared && <b>{option.label}</b>}{!shared && (option.kind === 'expect' || ourProof) ? ' · ' : ''}{option.kind === 'expect' ? 'no ban left for you this game' : ourProof && `yours: ${ourProof}`}
          </span>
        )}
      </span>
      <span className="want-p">
        <span title="Chance they pick it later in this game"><b>{percent(want.thisGame)}</b> this game</span>
        <span title="Chance they pick it before the series ends"><b>{percent(want.restOfSeries)}</b> series</span>
      </span>
    </li>
  )
}
