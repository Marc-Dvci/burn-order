import { calibrationOf, optionFor, wanted, type Option, type Want } from '../core/advice'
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
  const fitted = calibrationOf(pack).fittedOn
  const span = pack.scout[them]?.days ? 'in the past year' : 'this season'
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const result = outlook ? wanted(pack, series, outlook, us) : null
  const next = result?.next
  const number = series.games.length
  const options = result?.rows.map(w => optionFor(w, next ?? null, result.slots)) ?? []
  const same = options.length > 1 && options.every(o => o.label === options[0].label) ? options[0] : null
  return (
    <aside className={`advice ${pending ? 'is-pending' : ''}`} aria-busy={pending} aria-labelledby="advice-title">
      <header>
        <p className="eyebrow">Your move{next ? ` · next you ${next}` : ''}</p>
        <h2 id="advice-title">What {name(them)} wants</h2>
        <p className="hint">
          {next === 'pick'
            ? `A pick is burned for both teams until the series ends, so these are sorted by the chance ${name(them)} plays it before then.`
            : `A ban lasts one game, so these are sorted by the chance ${name(them)} picks it later in Game ${number}.`}
          {same && <> For each: <b>{same.label.charAt(0).toLowerCase() + same.label.slice(1)}</b>.</>}
        </p>
      </header>
      {result
        ? <ol className="wants">{result.rows.map((w, i) => <WantRow key={w.champion} want={w} option={options[i]} shared={!!same} span={span} />)}</ol>
        : <p className="empty">Simulating the rest of the series…</p>}
      {outlook && (
        <p className="footnote">
          From {outlook.rollouts} simulated finishes of the series, calibrated on {fitted.series} series of {monthYear(fitted.from)} to {monthYear(fitted.before, -1)}.
          {' '}From team strength and side alone, {name(us)} win the series {percent(outlook.seriesWins[us] ?? 0)} of the time
          {series.bestOf === 5 && number < 5 ? ` and Game 5 is played ${percent(outlook.reach[5] ?? 0)} of the time` : ''}: no ban or pick moves these.
        </p>
      )}
    </aside>
  )
}

/** "May 2026" for a day of it, or for the day before the first of the next month. */
const monthYear = (iso: string, shift = 0) => new Date(Date.parse(`${iso}T12:00:00Z`) + shift * 86_400_000).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

function WantRow({ want, option, shared, span }: { want: Want; option: Option; shared: boolean; span: string }) {
  const { theirs, ours } = want
  const ourProof = ours ? `${ours.player}, ${ours.wins === null ? games(ours.games) : `${ours.wins}–${ours.games - ours.wins}`}` : ''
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
