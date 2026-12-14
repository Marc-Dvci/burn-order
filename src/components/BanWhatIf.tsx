import { useMemo, useState } from 'react'
import { allChampions } from '../core/library'
import { banEffects } from '../core/openers'
import type { BanAnswer } from '../core/outlook'
import type { Pack } from '../core/pack'
import type { Plan } from '../core/plans'
import type { DryPlayer } from '../core/players'
import { percent } from '../core/scout'
import { searchChampions } from '../core/search'
import { unavailable, type SeriesState } from '../core/series'
import { Portrait } from './Portrait'

type Props = {
  pack: Pack
  series: SeriesState
  them: string
  name: string
  plans: Plan[]
  /** Bans we still have in this game. */
  left: number
  /** The set that hurts most and the ten that hurt most alone, once worked out. */
  answer: BanAnswer | null
  dry: DryPlayer | null
  chosen: string[]
  onChosen: (champions: string[]) => void
}

const text = (d: number) => (d <= 0 ? 'closed' : d >= 6 ? '5+' : String(d))

/** Try any bans and read what is left of each plan of theirs. */
export function BanWhatIf({ pack, series, them, name, plans, left, answer, dry, chosen, onChosen }: Props) {
  const [query, setQuery] = useState('')
  const gone = useMemo(() => unavailable(series), [series])
  const found = useMemo(() => (query.trim() ? searchChampions(query, allChampions(pack).filter(c => !gone.has(c)), 5) : []), [query, pack, gone])
  const result = useMemo(() => banEffects(pack, series, them, chosen, plans), [pack, series, them, chosen, plans])
  const full = chosen.length >= left
  const toggle = (c: string) => { onChosen(chosen.includes(c) ? chosen.filter(x => x !== c) : full ? chosen : [...chosen, c]); setQuery('') }
  const options = [...new Set([...chosen, ...(dry?.champions.map(c => c.champion) ?? []), ...(answer?.ranked ?? [])])].slice(0, 12)
  const rows = result.effects.filter(e => e.before > 0).sort((a, b) => (b.before - b.after) - (a.before - a.after) || b.weight - a.weight)
  const known = result.effects.some(e => e.weight > 0)
  const own = !!pack.plans?.habits[them]
  const best = answer?.best.slice(0, left) ?? []
  const isBest = best.length > 0 && best.length === chosen.length && best.every(c => chosen.includes(c))
  return (
    <section className="whatif" aria-labelledby="whatif-title">
      <header className="whatif-head">
        <div>
          <h2 id="whatif-title">What if we ban…</h2>
          <p className="muted small">Game {series.games.length} · {left} ban{left === 1 ? '' : 's'} left · your own order above counts these bans too</p>
        </div>
        {best.length > 0 && !isBest && <button type="button" className="ghost" onClick={() => onChosen(best)}>Back to the best {best.length === 1 ? 'one' : best.length}</button>}
      </header>
      <div className="whatif-pick" role="group" aria-label="Champions to ban">
        {options.map(c => (
          <button key={c} type="button" className={`ban-chip ${chosen.includes(c) ? 'is-on' : ''}`} aria-pressed={chosen.includes(c)} disabled={full && !chosen.includes(c)} onClick={() => toggle(c)}>
            <Portrait champion={c} size={44} state={chosen.includes(c) ? 'banned' : null} decorative /><span>{c}</span>
          </button>
        ))}
        <span className="whatif-search">
          <label><span className="sr-only">Another champion to ban</span>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Another champion" disabled={full}
              onKeyDown={e => { if (e.key === 'Enter' && found[0]) toggle(found[0]) }} /></label>
          {found.length > 0 && <span className="whatif-found">{found.map(c => <button key={c} type="button" onClick={() => toggle(c)}><Portrait champion={c} size={22} decorative /> {c}</button>)}</span>}
        </span>
      </div>
      <table className="whatif-table">
        <thead><tr><th scope="col">Their plan</th>{known && <th scope="col">{own ? 'They run it' : 'The league runs it'}</th>}<th scope="col">Bans to close it</th><th scope="col">Its proven drafts</th></tr></thead>
        <tbody>
          {rows.map(e => (
            <tr key={e.plan} className={e.after < e.before ? 'is-hit' : ''}>
              <th scope="row">{plans.find(p => p.id === e.plan)?.short ?? e.plan}</th>
              {known && <td>{percent(e.weight)}</td>}
              <td><span className={e.after < e.before ? 'was' : ''}>{text(e.before)}</span>{e.after < e.before && <> → <b className={e.after === 0 ? 'is-closed' : ''}>{text(e.after)}</b></>}</td>
              <td>{e.drafts >= 1 ? 'none proven left' : e.drafts > 0.0005 ? `−${percent(e.drafts)}` : 'unchanged'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
