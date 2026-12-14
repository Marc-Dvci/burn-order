import type { Kind, Pack, ShowcaseGame } from './pack'
import type { DecisionState } from './forecast'

/** Hard Fearless 2026: 20 actions per game for the first (F) and second (S) drafter. */
export const ORDER: readonly (readonly [Kind, 'F' | 'S'])[] = [
  ['ban', 'F'], ['ban', 'S'], ['ban', 'F'], ['ban', 'S'], ['ban', 'F'], ['ban', 'S'],
  ['pick', 'F'], ['pick', 'S'], ['pick', 'S'], ['pick', 'F'], ['pick', 'F'], ['pick', 'S'],
  ['ban', 'S'], ['ban', 'F'], ['ban', 'S'], ['ban', 'F'],
  ['pick', 'S'], ['pick', 'F'], ['pick', 'F'], ['pick', 'S'],
]

export type Action = { team: string; kind: Kind; champion: string }
export type GameState = { blue: string; first: string; actions: Action[]; winner: string | null }
/** `record` names the Leaguepedia record a loaded series replays (src/core/wiki.ts); the showcase has none. */
export type SeriesState = { bestOf: 3 | 5; teams: readonly [string, string]; games: GameState[]; replay?: true; record?: string }

export const otherTeam = (series: SeriesState, team: string) => series.teams[0] === team ? series.teams[1] : series.teams[0]
export const current = (series: SeriesState) => series.games[series.games.length - 1]

export function turnOf(series: SeriesState, game: GameState, index: number) {
  const entry = ORDER[index]
  if (!entry) return null
  return { kind: entry[0], team: entry[1] === 'F' ? game.first : otherTeam(series, game.first) }
}

export function wins(series: SeriesState) {
  const tally: Record<string, number> = { [series.teams[0]]: 0, [series.teams[1]]: 0 }
  for (const game of series.games) if (game.winner) tally[game.winner]++
  return tally
}

export function isOver(series: SeriesState) {
  return Object.values(wins(series)).some(w => w > series.bestOf / 2)
}

/** Champions picked in earlier games of the series, with the game that burned them. */
export function burned(series: SeriesState, gameIndex = series.games.length - 1) {
  const out = new Map<string, number>()
  series.games.slice(0, gameIndex).forEach((game, i) => {
    for (const action of game.actions) if (action.kind === 'pick') out.set(action.champion, i + 1)
  })
  return out
}

export type Unavailable = { reason: 'burned' | 'banned' | 'picked'; game?: number }

/** Why each unavailable champion cannot be chosen at the current slot. */
export function unavailable(series: SeriesState, gameIndex = series.games.length - 1) {
  const out = new Map<string, Unavailable>()
  for (const [champion, game] of burned(series, gameIndex)) out.set(champion, { reason: 'burned', game })
  for (const action of series.games[gameIndex].actions) {
    out.set(action.champion, { reason: action.kind === 'ban' ? 'banned' : 'picked' })
  }
  return out
}

export function nextTurn(series: SeriesState) {
  const game = current(series)
  if (game.winner) return null
  return turnOf(series, game, game.actions.length)
}

export function act(series: SeriesState, champion: string): SeriesState {
  const game = current(series)
  const turn = nextTurn(series)
  if (!turn) throw new Error('The draft is complete.')
  const why = unavailable(series).get(champion)
  if (why) throw new Error(`${champion} is ${why.reason === 'burned' ? `burned in Game ${why.game}` : why.reason}.`)
  const next = { ...game, actions: [...game.actions, { ...turn, champion }] }
  return { ...series, games: [...series.games.slice(0, -1), next] }
}

/**
 * The next action of a recorded draft, as it was made: a real team can let a ban run out twice, or waste one on a
 * champion the series has burned.
 */
export function replay(series: SeriesState, champion: string): SeriesState {
  const game = current(series)
  const turn = nextTurn(series)
  if (!turn) throw new Error('The draft is complete.')
  return { ...series, games: [...series.games.slice(0, -1), { ...game, actions: [...game.actions, { ...turn, champion }] }] }
}

export function undo(series: SeriesState): SeriesState {
  const game = current(series)
  if (game.winner) return { ...series, games: [...series.games.slice(0, -1), { ...game, winner: null }] }
  if (game.actions.length) return { ...series, games: [...series.games.slice(0, -1), { ...game, actions: game.actions.slice(0, -1) }] }
  if (series.games.length > 1) return { ...series, games: series.games.slice(0, -1) }
  return series
}

export function record(series: SeriesState, winner: string): SeriesState {
  const game = current(series)
  if (game.actions.length < ORDER.length) throw new Error('Finish the draft before recording a result.')
  return { ...series, games: [...series.games.slice(0, -1), { ...game, winner }] }
}

export function open(series: SeriesState, blue: string, first: string): SeriesState {
  const game = current(series)
  if (!game.winner) throw new Error('Record the result first.')
  if (isOver(series)) throw new Error('The series is over.')
  return { ...series, games: [...series.games, { blue, first, actions: [], winner: null }] }
}

export function picksOf(game: GameState, team: string) {
  return game.actions.filter(a => a.kind === 'pick' && a.team === team).map(a => a.champion)
}

/** Bans a team made in earlier games of the series: Fearless resets bans, so teams repeat them. */
export function seriesBans(series: SeriesState, team: string, gameIndex = series.games.length - 1) {
  const out: Record<string, number> = {}
  for (const game of series.games.slice(0, gameIndex)) {
    for (const action of game.actions) if (action.kind === 'ban' && action.team === team) out[action.champion] = (out[action.champion] ?? 0) + 1
  }
  return out
}

/** The model's view of the slot about to be played. */
export function decision(series: SeriesState): DecisionState | null {
  const turn = nextTurn(series)
  if (!turn) return null
  const game = current(series)
  const enemy = otherTeam(series, turn.team)
  return {
    kind: turn.kind, index: game.actions.length, team: turn.team, enemy, number: series.games.length,
    unavailable: new Set(unavailable(series).keys()), ownPicks: picksOf(game, turn.team),
    enemyPicks: picksOf(game, enemy), seriesBans: seriesBans(series, turn.team),
  }
}

/** Replay a recorded series from the pack, stopping after `actions` actions of game `gameNumber`. */
export function fromShowcase(pack: Pack, gameNumber: number, actions: number): SeriesState {
  const show = pack.showcase
  if (!show) throw new Error('This pack has no showcase series.')
  const teams = [show.teams[0], show.teams[1]] as const
  const games: GameState[] = []
  for (const g of show.games.slice(0, gameNumber)) {
    const blue = Object.entries(g.sides).find(([, side]) => side === 'blue')?.[0] ?? teams[0]
    const isCurrent = g.number === gameNumber
    const draft = isCurrent ? g.draft.slice(0, actions) : g.draft
    games.push({
      blue, first: g.first,
      actions: draft.map(([team, kind, champion]) => ({ team, kind, champion })),
      winner: isCurrent ? null : g.winner,
    })
  }
  return { bestOf: show.bestOf, teams, games, replay: true }
}

/** Whether a series is a replay of the recorded showcase between the same two teams. */
export function isShowcase(pack: Pack, series: SeriesState) {
  const teams = pack.showcase?.teams ?? []
  return series.replay === true && teams.length === 2 && series.teams.every(t => teams.includes(t))
}

export function showcaseGame(pack: Pack, number: number): ShowcaseGame | undefined {
  return pack.showcase?.games.find(g => g.number === number)
}
