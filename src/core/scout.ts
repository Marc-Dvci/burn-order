import { ROLES, type Pack, type Role, type TeamScout } from './pack'
import type { Unavailable } from './series'

export type Share = { hits: number; total: number; rate: number }

export const share = (hits: number, total: number): Share => ({ hits, total, rate: total ? hits / total : 0 })

/** Share of picks that were one of the player's five most-played champions, by game number. */
export function comfortCurve(table: Record<string, [number, number]>) {
  return [1, 2, 3, 4, 5].map(n => {
    const [hits, total] = table[String(n)] ?? [0, 0]
    return { game: n, ...share(hits, total) }
  })
}

/** The bans a team repeats most, with the number of games it had the chance to make them. */
export function repeatedBans(scout: TeamScout, limit = 8) {
  const games = scout.record.games
  return Object.entries(scout.bans)
    .map(([champion, t]) => ({ champion, ...t, games, rate: t.n / Math.max(games, 1) }))
    .sort((a, b) => b.n - a.n || b.first - a.first)
    .slice(0, limit)
}

export function repeatedPicks(scout: TeamScout, limit = 8) {
  const games = scout.record.games
  return Object.entries(scout.picks)
    .map(([champion, t]) => ({ champion, ...t, games, rate: t.n / Math.max(games, 1) }))
    .sort((a, b) => b.n - a.n || b.wins - a.wins)
    .slice(0, limit)
}

/** Champions whose share of a team's picks changes most between Game 1 and Games 3 to 5. */
export function fearlessShift(scout: TeamScout, limit = 6) {
  const g1 = scout.numbers.g1 ?? 0
  const g3 = scout.numbers.g3 ?? 0
  if (!g3) return { g1Games: g1, g3Games: g3, early: [], late: [] }
  const rows = Object.entries(scout.picks).map(([champion, t]) => ({
    champion, role: t.role, g1: share(t.g1, g1), g3: share(t.g3, g3),
  }))
  return {
    g1Games: g1,
    g3Games: g3,
    early: rows.filter(r => r.g1.hits >= 2 && r.g1.rate > r.g3.rate).sort((a, b) => (b.g1.rate - b.g3.rate) - (a.g1.rate - a.g3.rate)).slice(0, limit),
    late: rows.filter(r => r.g3.hits >= 2 && r.g3.rate > r.g1.rate).sort((a, b) => (b.g3.rate - b.g1.rate) - (a.g3.rate - a.g1.rate)).slice(0, limit),
  }
}

export type PoolEntry = { champion: string; games: number; wins: number; status: Unavailable | null }

/** A team's players by role, each with their season pool and what the series has taken from it. */
export function poolsInSeries(pack: Pack, team: string, gone: ReadonlyMap<string, Unavailable>, limit = 6) {
  const scout = pack.scout[team]
  if (!scout) return []
  const byRole = new Map<Role, [string, TeamScout['players'][string]]>()
  for (const [id, row] of Object.entries(scout.players)) {
    const existing = byRole.get(row.role)
    if (existing && existing[1].games >= row.games) continue
    byRole.set(row.role, [id, row])
  }
  return ROLES.flatMap(role => {
    const rosterId = pack.memory.rosters[team]?.[role]
    const selected = rosterId && scout.players[rosterId] ? [rosterId, scout.players[rosterId]] as const : byRole.get(role)
    if (!selected) return []
    const [id, row] = selected
    const pool = row.pool.map(([champion, games, wins]) => ({ champion, games, wins, status: gone.get(champion) ?? null }))
    const provenPool = pool.filter(p => p.games >= 2)
    return [{
      role, id, name: pack.memory.players[id]?.name ?? id, games: row.games, pool: pool.slice(0, limit),
      proven: provenPool.length, left: provenPool.filter(p => !p.status).length,
    }]
  })
}

/** Lane names a coach uses. */
export const ROLE_LABEL: Record<Role, string> = { top: 'Top', jungle: 'Jungle', mid: 'Mid', bot: 'Bot', support: 'Support' }

export const percent = (value: number, digits = 0) => `${(value * 100).toFixed(digits)}%`

/** 2026-05-23 as "23 May 2026", with the month cut to three letters. */
export const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('Sept', 'Sep')

/** 2026-05-23 as "23 May 2026". */
export const longDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
