import { useMemo } from 'react'
import type { Constraint } from '../core/constraints'
import type { Pack } from '../core/pack'
import { BAN_PHASE, playersOver } from '../core/players'
import { ROLE_LABEL } from '../core/scout'
import { otherTeam, type SeriesState, type Unavailable } from '../core/series'
import { Portrait } from './Portrait'

type Props = { pack: Pack; series: SeriesState; us: string; gone: ReadonlyMap<string, Unavailable>; constraints: readonly Constraint[]; proven: number }

const SHOWN = 10

/** Each player's proven champions with what the series has burned and this game has banned or taken. */
export function Ledger({ pack, series, us, gone, constraints, proven }: Props) {
  const game = series.games.length
  const teams = useMemo(() => [us, otherTeam(series, us)].map(team => ({ team, rows: playersOver(pack, series, team, team === us ? constraints : [], proven) })), [pack, series, us, constraints, proven])
  return (
    <section className="ledger" aria-labelledby="ledger-title">
      <header>
        <h2 id="ledger-title">What each player has left</h2>
        <p className="hint">Proven champions, most played first, with stage games in the past year. Struck ones were played earlier in this series; dimmed ones are banned or picked in this game.</p>
      </header>
      <div className="ledger-teams">
        {teams.map(({ team, rows }) => (
          <div key={team} className={`ledger-team ${team === us ? 'is-us' : 'is-them'}`}>
            <h3>{pack.memory.teams[team]?.name ?? team}</h3>
            <ul>
              {rows.map(row => {
                const here = row.games[game - 1]
                return (
                  <li key={row.role} className="ledger-row">
                    <span className="ledger-who"><span className="ledger-role">{ROLE_LABEL[row.role]}</span>{row.name}</span>
                    <span className="ledger-pool">
                      {row.proven.slice(0, SHOWN).map(entry => {
                        const status = gone.get(entry.champion)
                        return (
                          <Portrait key={entry.champion} champion={entry.champion} size={32}
                            state={status ? (status.reason === 'burned' ? 'burned' : 'banned') : null}
                            tag={status?.reason === 'burned' ? `G${status.game}` : String(entry.stage || '+')}
                            label={status?.reason === 'burned' ? `${entry.champion}, played in Game ${status.game}` : `${entry.champion}, ${entry.stage} stage ${entry.stage === 1 ? 'game' : 'games'}`} />
                        )
                      })}
                    </span>
                    <span className={`ledger-left ${!here.picked && here.left.length <= BAN_PHASE ? 'is-thin' : ''}`}>
                      {here.picked ? <>on <b>{here.picked}</b></> : <><b>{here.left.length}</b> of {row.proven.length} left</>}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
