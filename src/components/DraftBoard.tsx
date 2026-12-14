import type { Pack } from '../core/pack'
import { ORDER, current, otherTeam, type SeriesState } from '../core/series'
import { NO_BAN } from '../core/wiki'
import { Portrait } from './Portrait'

type Props = {
  pack: Pack
  series: SeriesState
  us: string
  ranks: ({ rank: number; p: number } | null)[]
}

const PHASES = [
  { label: 'Bans', slots: [0, 1, 2, 3, 4, 5] },
  { label: 'Picks', slots: [6, 7, 8, 9, 10, 11] },
  { label: 'Bans', slots: [12, 13, 14, 15] },
  { label: 'Picks', slots: [16, 17, 18, 19] },
]

/** The 20 actions of the current game in tournament order, each team in its own column. */
export function DraftBoard({ pack, series, us, ranks }: Props) {
  const game = current(series)
  const them = otherTeam(series, us)
  const teamOf = (slot: number) => (ORDER[slot][1] === 'F' ? game.first : otherTeam(series, game.first))
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const side = (team: string) => (game.blue === team ? 'Blue' : 'Red')
  const columns = [us, them]
  return (
    <section className="board" aria-label="Draft board">
      <div className="board-head">
        {columns.map(team => (
          <div key={team} className={`board-team ${team === us ? 'is-us' : 'is-them'}`}>
            <strong>{name(team)}</strong>
            <span>{side(team)} side{game.first === team ? ' · drafts first' : ''}</span>
          </div>
        ))}
      </div>
      {PHASES.map((phase, p) => (
        <div key={p} className="board-phase">
          <div className="board-phase-label">{phase.label}</div>
          <div className="board-phase-grid">
            {columns.map(team => (
              <ol key={team} className="board-column">
                {phase.slots.filter(slot => teamOf(slot) === team).map(slot => {
                  const action = game.actions[slot]
                  const active = slot === game.actions.length && !game.winner
                  const rank = ranks[slot]
                  return (
                    <li key={slot} className={`slot ${ORDER[slot][0]} ${active ? 'is-active' : ''} ${action ? 'is-done' : ''}`}
                      aria-current={active ? 'step' : undefined}>
                      <span className="slot-number">{slot + 1}</span>
                      {action?.champion === NO_BAN
                        ? <span className="slot-name slot-none">No ban</span>
                        : action
                        ? <>
                          <Portrait champion={action.champion} size={28} state={action.kind === 'ban' ? 'banned' : null} decorative />
                          <span className="slot-name">{action.champion}</span>
                          {rank && <span className={`slot-rank ${rank.rank <= 5 ? 'is-hit' : ''}`} title={`Forecast rank ${rank.rank}, ${(rank.p * 100).toFixed(1)}%`}>#{rank.rank}</span>}
                        </>
                        : <span className="slot-empty">{active ? 'Now' : ''}</span>}
                    </li>
                  )
                })}
              </ol>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
