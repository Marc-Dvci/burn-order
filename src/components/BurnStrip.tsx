import { depth, depthText, SELF_BURN, type BurnStep, type Order } from '../core/burn'
import { tier } from '../core/board'
import { ROLES } from '../core/pack'
import type { Plan } from '../core/plans'
import { ROLE_LABEL } from '../core/scout'
import { Portrait } from './Portrait'

type Props = {
  team: string
  other: string
  bestOf: number
  /** Games already played, with the plans the real draft executed. */
  played: { game: number; ran: string[] }[]
  steps: BurnStep[]
  plans: Plan[]
  order: Order
  onOrder: (game: number, plan: string | null) => void
  onClear: () => void
  onSuggest: () => void
  suggesting: boolean
  repeats: boolean
  onRepeats: (on: boolean) => void
  /** Share of simulated series in which each plan still needs 3+ bans when each later game starts. */
  projected?: Record<number, Record<string, number>>
  /** Whether the other team's likeliest picks (from the simulation) are counted as burned. */
  theirBurnsCounted: boolean
  onSelect: (game: number, plan: string) => void
}

const short = (plans: Plan[], id: string) => plans.find(p => p.id === id)?.short ?? id

/**
 * The burn order: one plan per game. Each game reads the bans the other team needs once our own
 * earlier filed drafts (and their likeliest picks) are burned, the draft it would use, and what
 * that draft costs the later games.
 */
export function BurnStrip(props: Props) {
  const { steps, plans, order, other, played } = props
  const filed = steps.filter(s => s.plan && s.cell)
  const weakest = filed.length ? filed.reduce((a, b) => (depth(b.cell) < depth(a.cell) || (depth(b.cell) === depth(a.cell) && (b.cell?.drafts ?? 0) < (a.cell?.drafts ?? 0)) ? b : a)) : null
  return (
    <section className="burn" aria-labelledby="burn-title">
      <header className="burn-head">
        <div>
          <p className="eyebrow">Burn order · <span className="us">{props.team}</span></p>
          <h2 id="burn-title">Which plan to spend in which game</h2>
          <p className="burn-lede">
            Your own picks burn too: across {SELF_BURN.series} GRID series, a team's own earlier picks took {Math.round(SELF_BURN.share * 100)}% of what its plans lost. Each game here counts the champions your earlier filed drafts use
            {props.theirBurnsCounted ? ` and ${other}'s likeliest picks from the simulated series` : ''}; each draft keeps away from champions a later plan needs.
          </p>
        </div>
        <div className="burn-tools">
          <label className="switch"><input type="checkbox" checked={props.repeats} onChange={e => props.onRepeats(e.target.checked)} /> Allow a plan twice</label>
          <button type="button" className="ghost" onClick={props.onClear} disabled={!Object.keys(order).length}>Clear</button>
          <button type="button" className="primary" onClick={props.onSuggest} disabled={props.suggesting || !steps.length} aria-busy={props.suggesting}>
            {props.suggesting ? 'Searching orders…' : 'Suggest an order'}
          </button>
        </div>
      </header>
      {weakest && (
        <p className="burn-summary">
          {depth(weakest.cell) === 6
            ? <>Every filed game needs <b>more than five bans</b> from {other} to close; the thinnest keeps <b>{weakest.cell!.drafts.toLocaleString('en-US')} drafts</b> (Game {weakest.game}, {weakest.plan!.short.toLowerCase()}).</>
            : <>Weakest game: <b>Game {weakest.game}, {weakest.plan!.short.toLowerCase()}</b>, {depth(weakest.cell) === 0 ? 'no draft left' : `${depthText(depth(weakest.cell))} ban${depth(weakest.cell) === 1 ? '' : 's'} for ${other} to close`}.</>}
          {filed.length < steps.length && ` ${steps.length - filed.length} game${steps.length - filed.length === 1 ? '' : 's'} without a plan.`}
        </p>
      )}
      <ol className="burn-games" style={{ gridTemplateColumns: `repeat(${props.bestOf}, minmax(0, 1fr))` }}>
        {played.map(p => (
          <li key={p.game} className="burn-game is-played">
            <p className="burn-g">Game {p.game} <small>played</small></p>
            <p className="burn-ran">{p.ran.length ? <>Ran <b>{p.ran.map(id => short(plans, id)).join(', ')}</b></> : 'Ran none of the plans'}</p>
          </li>
        ))}
        {steps.map(step => {
          const cell = step.cell
          const d = depth(cell)
          const proj = props.projected?.[step.game]?.[step.plan?.id ?? '']
          return (
            <li key={step.game} className={`burn-game ${cell ? `t-${tier(cell)}` : 'is-empty'}`}>
              <label className="burn-g">Game {step.game}
                <select value={order[step.game] ?? ''} onChange={e => props.onOrder(step.game, e.target.value || null)} aria-label={`Plan for Game ${step.game}`}>
                  <option value="">No plan</option>
                  {plans.map(p => <option key={p.id} value={p.id}>{p.short}</option>)}
                </select>
              </label>
              {step.plan && cell ? (
                <>
                  <button type="button" className="burn-depth" onClick={() => props.onSelect(step.game, step.plan!.id)}
                    aria-label={`${step.plan.short}, Game ${step.game}: ${d === 0 ? 'closed' : `${depthText(d)} bans to close`}. Show the plan.`}>
                    <b>{d === 0 ? '×' : depthText(d)}</b>
                    <span>{d === 0 ? 'no draft left' : `ban${d === 1 ? '' : 's'} to close`}</span>
                  </button>
                  {cell.open && <p className="burn-note">{cell.drafts.toLocaleString('en-US')} draft{cell.drafts === 1 ? '' : 's'} left{step.alone && step.alone.drafts > cell.drafts ? ` of ${step.alone.drafts.toLocaleString('en-US')}` : ''}</p>}
                  {step.alone && depth(step.alone) > d && <p className="burn-note">{depthText(depth(step.alone))} bans before planned and likely burns</p>}
                  {cell.open && (
                    <ul className="burn-draft" aria-label={`Game ${step.game} draft`}>
                      {ROLES.map(role => cell.best[role] && (
                        <li key={role}><Portrait champion={cell.best[role]!} size={30} label={`${cell.best[role]}, ${ROLE_LABEL[role]}`} /></li>
                      ))}
                    </ul>
                  )}
                  {step.costs.map(c => (
                    <p key={c.game} className="burn-cost">Takes {c.champions.length ? c.champions.join(', ') : 'champions'} from Game {c.game}: {short(plans, c.plan).toLowerCase()} {depthText(c.before)} → {depthText(c.after)}</p>
                  ))}
                  {step.keeps.slice(0, 2).map(k => (
                    <p key={k.champion} className="burn-keep">Keeps {k.champion} for Game {k.games.join(', ')}</p>
                  ))}
                  {proj !== undefined && <p className="burn-proj" title="Share of 400 simulated finishes of the series in which the plan still needs 3 or more bans when this game starts">{Math.round(proj * 100)}% still 3+ bans when it starts</p>}
                </>
              ) : <p className="burn-none">Choose a plan, or let Burn Order suggest one.</p>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
