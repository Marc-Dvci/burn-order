import { useMemo, useState, type ReactNode } from 'react'
import { solve } from '../core/lineup'
import type { useDraftChoice } from '../useDraftChoice'
import type { Pack } from '../core/pack'
import { rankOf } from '../core/explain'
import { ourBansLeft } from '../core/advice'
import { bestMoves, projectedPicks } from '../core/moves'
import { dryPlayer, playersOver } from '../core/players'
import { burned, current, decision, isOver, isShowcase, ORDER, otherTeam, showcaseGame, unavailable, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { Advice } from './Advice'
import { DraftBoard } from './DraftBoard'
import { EarlyGame } from './EarlyGame'
import { Ledger } from './Ledger'
import { MatchHeader } from './MatchHeader'
import { Dialog } from './Dialog'
import { ChampionPicker, NextAction } from './NextAction'
import { PlanLive } from './PlanLive'
import { Portrait } from './Portrait'
import type { Constraint } from '../core/constraints'
import type { Order } from '../core/burn'
import type { Plan } from '../core/plans'

type Props = {
  desk: ReactNode
  choice: ReturnType<typeof useDraftChoice>
  manual: boolean
  closeManual: () => void
  pack: Pack
  series: SeriesState
  us: string
  outlook: Outlook | null
  pending: boolean
  onCommit: (champion: string) => void
  onResult: (winner: string) => void
  onNextGame: () => void
  onOpenGame: (game: number) => void
  onScout: () => void
  onSwap: () => void
  practice: boolean
  onPractice: (on: boolean) => void
  constraints: Constraint[]
  order: Order
  plans: Plan[]
  proven: number
  onPlans: () => void
}

/** Rebuild the series up to each action so every committed slot can show its forecast rank. */
function ranksFor(pack: Pack, series: SeriesState) {
  const game = current(series)
  const ranks: ({ rank: number; p: number } | null)[] = []
  let partial: SeriesState = { ...series, games: [...series.games.slice(0, -1), { ...game, actions: [], winner: null }] }
  for (const action of game.actions) {
    const state = decision(partial)
    ranks.push(state ? rankOf(pack, state, action.champion) : null)
    const g = current(partial)
    partial = { ...partial, games: [...partial.games.slice(0, -1), { ...g, actions: [...g.actions, action] }] }
  }
  return ranks
}

export function SeriesView(props: Props) {
  const { pack, series, us } = props
  const game = current(series)
  const gone = useMemo(() => unavailable(series), [series])
  const state = useMemo(() => decision(series), [series])
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const replaying = isShowcase(pack, series)
  const recorded = replaying ? showcaseGame(pack, series.games.length) : undefined
  const realAction = recorded && sameSoFar(series, recorded.draft) ? recorded.draft[game.actions.length] : undefined
  const real = realAction?.[2] ?? null
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="series">
      <MatchHeader pack={pack} series={series} us={us} onOpenGame={props.onOpenGame} />

      {props.desk}
      {!state && <GameEnd {...props} />}
      {props.manual && state && <Dialog open title={name(state.team) + ' to ' + state.kind} onClose={props.closeManual} className="manual-dialog"
        lede={'Game ' + state.number + ' · Slot ' + (state.index + 1) + ' of 20 · Record the actual ' + state.kind}>
        <ChampionPicker {...{ pack, gone, real }} verb={state.kind} onCommit={c => { props.onCommit(c); props.closeManual() }} />
      </Dialog>}
      <div className="prep-sections">
        <details id="draft-log" onToggle={e => setExpanded(e.currentTarget.open)}>
          <summary>Draft log &amp; projections <span>{game.actions.length}/20 actions · Practice, opponent demand and series outlook</span></summary>
          {expanded && <DraftLog {...props} real={real} gone={gone} state={state} />}
        </details>
        {pack.plans && !game.winner && <details>
          <summary>Series templates <span>Before player check-ins</span></summary>
          <PlanLive pack={pack} series={series} us={us} constraints={props.constraints} order={props.order} plans={props.plans} onPlans={props.onPlans} />
        </details>}
        {pack.scout[them]?.macro?.[game.blue === them ? 'blue' : 'red'] && <details>
          <summary>{name(them)} on the map <span>First 15 minutes</span></summary>
          <EarlyGame pack={pack} series={series} us={us} onScout={props.onScout} />
        </details>}
        <details>
          <summary>Both teams’ pools <span>Available, banned and burned champions</span></summary>
          <Ledger pack={pack} series={series} us={us} gone={gone} constraints={props.constraints} proven={props.proven} />
        </details>
      </div>
    </div>
  )
}

