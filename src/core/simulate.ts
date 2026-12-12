import { modelOf } from './forecast'
import type { Pack } from './pack'
import { current, isOver, open, ORDER, otherTeam, picksOf, record, seriesBans, turnOf, unavailable, wins, type SeriesState } from './series'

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
  /** For each team and later game, the bans each plan needs at its start in the middle finish (0 closed, 6 more than five). */
  typical?: Record<string, Record<number, Record<string, number>>>
  /** For each team and later game, the champions each role can still count on at its start in the middle finish. */
  typicalLeft?: Record<string, Record<number, Record<string, number>>>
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

/** What a batch of simulated finishes counted; batches add up, so workers can share the work. */
export type Tally = {
  rollouts: number
  thisGame: Record<string, Record<string, number>>
  laterGames: Record<string, Record<string, number>>
  reach: Record<number, number>
  seriesWins: Record<string, number>
}

const add = (into: Record<string, number>, from: Record<string, number>) => { for (const [k, n] of Object.entries(from)) into[k] = (into[k] ?? 0) + n }

/** Add batches up. */
export function combine(tallies: readonly Tally[]): Tally {
  const out: Tally = { rollouts: 0, thisGame: {}, laterGames: {}, reach: {}, seriesWins: {} }
  for (const t of tallies) {
    out.rollouts += t.rollouts
    for (const team of Object.keys(t.thisGame)) {
      add(out.thisGame[team] ??= {}, t.thisGame[team])
      add(out.laterGames[team] ??= {}, t.laterGames[team])
    }
    add(out.reach, t.reach)
    add(out.seriesWins, t.seriesWins)
  }
  return out
}

/** Counts as shares of the finishes. */
export function shares(tally: Tally): Outlook {
  const over = (row: Record<string, number>) => Object.fromEntries(Object.entries(row).map(([k, n]) => [k, n / tally.rollouts]))
  return {
    rollouts: tally.rollouts,
    thisGame: Object.fromEntries(Object.entries(tally.thisGame).map(([t, row]) => [t, over(row)])),
    laterGames: Object.fromEntries(Object.entries(tally.laterGames).map(([t, row]) => [t, over(row)])),
    reach: over(tally.reach),
    seriesWins: over(tally.seriesWins),
  }
}

/**
 * The chance each later game is played and each team wins the series, exactly. A game's winner depends only on team
 * strength and side, never on the draft, so these need no sampling: every ban or pick leaves them where they were.
 */
export function fate(pack: Pack, start: SeriesState): { reach: Record<number, number>; seriesWins: Record<string, number> } {
  const [a, b] = start.teams
  const reach: Record<number, number> = {}
  const seriesWins: Record<string, number> = { [a]: 0, [b]: 0 }
  const totalWeight = NEXT_GAME_SETUPS.reduce((sum, s) => sum + s.weight, 0)
  const won = (score: Record<string, number>) => start.teams.find(t => score[t] > start.bestOf / 2)
  const after = (score: Record<string, number>, number: number, winner: string, p: number) => {
    const done = won(score)
    if (done) { seriesWins[done] += p; return }
    const loser = winner === a ? b : a
    reach[number + 1] = (reach[number + 1] ?? 0) + p
    for (const s of NEXT_GAME_SETUPS) playGame(score, number + 1, s.loserSide === 'blue' ? loser : winner, (p * s.weight) / totalWeight)
  }
  const playGame = (score: Record<string, number>, number: number, blue: string, p: number) => {
    const red = blue === a ? b : a
    const q = blueWins(pack, blue, red)
    for (const [winner, w] of [[blue, q], [red, 1 - q]] as const) after({ ...score, [winner]: score[winner] + 1 }, number, winner, p * w)
  }
  const score = wins(start)
  const game = current(start)
  if (isOver(start)) seriesWins[won(score)!] = 1
  else if (game.winner) after(score, start.games.length, game.winner, 1)
  else playGame(score, start.games.length, game.blue, 1)
  return { reach, seriesWins }
}

