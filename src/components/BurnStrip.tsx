import { depth, depthText, SELF_BURN, type BurnStep, type Order } from '../core/burn'
import { tier } from '../core/board'
import { mixOf } from '../core/builds'
import { ROLES } from '../core/pack'
import type { Plan } from '../core/plans'
import { percent, ROLE_LABEL } from '../core/scout'
import { Portrait } from './Portrait'

type Props = {
  other: string
  /** Games already played, with the plans the real draft executed. */
  played: { game: number; ran: string[]; won: boolean }[]
  steps: BurnStep[]
  plans: Plan[]
  order: Order
  onOrder: (game: number, plan: string | null) => void
  onClear: () => void
  onSuggest: () => void
  suggesting: boolean
  repeats: boolean
  onRepeats: (on: boolean) => void
  /** Share of simulated series that reach each later game. */
  reach?: Record<number, number>
  /** Whether the other team's likeliest picks (from the simulation) are counted as burned. */
  theirBurnsCounted: boolean
  onSelect: (game: number, plan: string) => void
}

const short = (plans: Plan[], id: string) => plans.find(p => p.id === id)?.short ?? id

/** Five bars that burn down: how many bans stand between a plan and its closing. */
function Bars({ n }: { n: number }) {
  return <span className="bars" aria-hidden>{[1, 2, 3, 4, 5].map(i => <i key={i} className={i <= Math.min(5, n) ? 'is-lit' : ''} />)}</span>
}

/**
 * The burn order: one plan per game. Each game reads the bans the other team needs once our own
 * earlier filed drafts (and their likeliest picks) are burned, the draft it would use, and what
 * that draft costs the later games.
 */
export function BurnStrip(props: Props) {
  const { steps, plans, order, other, played } = props
  return (
    <section className="burn" aria-labelledby="burn-title">
      <header className="burn-head">
        <div>
          <h2 id="burn-title">The burn order</h2>
          <p className="burn-lede">
            One plan per game, each counting your earlier drafts{props.theirBurnsCounted ? ` and ${other}'s likeliest picks` : ''} as burned. A team's own picks do {Math.round(SELF_BURN.share * 100)}% of the burning.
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
      <ol className="burn-games" style={{ gridTemplateColumns: [...played.map(() => 'minmax(0, 0.6fr)'), ...steps.map(() => 'minmax(0, 1fr)')].join(' ') }}>
        {played.map(p => (
          <li key={p.game} className="burn-game is-played">
            <p className="burn-g"><span>Game {p.game}</span><small>{p.won ? 'won' : 'lost'}</small></p>
            <p className="burn-ran">{p.ran.length ? <>Ran <b>{p.ran.map(id => short(plans, id)).join(', ')}</b></> : 'Ran none of these plans'}</p>
          </li>
        ))}
        {steps.map(step => {
          const cell = step.cell
          const d = depth(cell)
          const reach = props.reach?.[step.game]
          const mix = cell?.open ? mixOf(cell.best) : null
          return (
            <li key={step.game} className={`burn-game ${cell ? `t-${tier(cell)}` : 'is-empty'}`}>
              <label className="burn-g">
                <span>Game {step.game}</span>
                <select value={order[step.game] ?? ''} onChange={e => props.onOrder(step.game, e.target.value || null)} aria-label={`Plan for Game ${step.game}`}>
                  <option value="">No plan</option>
                  {plans.map(p => <option key={p.id} value={p.id}>{p.short}</option>)}
                </select>
              </label>
              {step.plan && cell ? (
                <>
                  <div className="burn-row">
                  <button type="button" className="burn-depth" onClick={() => props.onSelect(step.game, step.plan!.id)}
                    title={step.alone && depth(step.alone) > d ? `${depthText(depth(step.alone))} before planned and likely burns` : `${cell.drafts.toLocaleString('en-US')} drafts left`}
                    aria-label={`${step.plan.short}, Game ${step.game}: ${d === 0 ? 'closed' : `${depthText(d)} bans to close`}. Show the plan.`}>
                    <b>{d === 0 ? '×' : depthText(d)}</b>
                    <span>{d === 0 ? 'no proven draft left' : `ban${d === 1 ? '' : 's'} to close`}<Bars n={d} /></span>
                  </button>
                  {cell.open && (
                    <ul className="burn-draft" aria-label={`Game ${step.game} draft`}>
                      {ROLES.map(role => cell.best[role] && (
                        <li key={role}><Portrait champion={cell.best[role]!} size={30} label={`${cell.best[role]}, ${ROLE_LABEL[role]}`} /></li>
                      ))}
                    </ul>
                  )}
                  </div>
                  {mix && <p className={`burn-mix ${mix.oneSided ? 'is-onesided' : ''}`}>{mix.text}{mix.oneSided ? `: all ${mix.oneSided === 'ad' ? 'physical' : 'magic'} damage` : ''}</p>}
                  {step.costs.slice(0, 2).map(c => (
                    <p key={c.game} className="burn-cost">Takes {c.champions.length ? c.champions.join(', ') : 'champions'} from Game {c.game}: {short(plans, c.plan).toLowerCase()} {`${depthText(c.before)}\u00a0→\u00a0${depthText(c.after)}`}</p>
                  ))}
                  {step.keeps.slice(0, step.costs.length ? 1 : 2).map(k => (
                    <p key={k.champion} className="burn-keep">Keeps {k.champion} for Game {k.games.join(' and ')}</p>
                  ))}
                  {reach !== undefined && reach < 1 && <p className="burn-reach" title={`Share of 400 played-out finishes of the series that reach Game ${step.game}`}>The series reaches it {percent(reach)} of the time</p>}
                </>
              ) : <p className="burn-none">Choose a plan, or let Burn Order suggest one.</p>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
