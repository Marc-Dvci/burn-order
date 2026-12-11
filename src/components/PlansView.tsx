import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ourBansLeft } from '../core/advice'
import { bansAgainst, boardFor, habitShare, inputsFor, story, tier, type Cell } from '../core/board'
import type { BurnStep, Order } from '../core/burn'
import { parse } from '../core/constraints'
import { ROLES, type Pack } from '../core/pack'
import { carriers, EVIDENCE, TRAIT_SOURCE, type Plan } from '../core/plans'
import { allChampions } from '../core/library'
import { ROLE_LABEL } from '../core/scout'
import { current, otherTeam, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { BurnStrip } from './BurnStrip'
import { Portrait } from './Portrait'

type Burn = {
  steps: BurnStep[]
  played: { game: number; ran: string[] }[]
  suggesting: boolean
  onSuggest: () => void
  onClear: () => void
  repeats: boolean
  onRepeats: (on: boolean) => void
  theirBurnsCounted: boolean
}

type Props = {
  pack: Pack
  series: SeriesState
  us: string
  outlook: Outlook | null
  plans: Plan[]
  constraints: string
  onConstraints: (text: string) => void
  notes: string
  onNotes: (text: string) => void
  order: Order
  onOrder: (game: number, plan: string | null) => void
  burn: Burn
  onEditPools: (team: string) => void
  onEditPlans: () => void
}

type Selection = { side: 'us' | 'them'; plan: number; game: number }

const EVIDENCE_SHORT = { pro: 'checked on pro games', soloq: 'solo queue', tag: 'champion class' } as const
const pct = (x: number) => `${Math.round(x * 100)}%`

function cellText(cell: Cell) {
  if (!cell.open) return '×'
  return cell.bans === null ? '5+' : String(cell.bans)
}

function cellLabel(plan: Plan, cell: Cell, other: string, chance?: number) {
  const state = !cell.open ? 'closed' : cell.bans === null ? `${other} would need more than five bans to close it` : `${other} closes it with ${cell.bans} ban${cell.bans === 1 ? '' : 's'}`
  return `${plan.short}, Game ${cell.game}: ${state}${chance === undefined ? '' : `; ${pct(chance)} chance it still needs 3+ bans then`}${cell.ran ? '; ran it' : ''}`
}

/** The thinnest open plan of a board at a game, to select first. */
function thinnest(rows: Cell[][], game: number) {
  let best = 0
  let score = Infinity
  rows.forEach((row, i) => {
    const c = row[game - 1]
    const s = !c?.open ? 99 : c.bans ?? 6
    if (s < score) { score = s; best = i }
  })
  return best
}

export function PlansView({ pack, series, us, outlook, plans, constraints, onConstraints, notes, onNotes, order, onOrder, burn, onEditPools, onEditPlans }: Props) {
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const now = series.games.length
  const game = current(series)
  const parsed = useMemo(() => parse(constraints, Object.fromEntries(ROLES.map(r => [r, pack.plans?.pools[us]?.[r]?.name ?? ''])), allChampions(pack)), [constraints, pack, us])
  const ours = useMemo(() => boardFor(pack, series, us, parsed.constraints, plans), [pack, series, us, parsed, plans])
  const theirs = useMemo(() => boardFor(pack, series, them, [], plans), [pack, series, them, plans])
  const [selection, setSelection] = useState<Selection>(() => ({ side: 'them', plan: thinnest(theirs, now), game: now }))
  const bansLeft = game.winner ? 5 : ourBansLeft(series, us).length
  const banSets = useMemo(() => bansAgainst(pack, series, them, bansLeft, plans), [pack, series, them, bansLeft, plans])
  const detail = useRef<HTMLElement>(null)
  useEffect(() => {
    // a plan removed from the library leaves the selection pointing past the end
    if (selection.plan >= plans.length) setSelection(s => ({ ...s, plan: 0 }))
  }, [plans.length, selection.plan])
  if (!pack.plans || !plans.length) {
    return <div className="plans"><p className="empty">No plans to show. <button type="button" className="link" onClick={onEditPlans}>Open the plan library</button></p></div>
  }

  const sel = { ...selection, plan: Math.min(selection.plan, plans.length - 1), game: Math.min(selection.game, series.bestOf) }
  const selTeam = sel.side === 'us' ? us : them
  const selRows = sel.side === 'us' ? ours : theirs
  const selPlan = plans[sel.plan]
  const selCell = selRows[sel.plan][sel.game - 1]
  const selInputs = inputsFor(pack, series, selTeam, sel.game - 1, sel.side === 'us' ? parsed.constraints : [])
  const other = name(sel.side === 'us' ? them : us)
  const phase = now >= 3 ? 'Games 3 to 5' : 'Games 1 and 2'
  const theirShare = habitShare(pack, them, now)
  const league = pack.plans.habits.league
  const theirHabits = pack.plans.habits[them]
  const short = (id: string) => plans.find(p => p.id === id)?.short ?? id

  const move = (e: KeyboardEvent<HTMLTableElement>, side: 'us' | 'them') => {
    const keys: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (e.key === 'f' || e.key === 'F') {
      if (sel.side === 'us' && sel.game >= now && !game.winner) onOrder(sel.game, order[sel.game] === selPlan.id ? null : selPlan.id)
      return
    }
    const d = keys[e.key]
    if (!d) return
    e.preventDefault()
    const plan = Math.max(0, Math.min(plans.length - 1, sel.plan + d[0]))
    const g = Math.max(1, Math.min(series.bestOf, sel.game + d[1]))
    const table = e.currentTarget
    setSelection({ side, plan, game: g })
    window.requestAnimationFrame(() => (table.querySelector(`[data-cell="${plan}-${g}"]`) as HTMLElement | null)?.focus())
  }

  const board = (side: 'us' | 'them', rows: Cell[][]) => {
    const team = side === 'us' ? us : them
    const otherName = name(side === 'us' ? them : us)
    return (
      <div className="plan-side">
        <table className={`plan-board is-${side}`} onKeyDown={e => move(e, side)}>
          <caption>
            <span className="cap-row"><span className={side}>{name(team)}</span>
              <button type="button" className="link small" onClick={() => onEditPools(team)}>Edit pools</button></span>
            <small>{side === 'us' ? 'your plans' : 'their plans'} · bans {otherName} needs to close each</small>
          </caption>
          <thead>
            <tr>
              <th scope="col">Plan</th>
              {Array.from({ length: series.bestOf }, (_, i) => (
                <th key={i} scope="col" className={i + 1 === now ? 'is-now' : i + 1 < now ? 'is-past' : 'is-later'}>
                  G{i + 1}{side === 'us' && order[i + 1] ? <small className="filed-mark">{short(order[i + 1])}</small> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, p) => (
              <tr key={plans[p].id}>
                <th scope="row">{plans[p].short}</th>
                {row.map(cell => {
                  const selected = sel.side === side && sel.plan === p && sel.game === cell.game
                  const isFiled = side === 'us' && order[cell.game] === plans[p].id
                  const deep = cell.game > now ? outlook?.plansDeep?.[team]?.[cell.game] : undefined
                  return (
                    <td key={cell.game} className={`${cell.game === now ? 'is-now' : cell.game < now ? 'is-past' : 'is-later'}`}>
                      <button type="button" className={`plan-cell t-${tier(cell)} ${selected ? 'is-selected' : ''} ${isFiled ? 'is-filed' : ''}`}
                        data-cell={`${p}-${cell.game}`} tabIndex={selected || (sel.side !== side && p === 0 && cell.game === now) ? 0 : -1}
                        aria-pressed={selected} aria-label={cellLabel(plans[p], cell, otherName, deep ? deep[plans[p].id] ?? 0 : undefined)}
                        onClick={() => setSelection({ side, plan: p, game: cell.game })}>
                        {cellText(cell)}
                        {deep && <small className="cell-chance">{pct(deep[plans[p].id] ?? 0)}</small>}
                        {cell.ran && <span className="ran-dot" aria-hidden />}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="plan-story">{story(rows, now, otherName, plans, outlook?.plansDeep?.[team]).map(line => <li key={line}>{line}</li>)}</ul>
      </div>
    )
  }

  return (
    <div className="plans">
      <header className="plans-head">
        <p className="eyebrow">Plan board · {name(us)} vs {name(them)} · Game {now}{game.winner ? ' finished' : game.actions.length ? ` · ${game.actions.length} of 20 draft actions` : ' · before the draft'}</p>
        <h1>Fearless burns plans, not champions.</h1>
        <p className="plans-lede">
          Each number is how many bans the other team needs to take a game plan away from these five players, once Fearless has burned the champions of earlier games.
          Plans are measured from {TRAIT_SOURCE.games.toLocaleString('en-US')} high-elo ranked games; pools come from every stage game of the past year and recent solo queue.
        </p>
      </header>

      <BurnStrip team={name(us)} other={name(them)} bestOf={series.bestOf} played={burn.played} steps={burn.steps} plans={plans} order={order}
        onOrder={onOrder} onClear={burn.onClear} onSuggest={burn.onSuggest} suggesting={burn.suggesting} repeats={burn.repeats} onRepeats={burn.onRepeats}
        projected={outlook?.plansDeep?.[us]} theirBurnsCounted={burn.theirBurnsCounted}
        onSelect={(g, id) => {
          setSelection({ side: 'us', plan: Math.max(0, plans.findIndex(p => p.id === id)), game: g })
          window.requestAnimationFrame(() => detail.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
        }} />

      <div className="plan-boards-head">
        <h2>Every plan, every game</h2>
        <button type="button" className="link" onClick={onEditPlans}>Edit plans</button>
      </div>
      <div className="plan-boards">
        {board('us', ours)}
        {board('them', theirs)}
      </div>
      <p className="plan-legend">
        <span><i className="t-thin" />1–2 bans close it</span>
        <span><i className="t-phase" />3: one ban phase closes it</span>
        <span><i className="t-deep" />4 or more</span>
        <span><i className="t-closed" />× closed</span>
        <span><i className="ran-dot" />their real draft ran it</span>
        <span className="legend-note">Later games: bans count only burns so far; the small figure is the chance it still needs 3 or more bans when that game starts, over 400 simulated finishes of the series. Arrow keys move between cells; F files the selected plan.</span>
      </p>

      <section className="plan-detail" ref={detail} aria-live="polite" aria-labelledby="plan-detail-title">
        <div className="plan-detail-head">
          <div>
            <p className="eyebrow"><span className={sel.side}>{name(selTeam)}</span> · Game {sel.game} · {!selCell.open ? 'closed' : selCell.bans === null ? `${other} would need more than five bans` : `${other} closes it with ${selCell.bans} ban${selCell.bans === 1 ? '' : 's'}`}</p>
            <h2 id="plan-detail-title">{selPlan.name}</h2>
            <p className="plan-does">{selPlan.does}</p>
          </div>
          {sel.side === 'us' && sel.game >= now && !(sel.game === now && game.winner) && (
            order[sel.game] === selPlan.id
              ? <button type="button" className="link" onClick={() => onOrder(sel.game, null)}>Unfile from Game {sel.game}</button>
              : <button type="button" className="primary" onClick={() => onOrder(sel.game, selPlan.id)}>File for Game {sel.game}</button>
          )}
        </div>
        <div className="plan-detail-grid">
          <div>
            <h3>What it needs</h3>
            <ul className="needs">
              {selPlan.requires.map(req => {
                const who = carriers(req, selInputs.candidates)
                return (
                  <li key={req.id}>
                    <p><b>{req.label}</b>{req.count > 1 ? <span className="need-count"> ×{req.count}</span> : null} <span className={`evidence e-${req.evidence}`} title={EVIDENCE[req.evidence]}>{EVIDENCE_SHORT[req.evidence]}</span></p>
                    <span className="need-who">
                      {who.length ? who.slice(0, 10).map(w => <Portrait key={`${w.role}-${w.champion}`} champion={w.champion} size={28} label={`${w.champion}, ${ROLE_LABEL[w.role]}`} />) : <em>No champion left</em>}
                      {who.length > 10 && <small>+{who.length - 10}</small>}
                    </span>
                  </li>
                )
              })}
              {selPlan.choices.map(c => <li key={c} className="need-choice"><p><b>{c}</b> <span className="evidence e-choice">team choice</span></p></li>)}
            </ul>
          </div>
          <div>
            <h3>{selCell.open ? 'Most comfortable draft' : 'No draft left'}</h3>
            {selCell.open && (
              <ol className="best-draft">
                {ROLES.map(role => selCell.best[role] && (
                  <li key={role}>
                    <Portrait champion={selCell.best[role]!} size={40} decorative />
                    <span><b>{selCell.best[role]}</b><small>{ROLE_LABEL[role]} · {selInputs.players[role] ?? ''}</small></span>
                  </li>
                ))}
              </ol>
            )}
            {selCell.open && <p className="draft-count">{selCell.drafts.toLocaleString('en-US')} draft{selCell.drafts === 1 ? '' : 's'} from these pools execute it.</p>}
          </div>
          <div>
            <h3>{!selCell.open ? 'Closed' : selCell.bans === null ? 'Out of reach of one game’s bans' : `${other} closes it by banning`}</h3>
            {selCell.open && selCell.bans !== null && (
              <span className="closing">{selCell.closing.map(c => <span key={c} className="named"><Portrait champion={c} size={40} state="banned" decorative /><small>{c}</small></span>)}</span>
            )}
            {selCell.open && selCell.bans === null && <p className="muted">Every requirement has more than five champions behind it.</p>}
          </div>
        </div>
      </section>

      <div className="plan-lower">
        <section aria-labelledby="ban-sets-title">
          <h2 id="ban-sets-title">Bans that close their plans</h2>
          <p className="muted">Game {now} · {bansLeft} ban{bansLeft === 1 ? '' : 's'} left for {name(us)} · weighted by what {name(them)} runs in {phase}</p>
          {banSets.length ? (
            <ol className="ban-sets">
              {banSets.map(set => (
                <li key={set.champions.join()}>
                  <span className="closing">{set.champions.map(c => <Portrait key={c} champion={c} size={34} state="banned" decorative />)}</span>
                  <span><span><b className="ban-names">{set.champions.join(' + ')}</b> closes <b>{set.closes.map(short).join(', ')}</b></span>
                    <small>{set.closes.map(id => `${short(id)} ${pct(theirShare[id] ?? 0)}`).join(' · ')} of their {phase.toLowerCase()}</small></span>
                </li>
              ))}
            </ol>
          ) : <p className="muted">No plan of theirs can be closed with the bans left.</p>}
        </section>

        <section aria-labelledby="limits-title">
          <h2 id="limits-title">Your players' limits</h2>
          <label className="limits">
            <span className="sr-only">Constraints, one per line</span>
            <textarea value={constraints} onChange={e => onConstraints(e.target.value)} rows={5} spellCheck={false}
              placeholder={`${pack.plans.pools[us]?.top?.name ?? 'top'}: melee only\nmid: no assassins\nsupport: not Bard\nsave Azir for Game 5`} />
          </label>
          <ul className="limit-chips">
            {parsed.constraints.map(c => <li key={c.text}>{c.text}</li>)}
            {parsed.errors.map(e => <li key={`e${e.line}`} className="is-error" role="status">Line {e.line}: {e.message}</li>)}
          </ul>
          <h2 className="notes-title" id="notes-title">Series notes</h2>
          <label className="limits">
            <span className="sr-only">Notes for this series, printed on the Brief</span>
            <textarea value={notes} onChange={e => onNotes(e.target.value)} rows={3} placeholder="What the staff agreed: printed on the Brief" />
          </label>
        </section>

        <section aria-labelledby="habits-title">
          <h2 id="habits-title">What {name(them)} runs</h2>
          {theirHabits ? <p className="muted">Share of their 2026 drafts that executed each plan · league in grey</p>
            : <p className="muted">No GRID drafts for {name(them)}: the league's shares only</p>}
          <ul className="habits">
            {plans.map(plan => (
              <li key={plan.id}>
                <span>{plan.short}</span>
                {(['early', 'late'] as const).map(ph => {
                  const h = theirHabits?.[ph]
                  const lg = league?.[ph]?.share[plan.id]
                  return (
                    <span key={ph} className="habit-bar" title={`${ph === 'early' ? 'Games 1-2' : 'Games 3-5'}: ${h ? pct(h.share[plan.id] ?? 0) : '–'} (n ${h?.n ?? 0}); league ${lg === undefined ? '–' : pct(lg)}`}>
                      <i style={{ width: pct(h?.share[plan.id] ?? 0) }} />
                      {lg !== undefined && <em style={{ left: pct(lg) }} />}
                      <small>{h && h.share[plan.id] !== undefined ? pct(h.share[plan.id]) : '–'}</small>
                    </span>
                  )
                })}
              </li>
            ))}
          </ul>
          <p className="habit-axis"><span /><span>Games 1–2 (n {theirHabits?.early?.n ?? 0})</span><span>Games 3–5 (n {theirHabits?.late?.n ?? 0})</span></p>
        </section>
      </div>
    </div>
  )
}
