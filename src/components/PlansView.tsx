import { useMemo, useState } from 'react'
import { ourBansLeft, wants } from '../core/advice'
import { boardFor, habitShare, inputsFor, story } from '../core/board'
import { deepestFirst, depth, type BurnStep, type Order } from '../core/burn'
import { banCall, planCall, priceOf, runsDryFirst } from '../core/call'
import type { Parsed } from '../core/constraints'
import { banEffects } from '../core/openers'
import type { BanAnswer } from '../core/outlook'
import type { Pack } from '../core/pack'
import { TRAIT_SOURCE, type Plan } from '../core/plans'
import { BAN_PHASE, playersOver, type DryPlayer } from '../core/players'
import { current, otherTeam, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { BanWhatIf } from './BanWhatIf'
import { BurnStrip } from './BurnStrip'
import { Call } from './Call'
import { PlanDetail, PlayerDetail } from './Detail'
import { MatchHeader } from './MatchHeader'
import { TeamBoard, type Selection } from './TeamBoard'

type Burn = {
  steps: BurnStep[]
  played: { game: number; ran: string[]; won: boolean }[]
  theirBurns: Record<number, string[]>
  suggesting: boolean
  /** A suggestion is on its way for a matchup with no order yet. */
  working: boolean
  onSuggest: () => void
  onClear: () => void
  repeats: boolean
  onRepeats: (on: boolean) => void
}

type Props = {
  pack: Pack
  series: SeriesState
  us: string
  outlook: Outlook | null
  plans: Plan[]
  limits: Parsed
  constraints: string
  onConstraints: (text: string) => void
  notes: string
  onNotes: (text: string) => void
  order: Order
  onOrder: (game: number, plan: string | null) => void
  burn: Burn
  bans: BanAnswer | null
  dry: DryPlayer | null
  /** The bans the app recommends, and the ones being tried (the same until the coach changes them). */
  recommended: string[]
  ourBans: string[]
  onOurBans: (champions: string[] | null) => void
  proven: number
  onProven: (stage: number) => void
  /** What our team did with players this thin since Fearless began, once the drafts are read. */
  chances: { drafts: number; open: number } | null
  onChances: () => void
  onOpenGame: (game: number) => void
  onEditPools: (team: string) => void
  onEditPlans: () => void
}

export function PlansView(props: Props) {
  const { pack, series, us, outlook, plans, limits, order, onOrder, burn, bans, dry, recommended, ourBans, onOurBans, proven, onEditPools, onEditPlans } = props
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const now = series.games.length
  const game = current(series)
  const left = game.winner ? 0 : ourBansLeft(series, us).length
  const ours = useMemo(() => ({ cells: boardFor(pack, series, us, limits.constraints, plans), players: playersOver(pack, series, us, limits.constraints, proven) }), [pack, series, us, limits, plans, proven])
  const theirs = useMemo(() => ({ cells: boardFor(pack, series, them, [], plans), players: playersOver(pack, series, them, [], proven) }), [pack, series, them, plans, proven])
  const greedy = useMemo(() => deepestFirst(pack, series, us, limits.constraints, plans, { theirBurns: burn.theirBurns }), [pack, series, us, limits, plans, burn.theirBurns])

  // the panel opens on the story: the player of theirs who has run dry, else whoever is nearest to it
  const opening = useMemo((): Selection => {
    const row = dry ? theirs.players.findIndex(p => p.role === dry.role)
      : theirs.players.reduce((best, p, i) => (p.games[now - 1].left.length < theirs.players[best].games[now - 1].left.length ? i : best), 0)
    return { side: 'them', kind: 'player', row: Math.max(0, row), game: now }
  }, [dry, theirs, now])
  const [picked, setPicked] = useState<{ game: number; selection: Selection } | null>(null)
  const selection = picked && picked.game === now && picked.selection.row < (picked.selection.kind === 'plan' ? plans.length : (picked.selection.side === 'us' ? ours : theirs).players.length)
    ? picked.selection : opening
  const select = (s: Selection) => setPicked({ game: now, selection: s })

  if (!pack.plans || !plans.length) {
    return <div className="plans"><p className="empty">No plans to show. <button type="button" className="link" onClick={onEditPlans}>Open the plan library</button></p></div>
  }

  const short = (id: string) => plans.find(p => p.id === id)?.short ?? id
  const best = recommended.length ? banEffects(pack, series, them, recommended, plans) : null
  const ban = game.winner || !left ? null : banCall({ other: name(them), game: now, rows: theirs.players, dry, best, typicalLeft: outlook?.typicalLeft?.[them], short })
  const price = useMemo(() => (outlook && recommended.length ? priceOf(recommended, wants(pack, series, outlook, us)) : []), [pack, series, outlook, us, recommended])
  const risk = runsDryFirst(ours.players, outlook?.typicalLeft?.[us], now - 1)
  const play = planCall(burn.steps, name(them), greedy, risk && { name: risk.row.name, game: risk.game, left: risk.left })
  const side = selection.side === 'us' ? ours : theirs
  const team = selection.side === 'us' ? us : them
  const other = name(selection.side === 'us' ? them : us)
  const filedDepth = Object.fromEntries(burn.steps.filter(s => s.plan && s.cell).map(s => [s.game, depth(s.cell)]))
  const runs = pack.plans.habits[them] ? habitShare(pack, them, now) : null
  const board = (s: 'us' | 'them') => {
    const mine = s === 'us'
    const id = mine ? us : them
    const { cells, players } = mine ? ours : theirs
    return (
      <div className="team-column">
        <TeamBoard side={s} name={name(id)} other={name(mine ? them : us)} bestOf={series.bestOf} now={now} players={players} plans={plans} cells={cells}
          usualPlans={outlook?.typical?.[id]} usualPlayers={outlook?.typicalLeft?.[id]} order={order} filedDepth={mine ? filedDepth : undefined} runs={mine ? null : runs}
          selection={selection} onSelect={select} onFile={(g, p) => onOrder(g, order[g] === p ? null : p)} onEditPools={() => onEditPools(id)} />
        <ul className="plan-story">{story(cells, now, name(mine ? them : us), plans).slice(0, 2).map(line => <li key={line}>{line}</li>)}</ul>
      </div>
    )
  }

  return (
    <div className="plans">
      <MatchHeader pack={pack} series={series} us={us} onOpenGame={props.onOpenGame} />
      <Call other={name(them)} game={now} ban={ban} play={play} working={burn.working} price={price} />
      <BurnStrip other={name(them)} played={burn.played} steps={burn.steps} plans={plans} order={order}
        onOrder={onOrder} onClear={burn.onClear} onSuggest={burn.onSuggest} suggesting={burn.suggesting} repeats={burn.repeats} onRepeats={burn.onRepeats}
        reach={outlook?.reach} theirBurnsCounted={Object.keys(burn.theirBurns).length > 0}
        onSelect={(g, id) => select({ side: 'us', kind: 'plan', row: Math.max(0, plans.findIndex(p => p.id === id)), game: g })} />

      <section className="boards" aria-labelledby="boards-title">
        <header className="boards-head">
          <h2 id="boards-title">Who runs dry, and what they can still play</h2>
          <div className="boards-tools">
            <label className="inline-select">Count champions with
              <select value={proven} onChange={e => props.onProven(Number(e.target.value))} aria-label="Stage games a champion needs to count">
                <option value={1}>1 stage game or more</option>
                <option value={2}>2 stage games or more</option>
                <option value={3}>3 stage games or more</option>
              </select>
            </label>
            <button type="button" className="link" onClick={onEditPlans}>Edit plans</button>
          </div>
        </header>
        <div className="boards-grid">
          {board('us')}
          {board('them')}
          <aside className="detail" aria-live="polite" aria-labelledby="detail-title">
            {selection.kind === 'player'
              ? <PlayerDetail player={side.players[selection.row]} side={selection.side} team={name(team)} other={other} game={selection.game} now={now}
                usual={outlook?.typicalLeft?.[team]?.[selection.game]?.[side.players[selection.row].role]} onTry={onOurBans}
                chances={selection.side === 'them' ? props.chances : null} onChances={props.onChances} />
              : <PlanDetail plan={plans[selection.row]} cell={side.cells[selection.row][selection.game - 1]} side={selection.side} team={name(team)} other={other} now={now}
                inputs={inputsFor(pack, series, team, selection.game - 1, selection.side === 'us' ? limits.constraints : [])}
                usual={outlook?.typical?.[team]?.[selection.game]?.[plans[selection.row].id]} order={order} finished={!!game.winner} onOrder={onOrder} />}
          </aside>
        </div>
        <p className="plan-legend">
          <span><i className="t-thin" />1 or 2 left</span>
          <span><i className="t-phase" />{BAN_PHASE}: one ban phase</span>
          <span><i className="t-closed" />× nothing proven left</span>
          <span><b>5+</b> more than five bans</span>
          <span><i className="ran-dot" />their real draft ran it</span>
          <span><i className="t-usual" />games ahead: where the row usually stands by then, over 400 played-out finishes</span>
          <span className="legend-note">Plans you filed show the number in your burn order. Arrow keys move, F files a plan.</span>
        </p>
      </section>

      <div className="plan-lower">
        {left > 0
          ? <BanWhatIf pack={pack} series={series} them={them} name={name(them)} plans={plans} left={Math.min(left, 5)} answer={bans} dry={dry} chosen={ourBans} onChosen={onOurBans} />
          : <section className="whatif"><h2>What if we ban…</h2><p className="muted">No ban of yours is left in Game {now}.</p></section>}
        <section className="staff" aria-labelledby="limits-title">
          <h2 id="limits-title">Your players' limits</h2>
          <p className="muted small">One per line, the way you say it. Everything recomputes.</p>
          <label className="limits">
            <span className="sr-only">Constraints, one per line</span>
            <textarea value={props.constraints} onChange={e => props.onConstraints(e.target.value)} rows={4} spellCheck={false}
              placeholder={`${pack.plans.pools[us]?.top?.name ?? 'top'}: melee only\nmid: no assassins\nsupport: not Bard\nsave Azir for Game 5`} />
          </label>
          <ul className="limit-chips">
            {limits.constraints.map(c => <li key={c.text}>{c.text}</li>)}
            {limits.errors.map(e => <li key={`e${e.line}`} className="is-error" role="status">Line {e.line}: {e.message}</li>)}
          </ul>
          <h2 className="notes-title" id="notes-title">Series notes</h2>
          <label className="limits">
            <span className="sr-only">Notes for this series, printed on the Brief</span>
            <textarea value={props.notes} onChange={e => props.onNotes(e.target.value)} rows={2} placeholder="What the staff agreed: printed on the Brief" />
          </label>
        </section>
      </div>
      <p className="method-note">Proven means {proven === 1 ? 'played' : `${proven} or more games`} on stage in the past year. Plans are measured on {TRAIT_SOURCE.games.toLocaleString('en-US')} high-elo ranked games; every need says where its evidence comes from.</p>
    </div>
  )
}

