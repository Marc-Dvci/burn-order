import { isFearless, type Drafts } from './drafts'
import { PROVEN } from './library'
import { ROLES, type Role } from './pack'
import { BAN_PHASE, ESTABLISHED } from './players'

/** A draft that started with an established player one ban phase from empty (the rule of pipeline/dry_pools.py). */
export type Opening = {
  match: string; game: number
  /** The day of the series' first game. */
  day: string
  page: string
  /** Whose player it is, and the team across. */
  team: string; other: string
  role: Role; player: string
  /** The proven champions the player had left. */
  champions: string[]
  /** The ones of those the other team banned, and the ones it picked itself. */
  taken: string[]
  spent: string[]
  /** What the player ended up on. */
  picked: string
  otherWon: boolean
}

export const OPENINGS_SINCE = '2025-07-01'

const SIDES = ['blue', 'red'] as const
type History = { day: number; role: Role; champion: number }[]
const histories = new WeakMap<Drafts, Map<string, History>>()

/** Index a player's games once, retaining the role they played in each of them. */
function historyOf(drafts: Drafts, key: string): History {
  let index = histories.get(drafts)
  if (!index) { index = new Map(); histories.set(drafts, index) }
  const held = index.get(key)
  if (held) return held
  const history: History = []
  const { day } = drafts.columns
  const picks: number[] = []
  for (const g of drafts.gamesOfPlayer(key)) for (const side of SIDES) {
    for (let r = 0; r < ROLES.length; r++) if (drafts.playerKeyAt(g, side, ROLES[r]) === key) {
      history.push({ day: day[g], role: ROLES[r], champion: drafts.byRole(g, side, picks)[r] })
    }
  }
  index.set(key, history)
  return history
}

/** A player's established pool in the role on the first day of the series. */
function provenBefore(drafts: Drafts, key: string, role: Role, day: number): number[] | null {
  const counts = new Map<number, number>()
  let games = 0
  for (const row of historyOf(drafts, key)) {
    if (row.day >= day) break
    if (row.day < day - 365 || row.role !== role) continue
    games++
    counts.set(row.champion, (counts.get(row.champion) ?? 0) + 1)
  }
  if (games < ESTABLISHED.games) return null
  const proven = [...counts].filter(([, n]) => n >= PROVEN).map(([champion]) => champion)
  return proven.length >= ESTABLISHED.proven ? proven : null
}

/** One complete hard Fearless series, with each player's year counted once. */
export function openingsIn(drafts: Drafts, games: readonly number[]): Opening[] {
  if (!isFearless(drafts, games)) return []
  return openingsForFearless(drafts, games)
}

function openingsForFearless(drafts: Drafts, games: readonly number[]): Opening[] {
  const day = drafts.dayOf(games[0])
  const dayNumber = drafts.columns.day[games[0]]
  const known = new Map<string, Map<Role, number[] | null>>()
  const burned = new Set<number>()
  const out: Opening[] = []
  for (const g of games) {
    const picks = SIDES.map(side => drafts.byRole(g, side))
    for (let s = 0; s < SIDES.length; s++) {
      const side = SIDES[s]
      const other = SIDES[1 - s]
      let established = 0
      let thinnest: { role: Role; left: number[]; player: string; picked: number } | null = null
      for (let r = 0; r < ROLES.length; r++) {
        const role = ROLES[r]
        const key = drafts.playerKeyAt(g, side, role)
        let roles = known.get(key)
        if (!roles) { roles = new Map(); known.set(key, roles) }
        if (!roles.has(role)) roles.set(role, provenBefore(drafts, key, role, dayNumber))
        const proven = roles.get(role)
        if (!proven) continue
        established++
        const left = proven.filter(c => !burned.has(c))
        if (!thinnest || left.length < thinnest.left.length || (left.length === thinnest.left.length && role < thinnest.role)) {
          thinnest = { role, left, player: drafts.playerAt(g, side, role).split(' (')[0].trim(), picked: picks[s][r] }
        }
      }
      if (established < 4 || !thinnest || thinnest.left.length > BAN_PHASE) continue
      const bans = new Set(drafts.bansOf(g, other))
      const theirs = new Set(picks[1 - s])
      const champions = thinnest.left.map(c => drafts.champions[c]).sort()
      const taken = thinnest.left.filter(c => bans.has(c)).map(c => drafts.champions[c]).sort()
      const spent = thinnest.left.filter(c => theirs.has(c)).map(c => drafts.champions[c]).sort()
      out.push({
        match: drafts.match(g), game: drafts.number(g), day, page: drafts.page(g),
        team: drafts.team(g, side), other: drafts.team(g, other), role: thinnest.role,
        player: thinnest.player, champions, taken, spent, picked: drafts.champions[thinnest.picked],
        otherWon: drafts.blueWon(g) === (other === 'blue'),
      })
    }
    for (const side of picks) for (const c of side) burned.add(c)
  }
  return out
}

/** A team's hard Fearless series, newest first. */
export function openingsOf(drafts: Drafts, team: string, since = OPENINGS_SINCE): { own: Opening[]; faced: Opening[]; series: number } {
  const seen = new Set<string>()
  const series: (readonly number[])[] = []
  for (const g of drafts.gamesOf(team)) {
    const match = drafts.match(g)
    if (seen.has(match)) continue
    seen.add(match)
    const games = drafts.gamesOfMatch(match)
    if (drafts.dayOf(games[0]) >= since && isFearless(drafts, games)) series.push(games)
  }
  const { day } = drafts.columns
  series.sort((a, b) => day[b[0]] - day[a[0]] || b[0] - a[0])
  const own: Opening[] = []
  const faced: Opening[] = []
  for (const games of series) for (const opening of openingsForFearless(drafts, games)) {
    if (opening.team === team) own.push(opening)
    else if (opening.other === team) faced.push(opening)
  }
  return { own, faced, series: series.length }
}

/** Every opening, in series order from oldest to newest. */
export function allOpenings(drafts: Drafts, since = OPENINGS_SINCE): Opening[] {
  const seen = new Set<string>()
  const series: (readonly number[])[] = []
  for (let g = 0; g < drafts.size; g++) {
    const match = drafts.match(g)
    if (seen.has(match)) continue
    seen.add(match)
    const games = drafts.gamesOfMatch(match)
    if (drafts.dayOf(games[0]) >= since && isFearless(drafts, games)) series.push(games)
  }
  const { day } = drafts.columns
  series.sort((a, b) => day[a[0]] - day[b[0]] || a[0] - b[0])
  return series.flatMap(games => openingsForFearless(drafts, games))
}

/** The other team banned or picked every champion the player had left (an empty pool counts). */
export function closed(o: Opening): boolean {
  return o.champions.every(c => o.taken.includes(c) || o.spent.includes(c))
}