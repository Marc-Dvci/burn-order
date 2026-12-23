import type { Pack } from '../core/pack'
import { longDate } from '../core/scout'
import { isShowcase, otherTeam, wins, type SeriesState } from '../core/series'

type Props = { pack: Pack; series: SeriesState; us: string; onOpenGame: (game: number) => void }

/** The series in one line, with a tab per game: the same on the plan board, the draft and the Brief. */
export function MatchHeader({ pack, series, us, onOpenGame }: Props) {
  const show = pack.showcase
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? show?.names[team] ?? team
  const score = wins(series)
  const replaying = isShowcase(pack, series)
  const now = series.games.length
  // a series started with line-ups read from Leaguepedia: the day they stand at
  const loaded = [us, them].map(t => /@(\d{4}-\d\d-\d\d)$/.exec(t)?.[1]).find(Boolean)
  return (
    <header className="match">
      <div>
        <h1 className="match-score"><span className="us">{name(us)}</span> <b>{score[us]}–{score[them]}</b> <span className="them">{name(them)}</span></h1>
        <p className="match-meta">
          {replaying && show
            ? [show.event.replace(' - ', ', '), show.stage, longDate(show.date), show.patch && `Patch ${show.patch}`, `Best of ${series.bestOf}`, series.record && 'from Leaguepedia'].filter(Boolean).join(' · ')
            : `Your series · Best of ${series.bestOf} · line-ups and pools as of ${longDate(loaded ?? pack.asOf)}`}
        </p>
      </div>
      <nav className="games" aria-label="Games">
        {Array.from({ length: series.bestOf }, (_, i) => i + 1).map(n => {
          const winner = series.games[n - 1]?.winner
          const available = n === now || (replaying && !!show?.games.find(s => s.number === n))
          return (
            <button key={n} type="button" disabled={!available} title={n === now ? 'Current game' : available ? 'Replay Game ' + n + ' with the original earlier games' : undefined} aria-label={'Game ' + n + (winner ? ', ' + name(winner) + ' won' : '')} aria-current={n === now ? 'page' : undefined}
              className={`game-tab ${n === now ? 'is-on' : ''}`} onClick={() => onOpenGame(n)}>
              <span className="game-number">G<span>ame </span>{n}</span>
              {winner && <span className={`dot ${winner === us ? 'us' : 'them'}`} aria-label={`${name(winner)} won`} />}
            </button>
          )
        })}
      </nav>
    </header>
  )
}
