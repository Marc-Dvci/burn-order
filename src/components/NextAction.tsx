import { useMemo, useState } from 'react'
import { explain } from '../core/explain'
import { forecast, type DecisionState } from '../core/forecast'
import type { Pack, Role } from '../core/pack'
import { percent, ROLE_LABEL } from '../core/scout'
import type { Unavailable } from '../core/series'
import { Portrait } from './Portrait'
import { searchChampions } from '../core/search'
import type { Moves } from '../core/moves'
import type { Plan } from '../core/plans'
import type { DryPlayer } from '../core/players'
import { Moves as MoveList } from './Moves'
import { allChampions } from '../core/library'

type Props = {
  pack: Pack
  state: DecisionState
  us: string
  gone: ReadonlyMap<string, Unavailable>
  real: string | null
  /** Our best actions at this slot; null on the other team's turn, undefined while the series is being simulated. */
  moves: Moves | null | undefined
  plans: Plan[]
  dry: DryPlayer | null
  onCommit: (champion: string) => void
}

const ROLE_FILTERS: (Role | 'all')[] = ['all', 'top', 'jungle', 'mid', 'bot', 'support']

/** The slot about to be played: the forecast with its reasons, and every legal champion to enter. */
export function NextAction({ pack, state, us, gone, real, moves, plans, dry, onCommit }: Props) {
  const [tab, setTab] = useState<'best' | 'expected'>('best')
  const [query, setQuery] = useState('')
  const [role, setRole] = useState<Role | 'all'>('all')
  const choices = useMemo(() => forecast(pack, state), [pack, state])
  const top = choices.slice(0, 6)
  const ours = state.team === us
  const team = pack.memory.teams[state.team]?.name ?? state.team
  const enemy = pack.memory.teams[state.enemy]?.name ?? state.enemy
  const verb = state.kind === 'pick' ? 'pick' : 'ban'
  const inRole = (c: string) => role === 'all' || (pack.priors[c]?.[role] ?? 0) >= 0.1
  const everyone = allChampions(pack)
  const found = useMemo(() => (query.trim() ? searchChampions(query, everyone, 200) : null), [query, everyone])
  const filtered = (found ?? everyone).filter(c => inRole(c) || (role !== 'all' && !pack.priors[c]))
  const legal = filtered.filter(c => !gone.has(c))
  const reason = (u: Unavailable) => u.reason === 'burned' ? `Played in Game ${u.game}` : u.reason === 'banned' ? 'Banned this game' : 'Picked this game'
  return (
    <section className="next" aria-labelledby="next-title">
      <header className="next-head">
        <p className="eyebrow">Slot {state.index + 1} of 20 · Game {state.number}</p>
        <h2 id="next-title"><span className={ours ? 'us' : 'them'}>{team}</span> to {verb}</h2>
        {!ours && <p className="next-sub">What Burn Order expects {team} to {verb}</p>}
        {ours && (
          <div className="roles next-tabs" role="group" aria-label="What to show">
            <button type="button" aria-pressed={tab === 'best'} className={tab === 'best' ? 'is-on' : ''} onClick={() => setTab('best')}>Your best {verb}s</button>
            <button type="button" aria-pressed={tab === 'expected'} className={tab === 'expected' ? 'is-on' : ''} onClick={() => setTab('expected')}>What {enemy} expects</button>
          </div>
        )}
        {ours && tab === 'best' && moves?.plan && (
          <p className="next-sub">{moves.kind === 'ban' ? <>For what it takes from {enemy}, less what it costs your <b>{moves.plan.short.toLowerCase()}</b> plan</>
            : moves.filed ? <>For the <b>{moves.plan.short.toLowerCase()}</b> plan you filed</> : <>For <b>{moves.plan.short.toLowerCase()}</b>, the deepest plan still open</>}</p>
        )}
        {ours && tab === 'expected' && <p className="next-sub">The forecast of your next {verb}, from your own drafts</p>}
      </header>
      {ours && tab === 'best' && (moves ? <MoveList moves={moves} plans={plans} them={enemy} dry={dry} onCommit={onCommit} /> : <p className="empty">Simulating the rest of the series…</p>)}
      {(!ours || tab === 'expected') && (
      <ol className="forecast" aria-label="Forecast">
        {top.map((choice, i) => (
          <li key={choice.champion}>
            <button type="button" className="forecast-row" onClick={() => onCommit(choice.champion)}
              aria-label={`${verb === 'pick' ? 'Pick' : 'Ban'} ${choice.champion}, ${percent(choice.p)} forecast`}>
              <span className="forecast-rank">{i + 1}</span>
              <Portrait champion={choice.champion} size={40} decorative />
              <span className="forecast-main">
                <span className="forecast-name">{choice.champion}</span>
                <span className="forecast-why">{explain(pack, state, choice, choices).join(' · ')}</span>
              </span>
              <span className="forecast-bar" aria-hidden><span style={{ width: `${Math.min(100, choice.p * 250)}%` }} /></span>
              <span className="forecast-p">{percent(choice.p)}</span>
            </button>
          </li>
        ))}
      </ol>
      )}
      <div className="picker">
        <div className="picker-controls">
          <label className="search">
            <span className="sr-only">Find a champion</span>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={`Find any legal ${verb}: name or short name (tf, j4)`} aria-keyshortcuts="/"
              aria-describedby="picker-hint" 
              onKeyDown={e => { if (e.key === 'Enter' && legal[0]) { onCommit(legal[0]); setQuery('') } }} />
          </label>
          <div className="roles" role="group" aria-label="Filter by role">
            {ROLE_FILTERS.map(r => (
              <button key={r} type="button" className={role === r ? 'is-on' : ''} aria-pressed={role === r} onClick={() => setRole(r)}>
                {r === 'all' ? 'All' : ROLE_LABEL[r]}
              </button>
            ))}
          </div>
          {real && (
            <button type="button" className="real" onClick={() => onCommit(real)}>
              Play the real {verb}
            </button>
          )}
        </div>
        <p id="picker-hint" className="picker-hint">{query.trim() ? (legal[0] ? <>Enter {verb}s <b>{legal[0]}</b></> : 'No legal champion matches') : 'Press / to search; Enter commits the first match'}</p>
        <ul className="picker-grid" aria-label="Champions">
          {filtered.map(c => {
            const u = gone.get(c)
            return (
              <li key={c}>
                <button type="button" disabled={!!u} onClick={() => onCommit(c)} title={u ? `${c}: ${reason(u)}` : c}
                  aria-label={u ? `${c}, ${reason(u)}` : `${verb === 'pick' ? 'Pick' : 'Ban'} ${c}`}>
                  <Portrait champion={c} size={44} state={u ? (u.reason === 'burned' ? 'burned' : 'banned') : null}
                    tag={u?.reason === 'burned' ? `G${u.game}` : undefined} decorative />
                  <span>{c}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
