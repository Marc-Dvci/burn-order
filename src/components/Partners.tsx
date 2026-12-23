import { useState } from 'react'
import { PAIRS, type PairId, type Partners } from '../core/partners'
import { solve, type Field, type Five } from '../core/lineup'
import { Dialog } from './Dialog'
import { Portrait } from './Portrait'

export function Faces({ names, size = 28 }: { names: string[]; size?: number }) {
  return <span className="partner-faces">{names.map(c => <Portrait key={c} champion={c} size={size} decorative />)}</span>
}

export function PartnersPanel({ field, data, choose, close, initial }: {
  field: Field; data: Partners | null; choose: (fixed: Five) => void; close: () => void; initial: { lane: PairId; filter: string }
}) {
  const [id, setId] = useState<PairId>(initial.lane)
  const [filter, setFilter] = useState(initial.filter)
  const [a, b] = PAIRS[id]
  const [all, setAll] = useState(false)
  const switchLane = (lane: PairId) => { setId(lane); setFilter(''); setAll(false) }
  const matches = (x: string, y: string) => filter.toLowerCase().split(/[ +,]+/).every(t => (x + ' ' + y).toLowerCase().includes(t))
  const rows = field.pairs[id].filter(p => matches(p.a, p.b) && p.games >= 10)
  const examples = data && id === 'bottom' ? [['Yunara', 'Lulu'], ['Kalista', 'Renata Glasc']] : []
  const extra = examples.filter(([x, y]) => matches(x, y) && !rows.some(p => p.a === x && p.b === y))
  return <Dialog open title="Who plays together?" onClose={close} lede={data
    ? data.total.toLocaleString() + ' pro team drafts in the year before ' + data.day + '. Role-specific frequency across patches. Lift compares the pairing with independent picks and shrinks small samples toward 1×.'
    : 'Pair history unavailable. Your team pools and draft rules still apply.'}>
    <div className="wish-list">
      <button aria-pressed={id === 'bottom'} onClick={() => switchLane('bottom')}>Bot + support</button>
      <button aria-pressed={id === 'river'} onClick={() => switchLane('river')}>Mid + jungle</button>
    </div>
    <div className="check-copy">
      <input className="duo-filter" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter partners" placeholder="Find a champion or partner" />
      {filter && <button className="ghost" onClick={() => setFilter('')}>Clear</button>}
    </div>
    <p className="subtle">Pin a pair to plan around it. Locks, bans and player limits still apply.</p>
    {extra.map(([x, y]) => {
      const pair = data?.pair(id, x, y)
      const blocked = [[a, x], [b, y]].filter(([r, c]) => !field.lists[r as typeof a].some(o => o.c === c)).map(t => t[1])
      return <div key={x} className="pair-row"><Faces names={[x, y]} /><span>{x} + {y}<small>{pair?.games ?? 0} together · {blocked.length ? blocked.join(' + ') + ' unavailable' : 'Small sample'}</small></span></div>
    })}
    {rows.slice(0, all ? undefined : 12).map(p => {
      const fixed = { [a]: p.a, [b]: p.b }
      const result = solve(field, [], fixed)
      return <div className="pair-row" key={p.a + p.b}>
        <Faces names={[p.a, p.b]} size={33} />
        <span><b>{p.a} + {p.b}</b><small>{p.games} together · {Math.round(100 * p.games / p.left)}% of {p.left} {p.a} games · {p.lift.toFixed(2)}×</small></span>
        {result.count ? <button className="ghost" onClick={() => choose(fixed)}>Pin pair</button> : <small>Plan conflict</small>}
      </div>
    })}
    {!rows.length && <p className="subtle">No eligible pairs with ten shared games.</p>}
    {rows.length > 12 && <button className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all ' + rows.length}</button>}
    <p className="subtle">A repeated pairing can break a tie. These counts do not measure its effect on winning.</p>
  </Dialog>
}
