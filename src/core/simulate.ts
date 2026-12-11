import { modelOf } from './forecast'
import type { Pack } from './pack'
import { act, current, decision, isOver, open, otherTeam, record, wins, type SeriesState } from './series'

/** How the next game is set up after a loss, from 247 game changes in 2026 GRID series. */
export const NEXT_GAME_SETUPS = [
  { loserSide: 'red', loserFirst: true, weight: 111 },
  { loserSide: 'red', loserFirst: false, weight: 82 },
  { loserSide: 'blue', loserFirst: true, weight: 32 },
  { loserSide: 'blue', loserFirst: false, weight: 22 },
] as const

export type Outlook = {
  rollouts: number
  /** Share of rollouts in which each team picks each champion later in the current game. */
  thisGame: Record<string, Record<string, number>>
  /** Share of rollouts in which each team picks each champion in any later game of the series. */
  laterGames: Record<string, Record<string, number>>
  /** Share of rollouts that reach each game number. */
  reach: Record<number, number>
  /** Share of rollouts each team wins the series. */
  seriesWins: Record<string, number>
  /** For each team and later game, the share of rollouts reaching that game in which each plan still needs three bans or more to close at its start. */
  plansDeep?: Record<string, Record<number, Record<string, number>>>
  /** For each team and later game, the share of rollouts reaching that game in which the team had picked each champion in a game after the current one's start. */
  burnsBefore?: Record<string, Record<number, Record<string, number>>>
}

/** Chance that the blue-side team wins a game, from Elo ratings and the fitted side and strength model. */
export function blueWins(pack: Pack, blue: string, red: string) {
  const elo = pack.strength?.elo ?? {}
  const expected = 1 / (1 + 10 ** (((elo[red] ?? 1500) - (elo[blue] ?? 1500)) / 400))
  const { a, b } = pack.strength?.blue ?? { a: 0, b: 1 }
  return 1 / (1 + Math.exp(-(a + b * Math.log(expected / (1 - expected)))))
}

/** A small seeded generator (mulberry32) so a simulation always gives the same answer. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function draw(p: readonly number[], u: number) {
  let acc = 0
  for (let i = 0; i < p.length; i++) {
    acc += p[i]
    if (u < acc) return i
  }
  return p.length - 1
}

/** Play the rest of the series many times with the forecast for both teams. */
export function simulate(pack: Pack, start: SeriesState, rollouts = 400, seed = 7, onGame?: (series: SeriesState) => void): Outlook {
  const random = rng(seed)
  const model = modelOf(pack)
  const startGames = start.games.length
  const thisGame: Outlook['thisGame'] = { [start.teams[0]]: {}, [start.teams[1]]: {} }
  const laterGames: Outlook['laterGames'] = { [start.teams[0]]: {}, [start.teams[1]]: {} }
  const reach: Record<number, number> = {}
  const seriesWins: Record<string, number> = { [start.teams[0]]: 0, [start.teams[1]]: 0 }
  const totalWeight = NEXT_GAME_SETUPS.reduce((sum, s) => sum + s.weight, 0)
  for (let r = 0; r < rollouts; r++) {
    let series = start
    const seenNow: Record<string, Set<string>> = { [start.teams[0]]: new Set(), [start.teams[1]]: new Set() }
    const seenLater: Record<string, Set<string>> = { [start.teams[0]]: new Set(), [start.teams[1]]: new Set() }
    while (!isOver(series)) {
      const game = current(series)
      if (!game.winner) {
        const state = decision(series)
        if (!state) {
          const red = otherTeam(series, game.blue)
          series = record(series, random() < blueWins(pack, game.blue, red) ? game.blue : red)
          continue
        }
        const { candidates, p } = model.probabilities(state)
        const champion = model.champions[candidates[draw(p, random())]]
        series = act(series, champion)
        if (state.kind === 'pick') (series.games.length === startGames ? seenNow : seenLater)[state.team].add(champion)
        continue
      }
      const loser = otherTeam(series, game.winner)
      let u = random() * totalWeight
      const setup = NEXT_GAME_SETUPS.find(s => (u -= s.weight) < 0) ?? NEXT_GAME_SETUPS[0]
      const winner = game.winner
      series = open(series, setup.loserSide === 'blue' ? loser : winner, setup.loserFirst ? loser : winner)
      reach[series.games.length] = (reach[series.games.length] ?? 0) + 1
      onGame?.(series)
    }
    const finalWins = wins(series)
    for (const team of start.teams) if (finalWins[team] > series.bestOf / 2) seriesWins[team]++
    for (const team of start.teams) {
      for (const c of seenNow[team]) thisGame[team][c] = (thisGame[team][c] ?? 0) + 1
      for (const c of seenLater[team]) laterGames[team][c] = (laterGames[team][c] ?? 0) + 1
    }
  }
  for (const table of [thisGame, laterGames]) {
    for (const team of Object.keys(table)) for (const c of Object.keys(table[team])) table[team][c] /= rollouts
  }
  for (const n of Object.keys(reach)) reach[Number(n)] /= rollouts
  for (const team of start.teams) seriesWins[team] /= rollouts
  return { rollouts, thisGame, laterGames, reach, seriesWins }
}
