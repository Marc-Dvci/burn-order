import { useMemo } from 'react'
import { ourBansLeft, ourNext } from '../core/advice'
import { cellFor, habitShare, inputsFor, tier, type Cell } from '../core/board'
import type { Constraint } from '../core/constraints'
import type { Pack } from '../core/pack'
import type { Plan } from '../core/plans'
import type { Order } from '../core/burn'
import { otherTeam, type SeriesState } from '../core/series'
import { Portrait } from './Portrait'

type Props = { pack: Pack; series: SeriesState; us: string; constraints: Constraint[]; order: Order; plans: Plan[]; onPlans: () => void }

const bansText = (c: Cell) => (!c.open ? 'closed' : c.bans === null ? '5+ bans to close' : `${c.bans} ban${c.bans === 1 ? '' : 's'} to close`)

/** The filed plan and the opponent's likeliest plan, live at the current slot of the draft. */
export function PlanLive({ pack, series, us, constraints, order: filed, plans: PLANS, onPlans }: Props) {
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const index = series.games.length - 1
  const game = index + 1
  const ours = useMemo(() => {
    const inputs = inputsFor(pack, series, us, index, constraints)
    return { inputs, cells: PLANS.map(p => cellFor(p, game, inputs)) }
  }, [pack, series, us, index, game, constraints, PLANS])
  const theirs = useMemo(() => {
    const inputs = inputsFor(pack, series, them, index)
    return PLANS.map(p => cellFor(p, game, inputs))
  }, [pack, series, them, index, game, PLANS])
  if (!pack.plans || series.games[index].winner) return null
  const filedIndex = PLANS.findIndex(p => p.id === filed[game])
  const depth = (c: Cell) => (!c.open ? -1 : c.bans ?? 6)
  const fallback = ours.cells.map((c, i) => ({ c, i })).filter(x => x.i !== filedIndex && x.c.open).sort((a, b) => depth(b.c) - depth(a.c))[0]
  const mine = filedIndex >= 0 ? { plan: PLANS[filedIndex], cell: ours.cells[filedIndex] } : null
  const share = habitShare(pack, them, game)
  const likely = theirs.map((c, i) => ({ c, plan: PLANS[i], w: share[PLANS[i].id] ?? 0 })).filter(x => x.c.open).sort((a, b) => b.w - a.w)[0]
  const picking = ourNext(series, us) === 'pick'
  const theirBans = ourBansLeft(series, them).length
  const safe = !!mine && mine.cell.open && depth(mine.cell) > theirBans
  const keep = mine && mine.cell.open && mine.cell.bans !== null && mine.cell.bans <= 2 && picking
    ? mine.cell.closing.filter(c => Object.values(ours.inputs.candidates).some(list => list?.includes(c)))[0]
    : undefined
  return (
    <section className="plan-live" aria-labelledby="plan-live-title">
      <p className="eyebrow" id="plan-live-title">Series templates · before check-ins</p>
      <div className="plan-live-row">
        <span className="us">{name(us)}</span>
        {mine ? (
          <p><b>{mine.plan.short}</b> <span className={`plan-chip t-${tier(mine.cell)}`}>{bansText(mine.cell)}</span></p>
        ) : <p className="muted">No plan filed for Game {game}. <button type="button" className="link inline" onClick={onPlans}>File one</button></p>}
        {safe && <p className="plan-keep is-safe">{name(them)} has {theirBans === 0 ? 'no ban' : `${theirBans} ban${theirBans === 1 ? '' : 's'}`} left: bans alone cannot close it.</p>}
        {!safe && mine?.cell.open && mine.cell.bans !== null && (
          <span className="closing">{mine.cell.closing.map(c => <span key={c} className="named"><Portrait champion={c} size={28} state="banned" decorative /><small>{c}</small></span>)}</span>
        )}
        {keep && <p className="plan-keep"><b>{keep}</b> is part of the ban set that closes this template.</p>}
        {mine && !mine.cell.open && fallback && <p className="plan-keep">Another open template is <b>{PLANS[fallback.i].short}</b> ({bansText(fallback.c)}).</p>}
      </div>
      {likely && (
        <div className="plan-live-row">
          <span className="them">{name(them)}</span>
          <p>Likeliest: <b>{likely.plan.short}</b> <span className={`plan-chip t-${tier(likely.c)}`}>{bansText(likely.c)}</span></p>
          {likely.c.bans !== null && <span className="closing">{likely.c.closing.map(c => <span key={c} className="named"><Portrait champion={c} size={28} state="banned" decorative /><small>{c}</small></span>)}</span>}
        </div>
      )}
      <button type="button" className="link" onClick={onPlans}>Open the plan board</button>
    </section>
  )
}
