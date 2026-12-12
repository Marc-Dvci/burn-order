import { depthText } from '../core/burn'
import type { Move, Moves as MovesType } from '../core/moves'
import type { Plan } from '../core/plans'
import type { DryPlayer } from '../core/players'
import { percent } from '../core/scout'
import { Portrait } from './Portrait'

type Props = { moves: MovesType; plans: Plan[]; them: string; dry: DryPlayer | null; onCommit: (champion: string) => void }

const games = (n: number) => `${n} stage ${n === 1 ? 'game' : 'games'}`

/** Our best bans or picks at this slot, each with the reason it is there. */
export function Moves({ moves, plans, them, dry, onCommit }: Props) {
  const short = (id: string) => plans.find(p => p.id === id)?.short.toLowerCase() ?? id
  const why = (m: Move): string[] => {
    const out: string[] = []
    if (m.kind === 'ban') {
      const last = dry?.champions.some(c => c.champion === m.champion) ? dry : null
      if (last) out.push(last.champions.length === 1 ? `${last.name}'s last proven champion` : `one of ${last.name}'s last ${last.champions.length} proven champions`)
      const closed = m.changes.filter(c => c.after === 0)
      const thinned = m.changes.filter(c => c.after > 0)
      if (closed.length) out.push(`closes ${closed.slice(0, 2).map(c => short(c.plan)).join(' and ')}`)
      if (thinned.length) out.push(`${closed.length ? 'thins' : 'cuts'} ${thinned.slice(0, last ? 1 : 2).map(c => `${short(c.plan)} ${depthText(c.before)} → ${depthText(c.after)}`).join(', ')}${thinned.length > (last ? 1 : 2) ? ` and ${thinned.length - (last ? 1 : 2)} more` : ''}`)
      if (m.theirPlayer && !last) out.push(`${m.theirPlayer.player}, ${games(m.theirPlayer.games)}`)
      if (m.costsUs) out.push(`costs your ${short(m.costsUs.plan)} plan a ban`)
      return out
    }
    if (m.fills.length) out.push(m.fills[0].toLowerCase())
    const c = m.changes[0]
    if (c && c.after > c.before) out.push(`${short(c.plan)} ${depthText(c.before)} → ${depthText(c.after)} bans to close`)
    if (c && c.after === 0) out.push(`ends the ${short(c.plan)} plan`)
    if (m.ourPlayer) out.push(`${m.ourPlayer.player}, ${games(m.ourPlayer.games)}`)
    if (m.neededLater.length) out.push(`Game ${m.neededLater.join(' and ')} needs it`)
    return out
  }
  return (
    <ol className="forecast moves" aria-label="Your best options">
      {moves.moves.map((m, i) => (
        <li key={m.champion}>
          <button type="button" className="forecast-row" onClick={() => onCommit(m.champion)} aria-label={`${m.kind === 'pick' ? 'Pick' : 'Ban'} ${m.champion}: ${why(m).join(', ')}`}>
            <span className="forecast-rank">{i + 1}</span>
            <Portrait champion={m.champion} size={40} decorative />
            <span className="forecast-main">
              <span className="forecast-name">{m.champion}</span>
              <span className="forecast-why">{why(m).join(' · ')}</span>
            </span>
            <span className="move-chance" title={m.kind === 'ban' ? `Chance ${them} picks it later in this game` : `Chance ${them} picks it before the series ends`}>
              <b>{percent(m.theirs)}</b> {m.kind === 'ban' ? 'they pick it' : 'they want it'}
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}