// The desk and manual entry stay responsive without mounting the full replay,
// the champion grid or the series comparison until the coach opens the log.
function DraftLog(props: Props & { real: string | null; gone: ReturnType<typeof unavailable>; state: ReturnType<typeof decision> }) {
  const { pack, series, us, gone, state, real } = props
  const game = current(series)
  const ranks = useMemo(() => ranksFor(pack, series), [pack, series])
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const lockouts = burned(series)
  const { field, line, options, skipped } = props.choice
  const analysis = useMemo(() => state?.kind === 'ban' && props.outlook ? bestMoves(pack, series, us, { outlook: props.outlook, order: props.order, constraints: props.constraints, plans: props.plans, limit: 30 }) : undefined,
    [pack, series, us, props.outlook, props.order, props.constraints, props.plans, state])
  const moves = useMemo(() => {
    if (state?.kind === 'pick' && state.team === us && props.outlook) {
      return projectedPicks(pack, series, us, field, line, options[0]?.picks ?? [], {
        outlook: props.outlook, order: props.order, constraints: props.constraints, plans: props.plans,
      })
    }
    if (!analysis) return analysis
    const allowed = []
    for (const m of analysis.moves) {
      if (!skipped?.includes(m.champion) && solve(field, [m.champion]).count) allowed.push(m)
      if (allowed.length === 6) break
    }
    return { ...analysis, moves: allowed }
  }, [analysis, field, line, options, skipped, state, pack, series, us, props.outlook, props.order, props.constraints, props.plans])
  const dry = useMemo(() => dryPlayer(playersOver(pack, series, them, [], props.proven), series.games.length, ourBansLeft(series, us).length), [pack, series, them, us, props.proven])
  const hits = ranks.filter(r => r && r.rank <= 5).length
  return (
    <>
      <div className="context-strip">
        <span title="2026 First Selection: the team that chooses first takes either the side or the first pick, and the other team gets the other choice"><b>{name(game.first)}</b> drafts first · <b>{name(game.blue)}</b> on blue{game.first !== game.blue && <span className="muted"> (2026 First Selection: side and first pick are chosen apart)</span>}</span>
        <span className="burned-count"><b>{lockouts.size}</b> champions burned by earlier games</span>
        {lockouts.size > 0 && (
          <span className="burned-strip" aria-label="Burned champions">
            {[...lockouts.entries()].map(([c, g]) => <Portrait key={c} champion={c} size={22} state="burned" label={`${c}, played in Game ${g}`} />)}
          </span>
        )}
        <span className="match-tools">
          <button type="button" className="link" onClick={props.onSwap}>View as {name(them)}</button>
          <label className="switch" title={`${name(them)} drafts from the forecast, sampling its five likeliest choices`}>
            <input type="checkbox" checked={props.practice} onChange={e => props.onPractice(e.target.checked)} /> Practice: {name(them)} drafts itself
          </label>
        </span>
      </div>
      <div className="series-grid">
        <div className="col-board">
          <DraftBoard pack={pack} series={series} us={us} ranks={ranks} />
          {game.actions.length > 0 && (
            <p className="board-score"><b>{hits}</b> of {game.actions.length} actions were in the forecast's top 5 when they were made.</p>
          )}
        </div>
        <div className="col-next">
          {state && <NextAction pack={pack} state={state} us={us} gone={gone} onCommit={props.onCommit} strategy={field.plan.name}
            manual={props.manual}
            real={real} moves={moves} plans={props.plans} dry={dry} />}
        </div>
        <div className="col-advice">
          {dry && !!line.count && !dry.champions.some(c => skipped?.includes(c.champion)) && solve(field, dry.champions.map(c => c.champion)).count > 0 && (
            <p className="dry-note">
              <b>{dry.name}</b> is down to {dry.champions.length === 1 ? 'one proven champion' : `${dry.champions.length} proven champions`}, and you have the bans for {dry.champions.length === 1 ? 'it' : 'all of them'}.
              <span className="closing">{dry.champions.map(c => <span key={c.champion} className="named"><Portrait champion={c.champion} size={34} decorative /><small>{c.champion}</small></span>)}</span>
            </p>
          )}
          <Advice pack={pack} series={series} us={us} outlook={props.outlook} pending={props.pending} choice={props.choice} />
        </div>
      </div>
      <button className="link back-to-draft" onClick={() => {
        const log = document.querySelector<HTMLDetailsElement>('#draft-log')
        if (log) log.open = false
        const desk = document.getElementById('live-draft')
        desk?.focus({ preventScroll: true })
        desk?.scrollIntoView({ block: 'start' })
      }}>Back to draft ↑</button>
    </>
  )
}

function sameSoFar(series: SeriesState, draft: [string, string, string][]) {
  return current(series).actions.every((a, i) => draft[i] && draft[i][2] === a.champion)
}

function GameEnd(props: Props) {
  const { pack, series, us } = props
  const game = current(series)
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const recorded = isShowcase(pack, series) ? showcaseGame(pack, series.games.length) : undefined
  if (game.winner) {
    return (
      <section className="next game-end">
        <p className="eyebrow">Game {series.games.length} · {name(game.winner)} won</p>
        <h2>{isOver(series) ? `${name(game.winner)} take the series` : 'Ten more champions burned'}</h2>
        {!isOver(series) && <button type="button" className="primary" onClick={props.onNextGame}>Open Game {series.games.length + 1}</button>}
      </section>
    )
  }
  return (
    <section className="next game-end">
      <p className="eyebrow">Draft complete · {ORDER.length} actions</p>
      <h2>Who won Game {series.games.length}?</h2>
      <div className="result-buttons">
        {[us, them].map(team => <button key={team} type="button" className="primary" onClick={() => props.onResult(team)}>{name(team)}{recorded?.winner === team ? ' (real result)' : ''}</button>)}
      </div>
    </section>
  )
}
