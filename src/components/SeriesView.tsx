import { useMemo } from 'react'
import type { Pack } from '../core/pack'
import { rankOf } from '../core/explain'
import { burned, current, decision, isOver, isShowcase, ORDER, otherTeam, showcaseGame, unavailable, wins, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { Advice } from './Advice'
import { DraftBoard } from './DraftBoard'
import { EarlyGame } from './EarlyGame'
import { Ledger } from './Ledger'
import { NextAction } from './NextAction'
import { PlanLive } from './PlanLive'
import { Portrait } from './Portrait'
import type { Constraint } from '../core/constraints'
import type { Order } from '../core/burn'
import type { Plan } from '../core/plans'

type Props = {
  pack: Pack
  series: SeriesState
  us: string
  outlook: Outlook | null
  pending: boolean
  onCommit: (champion: string) => void
  onResult: (winner: string) => void
  onNextGame: () => void
  onOpenGame: (game: number) => void
  onUndo: () => void
  onRedo: () => void
  onScout: () => void
  onNewSeries: () => void
  onSwap: () => void
  practice: boolean
  onPractice: (on: boolean) => void
  canUndo: boolean
  canRedo: boolean
  constraints: Constraint[]
  order: Order
  plans: Plan[]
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
  const show = pack.showcase
  const game = current(series)
  const gone = useMemo(() => unavailable(series), [series])
  const state = useMemo(() => decision(series), [series])
  const ranks = useMemo(() => ranksFor(pack, series), [pack, series])
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? show?.names[team] ?? team
  const score = wins(series)
  const lockouts = burned(series)
  const replaying = isShowcase(pack, series)
  const recorded = replaying ? showcaseGame(pack, series.games.length) : undefined
  const realAction = recorded && sameSoFar(series, recorded.draft) ? recorded.draft[game.actions.length] : undefined
  const hits = ranks.filter(r => r && r.rank <= 5).length
  return (
    <div className="series">
      <header className="match">
        <div className="match-score">
          <span className="us">{name(us)}</span>
          <b>{score[us]}<i>–</i>{score[them]}</b>
          <span className="them">{name(them)}</span>
        </div>
        <div className="match-meta">
          {replaying && show ? `${show.event.replace(' - ', ' · ')} · ${show.stage} · ${show.date} · Patch ${show.patch} · Best of ${series.bestOf}` : `Your series · Best of ${series.bestOf} · forecast data as of ${pack.asOf}`}
          <span className="match-tools">
            <button type="button" className="link" onClick={props.onSwap}>View as {name(them)}</button>
            <button type="button" className="link" onClick={props.onNewSeries}>New series</button>
            <label className="switch" title={`${name(them)} drafts from the forecast, sampling its five likeliest choices`}>
              <input type="checkbox" checked={props.practice} onChange={e => props.onPractice(e.target.checked)} /> Practice: {name(them)} drafts itself
            </label>
          </span>
        </div>
        <nav className="games" aria-label="Games">
          {Array.from({ length: series.bestOf }, (_, i) => i + 1).map(n => {
            const g = series.games[n - 1]
            const available = replaying ? !!show?.games.find(s => s.number === n) : n === series.games.length
            return (
              <button key={n} type="button" disabled={!available} aria-current={n === series.games.length ? 'page' : undefined}
                className={`game-tab ${n === series.games.length ? 'is-on' : ''}`} onClick={() => props.onOpenGame(n)}>
                Game {n}
                {g?.winner && <span className={`dot ${g.winner === us ? 'us' : 'them'}`} aria-label={`${name(g.winner)} won`} />}
              </button>
            )
          })}
        </nav>
      </header>

      <div className="context-strip">
        <span title="2026 First Selection: the team that chooses first takes either the side or the first pick, and the other team gets the other choice"><b>{name(game.first)}</b> drafts first · <b>{name(game.blue)}</b> on blue <small className="muted">(side and draft order are chosen separately)</small></span>
        <span className="burned-count"><b>{lockouts.size}</b> champions burned by earlier games</span>
        {lockouts.size > 0 && (
          <span className="burned-strip" aria-label="Burned champions">
            {[...lockouts.entries()].map(([c, g]) => <Portrait key={c} champion={c} size={22} state="burned" label={`${c}, played in Game ${g}`} />)}
          </span>
        )}
        <span className="history">
          <button type="button" onClick={props.onUndo} disabled={!props.canUndo} aria-keyshortcuts="Control+Z">Undo</button>
          <button type="button" onClick={props.onRedo} disabled={!props.canRedo} aria-keyshortcuts="Control+Y">Redo</button>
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
          {state
            ? <NextAction pack={pack} state={state} us={us} gone={gone} onCommit={props.onCommit}
              real={realAction ? realAction[2] : null} />
            : <GameEnd {...props} />}
        </div>
        <div className="col-advice">
          <PlanLive pack={pack} series={series} us={us} constraints={props.constraints} order={props.order} plans={props.plans} onPlans={props.onPlans} />
          <Advice pack={pack} series={series} us={us} outlook={props.outlook} pending={props.pending} />
          <EarlyGame pack={pack} series={series} us={us} onScout={props.onScout} />
        </div>
      </div>
      <Ledger pack={pack} series={series} us={us} gone={gone} />
    </div>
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
