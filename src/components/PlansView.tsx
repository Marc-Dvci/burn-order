import { useMemo, useState } from 'react'
import { ourBansLeft } from '../core/advice'
import { bansAgainst, boardFor, habitShare, inputsFor, story, tier, type Cell } from '../core/board'
import { parse } from '../core/constraints'
import { ROLES, type Pack } from '../core/pack'
import { carriers, EVIDENCE, PLANS, TRAIT_SOURCE, type Plan } from '../core/plans'
import { ROLE_LABEL } from '../core/scout'
import { current, otherTeam, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { Portrait } from './Portrait'

type Props = {
  pack: Pack
  series: SeriesState
  us: string
  outlook: Outlook | null
  constraints: string
  onConstraints: (text: string) => void
  filed: Record<number, string>
  onFile: (game: number, plan: string | null) => void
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
    const s = !c.open ? 99 : c.bans ?? 6
    if (s < score) { score = s; best = i }
  })
  return best
}

export function PlansView({ pack, series, us, outlook, constraints, onConstraints, filed, onFile }: Props) {
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const now = series.games.length
  const game = current(series)
  const parsed = useMemo(() => parse(constraints, Object.fromEntries(ROLES.map(r => [r, pack.plans?.pools[us]?.[r]?.name ?? ''])), pack.champions), [constraints, pack, us])
  const ours = useMemo(() => boardFor(pack, series, us, parsed.constraints), [pack, series, us, parsed])
  const theirs = useMemo(() => boardFor(pack, series, them), [pack, series, them])
  const [selection, setSelection] = useState<Selection>(() => ({ side: 'them', plan: thinnest(theirs, now), game: now }))
  const bansLeft = game.winner ? 5 : ourBansLeft(series, us).length
  const banSets = useMemo(() => bansAgainst(pack, series, them, bansLeft), [pack, series, them, bansLeft])
  if (!pack.plans) return <p className="empty">This data pack has no player pools.</p>

  const sel = { ...selection, game: Math.min(selection.game, series.bestOf) }
  const selTeam = sel.side === 'us' ? us : them
  const selRows = sel.side === 'us' ? ours : theirs
  const selPlan = PLANS[sel.plan]
  const selCell = selRows[sel.plan][sel.game - 1]
  const selInputs = inputsFor(pack, series, selTeam, sel.game - 1, sel.side === 'us' ? parsed.constraints : [])
  const other = name(sel.side === 'us' ? them : us)
  const phase = now >= 3 ? 'Games 3 to 5' : 'Games 1 and 2'
  const theirShare = habitShare(pack, them, now)
  const league = pack.plans.habits.league
  const theirHabits = pack.plans.habits[them]

  const board = (side: 'us' | 'them', rows: Cell[][]) => {
    const team = side === 'us' ? us : them
    const otherName = name(side === 'us' ? them : us)
    return (
      <div className="plan-side">
      <table className={`plan-board is-${side}`}>
        <caption><span className={side}>{name(team)}</span><small>{side === 'us' ? 'your plans' : 'their plans'} · bans {otherName} needs to close each</small></caption>
        <thead>
          <tr>
            <th scope="col">Plan</th>
            {Array.from({ length: series.bestOf }, (_, i) => (
              <th key={i} scope="col" className={i + 1 === now ? 'is-now' : i + 1 < now ? 'is-past' : 'is-later'}>
                G{i + 1}{side === 'us' && filed[i + 1] ? <small className="filed-mark">{PLANS.find(p => p.id === filed[i + 1])?.short}</small> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, p) => (
            <tr key={PLANS[p].id}>
              <th scope="row">{PLANS[p].short}</th>
              {row.map(cell => {
                const selected = sel.side === side && sel.plan === p && sel.game === cell.game
                const isFiled = side === 'us' && filed[cell.game] === PLANS[p].id
                return (
                  <td key={cell.game} className={`${cell.game === now ? 'is-now' : cell.game < now ? 'is-past' : 'is-later'}`}>
                    <button type="button" className={`plan-cell t-${tier(cell)} ${selected ? 'is-selected' : ''} ${isFiled ? 'is-filed' : ''}`}
                      aria-pressed={selected} aria-label={cellLabel(PLANS[p], cell, otherName, cell.game > now ? outlook?.plansDeep?.[team]?.[cell.game]?.[PLANS[p].id] ?? (outlook?.plansDeep?.[team]?.[cell.game] ? 0 : undefined) : undefined)}
                      onClick={() => setSelection({ side, plan: p, game: cell.game })}>
                      {cellText(cell)}
                      {cell.game > now && outlook?.plansDeep?.[team]?.[cell.game] && (
                        <small className="cell-chance">{pct(outlook.plansDeep[team][cell.game][PLANS[p].id] ?? 0)}</small>
                      )}
                      {cell.ran && <span className="ran-dot" aria-hidden />}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="plan-story">{story(rows, now, otherName, PLANS, outlook?.plansDeep?.[team]).map(line => <li key={line}>{line}</li>)}</ul>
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
        <span className="legend-note">Later games: bans count only burns so far; the small figure is the chance it still needs 3 or more bans when that game starts, over 400 simulated finishes of the series.</span>
      </p>

      <section className="plan-detail" aria-live="polite" aria-labelledby="plan-detail-title">
        <div className="plan-detail-head">
          <div>
            <p className="eyebrow"><span className={sel.side}>{name(selTeam)}</span> · Game {sel.game} · {!selCell.open ? 'closed' : selCell.bans === null ? `${other} would need more than five bans` : `${other} closes it with ${selCell.bans} ban${selCell.bans === 1 ? '' : 's'}`}</p>
            <h2 id="plan-detail-title">{selPlan.name}</h2>
            <p className="plan-does">{selPlan.does}</p>
          </div>
          {sel.side === 'us' && sel.game >= now && (
            filed[sel.game] === selPlan.id
              ? <button type="button" className="link" onClick={() => onFile(sel.game, null)}>Unfile from Game {sel.game}</button>
              : <button type="button" className="primary" onClick={() => onFile(sel.game, selPlan.id)}>File for Game {sel.game}</button>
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
                  <span><span><b className="ban-names">{set.champions.join(' + ')}</b> closes <b>{set.closes.map(id => PLANS.find(p => p.id === id)!.short).join(', ')}</b></span>
                    <small>{set.closes.map(id => `${PLANS.find(p => p.id === id)!.short} ${pct(theirShare[id] ?? 0)}`).join(' · ')} of their {phase.toLowerCase()}</small></span>
                </li>
              ))}
            </ol>
          ) : <p className="muted">No plan of theirs can be closed with the bans left.</p>}
        </section>

        <section aria-labelledby="limits-title">
          <h2 id="limits-title">Your players' limits</h2>
          <label className="limits">
            <span className="sr-only">Constraints, one per line</span>
            <textarea value={constraints} onChange={e => onConstraints(e.target.value)} rows={6} spellCheck={false}
              placeholder={`${pack.plans.pools[us]?.top?.name ?? 'top'}: melee only\nmid: no assassins\nsupport: not Bard\nsave Azir for Game 5`} />
          </label>
          <ul className="limit-chips">
            {parsed.constraints.map(c => <li key={c.text}>{c.text}</li>)}
            {parsed.errors.map(e => <li key={`e${e.line}`} className="is-error" role="status">Line {e.line}: {e.message}</li>)}
          </ul>
        </section>

        <section aria-labelledby="habits-title">
          <h2 id="habits-title">What {name(them)} runs</h2>
          <p className="muted">Share of their 2026 drafts that executed each plan · league in grey</p>
          <ul className="habits">
            {PLANS.map(plan => (
              <li key={plan.id}>
                <span>{plan.short}</span>
                {(['early', 'late'] as const).map(ph => {
                  const h = theirHabits?.[ph]
                  const lg = league?.[ph]?.share[plan.id] ?? 0
                  return (
                    <span key={ph} className="habit-bar" title={`${ph === 'early' ? 'Games 1-2' : 'Games 3-5'}: ${h ? pct(h.share[plan.id] ?? 0) : '–'} (n ${h?.n ?? 0}); league ${pct(lg)}`}>
                      <i style={{ width: pct(h?.share[plan.id] ?? 0) }} />
                      <em style={{ left: pct(lg) }} />
                      <small>{h ? pct(h.share[plan.id] ?? 0) : '–'}</small>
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
