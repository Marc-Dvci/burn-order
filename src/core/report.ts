import type { LibraryTeam } from './library'
import { NONE, playerKey, type Drafts } from './drafts'
import { ROLES, type BanTally, type PickTally, type Role, type TeamScout } from './pack'

/**
 * A team's scouting report from every pro draft on record, as of any day: what it bans and picks again and again, how
 * that changes in Games 3 to 5, and who plays what. The same tallies `scout_team` (pipeline/pack.py) makes from GRID's
 * games, over the past year of every league; the first fifteen minutes come only with GRID's positions.
 */

/** Days of stage games behind a report and behind a pool, as in the league library. */
export const POOL_DAYS = 365
/** A pick is a comfort pick when it is one of the player's five most played before the series. */
const COMFORT = 5

type Tally = PickTally & { roles: Partial<Record<Role, number>> }

/** The report, or null for a team with no game in the year before the day. */
export function scoutOf(drafts: Drafts, team: string, day: string, lineup?: Pick<LibraryTeam, 'id' | 'players'>): TeamScout | null {
  const end = drafts.before(day)
  const start = drafts.dayNumber(day) - POOL_DAYS
  const { day: days } = drafts.columns
  const games = drafts.gamesOf(team).filter(g => g < end && days[g] >= start)
  if (!games.length) return null
  const names = drafts.champions
  const record: TeamScout['record'] = { games: 0, wins: 0, blue: [0, 0], red: [0, 0] }
  const numbers: TeamScout['numbers'] = {}
  const bans: Record<string, BanTally> = {}
  const picks: Record<string, Tally> = {}
  const comfort: Record<string, [number, number]> = {}
  const players = new Map<string, { link: string; role: Partial<Record<Role, number>>; pool: Map<string, [number, number]>; last: number }>()
  let opened = 0
  let standard = 0
  for (const g of games) {
    const side = drafts.sideOf(g, team)
    const won = drafts.blueWon(g) === (side === 'blue')
    const number = drafts.number(g)
    const bucket = number === 1 ? 'g1' : number >= 3 ? 'g3' : 'g2'
    const ordered = drafts.ordered(g)
    const opening = ordered && drafts.blueFirst(g) === (side === 'blue')
    numbers[bucket] = (numbers[bucket] ?? 0) + 1
    record.games++
    record.wins += Number(won)
    record[side][0]++
    record[side][1] += Number(won)
    standard += Number(ordered)
    opened += Number(opening)
    drafts.bansOf(g, side).forEach((c, i) => {
      if (c === NONE) return
      const t = bans[names[c]] ??= { n: 0, phase1: 0, first: 0, g1: 0, g3: 0 }
      t.n++
      if (ordered && i < 3) t.phase1++
      if (ordered && i === 0) t.first++
      if (bucket !== 'g2') t[bucket]++
    })
    const champions = drafts.byRole(g, side, [])
    const first = opening ? drafts.actions(g).find(([kind]) => kind === 'pick')![2] : -1
    champions.forEach((c, r) => {
      const role = ROLES[r]
      const t = picks[names[c]] ??= { n: 0, wins: 0, g1: 0, g3: 0, first: 0, role: null, roles: {} }
      t.n++
      t.wins += Number(won)
      t.first += Number(c === first)
      if (bucket !== 'g2') t[bucket]++
      t.roles[role] = (t.roles[role] ?? 0) + 1
      const key = drafts.playerKeyAt(g, side, role)
      const p = players.get(key) ?? { link: drafts.playerAt(g, side, role), role: {}, pool: new Map<string, [number, number]>(), last: g }
      players.set(key, p)
      p.role[role] = (p.role[role] ?? 0) + 1
      p.last = g
      const row = p.pool.get(names[c]) ?? [0, 0]
      p.pool.set(names[c], [row[0] + 1, row[1] + Number(won)])
    })
  }
  // the share of comfort picks, by game number, against what each player had played before the series
  const before = new Map<string, Set<string>>()
  for (const g of games) {
    const side = drafts.sideOf(g, team)
    const opener = drafts.gamesOfMatch(drafts.match(g))[0]
    const champions = drafts.byRole(g, side, [])
    const n = String(Math.min(drafts.number(g), 5))
    ROLES.forEach((role, r) => {
      const key = drafts.playerKeyAt(g, side, role)
      const at = `${key}|${opener}`
      let known = before.get(at)
      if (!known) before.set(at, known = favourites(drafts, key, opener))
      if (!known.size) return
      const held = comfort[n] ??= [0, 0]
      held[0] += Number(known.has(names[champions[r]]))
      held[1]++
    })
  }
  const mostly = (counts: Partial<Record<Role, number>>) => ROLES.reduce<Role>((a, b) => ((counts[b] ?? 0) > (counts[a] ?? 0) ? b : a), 'top')
  const top = <T extends { n: number }>(table: Record<string, T>, limit: number) =>
    Object.fromEntries(Object.entries(table).sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).slice(0, limit))
  // a player of the line-up keeps the id the rest of the app uses; a substitute or a former player gets one of their own
  const idOf = (key: string) => {
    const role = lineup && ROLES.find(r => lineup.players[r] && playerKey(lineup.players[r]!.name) === key)
    return role ? `${lineup.id}:${role}` : `past:${key}`
  }
  return {
    name: team.split(' (')[0], region: drafts.homeOf(games)[0], record, numbers, firstPickOpportunities: opened, banOpportunities: standard,
    bans: top(bans, 24),
    picks: Object.fromEntries(Object.entries(top(picks, 40)).map(([c, { roles, ...t }]) => [c, { ...t, role: mostly(roles) }])),
    players: Object.fromEntries([...players].map(([key, p]) => [idOf(key), {
      name: p.link.split(' (')[0], role: mostly(p.role), games: [...p.pool.values()].reduce((sum, [n]) => sum + n, 0),
      pool: [...p.pool].sort((a, b) => b[1][0] - a[1][0] || (a[0] < b[0] ? -1 : 1)).map(([c, [n, w]]) => [c, n, w] as [string, number, number]),
    }])),
    comfortByGame: comfort,
    days: POOL_DAYS,
  }
}

/** A player's five most played champions in the year before a series' first day, once they have played ten games. */
function favourites(drafts: Drafts, key: string, before: number): Set<string> {
  const { day } = drafts.columns
  const tally = new Map<number, number>()
  let total = 0
  for (const g of drafts.gamesOfPlayer(key)) {
    if (day[g] >= day[before]) break
    if (day[g] < day[before] - POOL_DAYS) continue
    for (const side of ['blue', 'red'] as const) ROLES.forEach((role, r) => {
      if (drafts.playerKeyAt(g, side, role) !== key) return
      const c = drafts.byRole(g, side, [])[r]
      tally.set(c, (tally.get(c) ?? 0) + 1)
      total++
    })
  }
  if (total < 10) return new Set()
  return new Set([...tally].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, COMFORT).map(([c]) => drafts.champions[c]))
}