/** Play the rest of the series many times with the forecast for both teams, and count. */
export function play(pack: Pack, start: SeriesState, rollouts = 400, seed = 7, onGame?: (series: SeriesState) => void): Tally {
  const random = rng(seed)
  const model = modelOf(pack)
  const n = model.champions.length
  const startGames = start.games.length
  const [a, b] = start.teams
  const out: Tally = { rollouts, thisGame: { [a]: {}, [b]: {} }, laterGames: { [a]: {}, [b]: {} }, reach: {}, seriesWins: { [a]: 0, [b]: 0 } }
  const totalWeight = NEXT_GAME_SETUPS.reduce((sum, s) => sum + s.weight, 0)
  const p = new Float64Array(n)
  for (let r = 0; r < rollouts; r++) {
    let series = start
    const seenNow: Record<string, Set<string>> = { [a]: new Set(), [b]: new Set() }
    const seenLater: Record<string, Set<string>> = { [a]: new Set(), [b]: new Set() }
    while (!isOver(series)) {
      const game = current(series)
      if (!game.winner) {
        // the rest of this draft on flat arrays; the series is put back together when it is complete
        const blocked = new Uint8Array(n)
        for (const champion of unavailable(series).keys()) { const i = model.index.get(champion); if (i !== undefined) blocked[i] = 1 }
        const side = Object.fromEntries(start.teams.map(team => {
          const names = picksOf(game, team)
          let taken = new Float64Array(32)
          taken[0] = 1
          for (const c of names) taken = model.assign(taken, c) as Float64Array<ArrayBuffer>
          const bans = new Float64Array(n)
          for (const [c, times] of Object.entries(seriesBans(series, team))) { const i = model.index.get(c); if (i !== undefined) bans[i] = times }
          return [team, { picks: names.map(c => model.index.get(c) ?? -1).filter(i => i >= 0), taken, open: model.openFrom(taken), bans }]
        }))
        const actions = [...game.actions]
        for (let index = actions.length; index < ORDER.length; index++) {
          const turn = turnOf(series, game, index)!
          const enemy = otherTeam(series, turn.team)
          model.chances({ kind: turn.kind, index, number: series.games.length, team: turn.team, enemy }, blocked, side[turn.team], side[enemy], side[turn.team].bans, p)
          const u = random()
          let acc = 0, choice = -1
          for (let i = 0; i < n; i++) {
            if (blocked[i]) continue
            acc += p[i]
            choice = i
            if (u < acc) break
          }
          const champion = model.champions[choice]
          blocked[choice] = 1
          actions.push({ ...turn, champion })
          if (turn.kind === 'pick') {
            const us = side[turn.team]
            us.picks.push(choice)
            us.taken = model.assign(us.taken, champion) as Float64Array<ArrayBuffer>
            us.open = model.openFrom(us.taken)
            ;(series.games.length === startGames ? seenNow : seenLater)[turn.team].add(champion)
          }
        }
        series = { ...series, games: [...series.games.slice(0, -1), { ...game, actions }] }
        const red = otherTeam(series, game.blue)
        series = record(series, random() < blueWins(pack, game.blue, red) ? game.blue : red)
        continue
      }
      const loser = otherTeam(series, game.winner)
      let u = random() * totalWeight
      const setup = NEXT_GAME_SETUPS.find(s => (u -= s.weight) < 0) ?? NEXT_GAME_SETUPS[0]
      const winner = game.winner
      series = open(series, setup.loserSide === 'blue' ? loser : winner, setup.loserFirst ? loser : winner)
      out.reach[series.games.length] = (out.reach[series.games.length] ?? 0) + 1
      onGame?.(series)
    }
    const finalWins = wins(series)
    for (const team of start.teams) {
      if (finalWins[team] > series.bestOf / 2) out.seriesWins[team]++
      for (const c of seenNow[team]) out.thisGame[team][c] = (out.thisGame[team][c] ?? 0) + 1
      for (const c of seenLater[team]) out.laterGames[team][c] = (out.laterGames[team][c] ?? 0) + 1
    }
  }
  // the series score and the games it reaches are exact, as counts out of this batch's rollouts so batches still add up
  const exact = fate(pack, start)
  out.reach = Object.fromEntries(Object.entries(exact.reach).map(([g, p]) => [g, p * rollouts]))
  out.seriesWins = Object.fromEntries(Object.entries(exact.seriesWins).map(([t, p]) => [t, p * rollouts]))
  return out
}

/** One batch, as shares. */
export const simulate = (pack: Pack, start: SeriesState, rollouts = 400, seed = 7, onGame?: (series: SeriesState) => void): Outlook =>
  shares(play(pack, start, rollouts, seed, onGame))
