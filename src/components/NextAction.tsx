import { memo, useEffect, useMemo, useRef, useState } from 'react'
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
  strategy: string
  manual: boolean
  /** Our best actions at this slot; null on the other team's turn, undefined while the series is being simulated. */
  moves: Moves | null | undefined
  plans: Plan[]
  dry: DryPlayer | null
  onCommit: (champion: string) => void
}

const ROLE_FILTERS: (Role | 'all')[] = ['all', 'top', 'jungle', 'mid', 'bot', 'support']

/** The slot about to be played: the forecast with its reasons, and every legal champion to enter. */
export function NextAction({ pack, state, us, gone, real, moves, plans, dry, onCommit, manual, strategy }: Props) {
  const [tab, setTab] = useState<'best' | 'expected'>('best')
  const choices = useMemo(() => forecast(pack, state), [pack, state])
  const top = choices.slice(0, 6)
  const ours = state.team === us
  const team = pack.memory.teams[state.team]?.name ?? state.team
  const enemy = pack.memory.teams[state.enemy]?.name ?? state.enemy
  const verb = state.kind === 'pick' ? 'pick' : 'ban'
  return (
    <section className="next" aria-labelledby="next-title">
      <header className="next-head">
        <p className="eyebrow">Slot {state.index + 1} of 20 · Game {state.number}</p>
        <h2 id="next-title"><span className={ours ? 'us' : 'them'}>{team}</span> to {verb}</h2>
        {!ours && <p className="next-sub">What Burn Order expects {team} to {verb}</p>}
        {ours && (
          <div className="roles next-tabs" role="group" aria-label="What to show">
            <button type="button" aria-pressed={tab === 'best'} className={tab === 'best' ? 'is-on' : ''} onClick={() => setTab('best')}>{verb === 'pick' ? 'Our projected picks' : 'Series bans'}</button>
            <button type="button" aria-pressed={tab === 'expected'} className={tab === 'expected' ? 'is-on' : ''} onClick={() => setTab('expected')}>What {enemy} expects</button>
          </div>
        )}
        {ours && tab === 'best' && moves && moves.moves.length > 0 && (
          <p className="next-sub"><b>{strategy}</b> · {moves.kind === 'ban' ? 'Bans that preserve your five, ranked by series impact.' :
            'Select a champion to record one pick. Percentages estimate opponent demand across the series.'}</p>
        )}
        {ours && tab === 'expected' && <p className="next-sub">The forecast of your next {verb}, from your own drafts</p>}
      </header>
      {ours && tab === 'best' && (moves ? moves.moves.length ? <MoveList moves={moves} plans={plans} them={enemy} dry={dry} onCommit={onCommit} />
        : <p className="empty">No {verb} here keeps your plan open. Review the plan above or record the actual {verb} below.</p> : <p className="empty">Playing out the rest of the series…</p>)}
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
      {!manual && <ChampionPicker {...{ pack, gone, real, verb, onCommit }} />}
    </section>
  )
}

type PickerProps = Pick<Props, 'pack' | 'gone' | 'real' | 'onCommit'> & { verb: 'pick' | 'ban' }

// Keep the champion grid independent of plan and forecast renders.
export const ChampionPicker = memo(function ChampionPicker({ pack, gone, real, verb, onCommit }: PickerProps) {
  const [query, setQuery] = useState('')
  const [role, setRole] = useState<Role | 'all'>('all')
  const [index, setIndex] = useState(0)
  const grid = useRef<HTMLUListElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const inRole = (c: string) => role === 'all' || (pack.priors[c]?.[role] ?? 0) >= 0.1
  const everyone = allChampions(pack)
  const found = useMemo(() => (query.trim() ? searchChampions(query, everyone, 200) : null), [query, everyone])
  const filtered = (found ?? everyone).filter(c => inRole(c) || (role !== 'all' && !pack.priors[c]))
  const legal = filtered.filter(c => !gone.has(c))
  const reason = (u: Unavailable) => u.reason === 'burned' ? `Played in Game ${u.game}` : u.reason === 'banned' ? 'Banned this game' : 'Picked this game'
  const choice = query.trim() ? filtered[index] : undefined
  const blocked = choice && gone.get(choice)
  const clear = () => { setQuery(''); setIndex(0) }
  const record = (c: string) => { clear(); onCommit(c) }
  useEffect(() => {
    const list = grid.current
    if (!list) return
    if (!index) { list.scrollTop = 0; return }
    const selected = list.children[index] as HTMLElement | undefined
    if (selected) list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2
  }, [query, role, index])
  return (
    <div className="picker">
      <div className="picker-controls">
        <label className="search">
          <span className="sr-only">Find a champion</span>
          <input ref={search} data-initial-focus value={query} autoComplete="off" spellCheck={false} enterKeyHint="go"
            onChange={e => { setQuery(e.target.value); setIndex(0) }} placeholder="Champion or alias, e.g. J4"
            aria-keyshortcuts="/" aria-describedby="picker-hint"
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                // Closing the modal returns focus to Manual entry before the
                // browser dispatches Enter's default click on that button.
                e.preventDefault()
                if (!e.repeat && choice && !blocked) record(choice)
              }
              if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && query.trim() && filtered.length) {
                e.preventDefault()
                setIndex(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length)
              }
            }} />
        </label>
        <div className="roles" role="group" aria-label="Filter by role">
          {ROLE_FILTERS.map(r => <button key={r} type="button" className={role === r ? 'is-on' : ''} aria-pressed={role === r}
            onClick={() => { setRole(r); setIndex(0); search.current?.focus({ preventScroll: true }) }}>
            {r === 'all' ? 'All' : ROLE_LABEL[r]}
          </button>)}
        </div>
        {real && <button type="button" className="real" onClick={() => record(real)}>Play the real {verb}</button>}
      </div>
      <p id="picker-hint" className="picker-hint" role="status">{blocked ? <><b>{choice}</b> · {reason(blocked)}</> : choice
        ? <>Enter to {verb} <b>{choice}</b> · ↑ ↓ to navigate</> : query.trim() ? 'No matching champion' : legal.length + ' available · Select a champion to ' + verb}</p>
      <ul className="picker-grid" aria-label="Champions" ref={grid}>
        {filtered.map(c => {
          const u = gone.get(c)
          return <li key={c}>
            <button type="button" className={c === choice ? 'picker-selected' : undefined} disabled={!!u}
              onClick={() => record(c)} title={u ? c + ' · ' + reason(u) : c}
              aria-label={u ? c + ', ' + reason(u) : (verb === 'pick' ? 'Pick ' : 'Ban ') + c}>
              <Portrait champion={c} size={44} state={u ? (u.reason === 'burned' ? 'burned' : 'banned') : null}
                tag={u?.reason === 'burned' ? 'G' + u.game : undefined} decorative />
              <span>{c}</span>
            </button>
          </li>
        })}
      </ul>
    </div>
  )
})
