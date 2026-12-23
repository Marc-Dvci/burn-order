import type { Drafts } from './drafts'
import { ROLES, type Role } from './pack'

export type PairId = 'bottom' | 'river'
export const PAIRS: Record<PairId, [Role, Role]> = { bottom: ['bot', 'support'], river: ['jungle', 'mid'] }
export type Pair = { a: string; b: string; games: number; left: number; right: number; lift: number; bonus: number }
export type Matchup = { against: string; games: number; wins: number; bonus: number }

// Only observations strictly before the match. Two team compositions per game.
// Numeric indices keep the historical pass out of the interaction path.
export function countPartners(drafts: Drafts, day: string) {
  const end = drafts.before(day)
  const from = drafts.dayNumber(day) - 365
  const days = drafts.columns.day
  let start = end
  while (start && days[start - 1] >= from) start--
  const size = drafts.champions.length
  const ids = new Map(drafts.champions.map((c, i) => [c, i]))
  const total = (end - start) * 2
  const table = () => new Uint32Array(size * size)
  const together = { bottom: table(), river: table() }
  const appearances = ROLES.map(() => new Uint32Array(size))
  const against = ROLES.map(table)
  const wins = ROLES.map(table)
  const blue: number[] = [], red: number[] = []
  function count(team: number[], opponent: number[], won: boolean) {
    together.bottom[team[3] * size + team[4]]++
    together.river[team[1] * size + team[2]]++
    for (let r = 0; r < 5; r++) {
      const index = team[r] * size + opponent[r]
      appearances[r][team[r]]++
      against[r][index]++
      if (won) wins[r][index]++
    }
  }
  for (let g = start; g < end; g++) {
    drafts.byRole(g, 'blue', blue)
    drafts.byRole(g, 'red', red)
    count(blue, red, drafts.blueWon(g))
    count(red, blue, !drafts.blueWon(g))
  }
  function pair(id: PairId, a: string, b: string): Pair | null {
    const i = ids.get(a), j = ids.get(b)
    if (i === undefined || j === undefined || !total) return null
    const games = together[id][i * size + j]
    if (!games) return null
    const [x, y] = PAIRS[id]
    const left = appearances[ROLES.indexOf(x)][i], right = appearances[ROLES.indexOf(y)][j]
    // Shrink toward independence. A frequent support alone doesn't earn a bonus.
    const lift = (games + 12) / (left * right / total + 12)
    const bonus = games < 10 ? 0 : Math.min(2.6, Math.max(0, Math.log2(lift)) * Math.min(1, games / 50) * (id === 'bottom' ? 1.65 : 1))
    return { a, b, games, left, right, lift, bonus }
  }
  function matchup(role: Role, champion: string, enemy: string): Matchup | null {
    const i = ids.get(champion), j = ids.get(enemy)
    if (i === undefined || j === undefined) return null
    const r = ROLES.indexOf(role), k = i * size + j
    const games = against[r][k], won = wins[r][k]
    if (games < 15) return null
    return { against: enemy, games, wins: won, bonus: Math.max(-0.45, Math.min(0.45, 4 * (won - games / 2) / (games + 60))) }
  }
  return { day, total, pair, matchup }
}

export type Partners = ReturnType<typeof countPartners>
const cache = new WeakMap<Drafts, Partners>()
export function partnersBefore(drafts: Drafts | null, asOf: string) {
  if (!drafts || !asOf) return null
  const day = asOf < drafts.asOf ? asOf : drafts.asOf
  const hit = cache.get(drafts)
  if (hit?.day === day) return hit
  const data = countPartners(drafts, day)
  cache.set(drafts, data)
  return data
}
