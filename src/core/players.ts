import { inputsFor } from './board'
import type { Constraint } from './constraints'
import { PROVEN } from './library'
import { ROLES, type Pack, type Role } from './pack'
import { burned, type SeriesState } from './series'

/**
 * Whose champion pool runs dry. Fearless removes champions from everyone, but it empties one player at a
 * time: by Game 5 half the teams have an established player on three proven champions or fewer, so one ban phase can
 * leave that player with nothing proven (docs/dry-pools.json).
 */

/** A champion a player has shown: stage games in the year, or a pick the coach added (`stage` 0). */
export type Shown = { champion: string; stage: number }
export type PlayerGame = {
  game: number
  /** Proven champions the player can still pick when this game's draft is at the slot shown, most played first. */
  left: Shown[]
  /** Already picked this game, so no ban can touch it. */
  picked: string | null
}
export type PlayerRow = {
  role: Role
  name: string
  /** Proven champions before the series. */
  proven: Shown[]
  /** Which game burned each of them, so far. */
  gone: { champion: string; game: number }[]
  games: PlayerGame[]
  /** Enough stage history that running dry means something: the study's rule (ESTABLISHED). */
  established: boolean
}

/**
 * From docs/dry-pools.json (`python -m pipeline.dry_pools`): how many points more often the other team wins an even
 * game when a player this thin ends up off the proven champions, and in how many team-games it was measured. A unit
 * test holds these to the file.
 */
export const OFF_PROVEN = { points: 5.3, interval: [0.5, 10.2], teamGames: 1623 }

/** One ban phase: the bans a team makes before the first pick. */
export const BAN_PHASE = 3
/**
 * A player with less stage history than this in the role before the series (a rookie, a role swap) is never called
 * dry: the rule pipeline/dry_pools.py measured, 15 stage games and five champions with two or more of them. A team the
 * coach typed in has no stage counts, so its players need five champions in the pool.
 */
export const ESTABLISHED = { games: 15, proven: 5 }

/** A team's five players with the proven champions each still has, game by game. */
export function playersOver(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[] = [], stage = PROVEN): PlayerRow[] {
  const block = pack.plans?.pools[team] ?? {}
  const gone = burned(series)
  const inputs = Array.from({ length: series.bestOf }, (_, i) => inputsFor(pack, series, team, i, constraints))
  return ROLES.flatMap((role): PlayerRow[] => {
    const entry = block[role]
    if (!entry) return []
    const added = new Set(constraints.flatMap(c => (c.kind === 'add' && c.role === role ? c.champions : [])))
    const rows = new Map(entry.pool.map(([champion, n, soloq]) => [champion, { champion, stage: n, counts: n >= stage || (n === 0 && soloq === 0) }]))
    for (const champion of added) if (!rows.has(champion)) rows.set(champion, { champion, stage: 0, counts: true })
    const shown = (champion: string): Shown | null => { const r = rows.get(champion); return r?.counts ? { champion, stage: r.stage } : null }
    const order = (a: Shown, b: Shown) => b.stage - a.stage || a.champion.localeCompare(b.champion)
    const proven = [...rows.values()].filter(r => r.counts).map(({ champion, stage: n }) => ({ champion, stage: n })).sort(order)
    const typed = entry.pool.every(([, n, soloq]) => n === 0 && soloq === 0)
    const stageGames = entry.pool.reduce((sum, [, n]) => sum + n, 0)
    const established = typed ? proven.length >= ESTABLISHED.proven : stageGames >= ESTABLISHED.games && entry.pool.filter(([, n]) => n >= PROVEN).length >= ESTABLISHED.proven
    return [{
      role, name: entry.name, proven, established,
      gone: proven.flatMap(p => (gone.has(p.champion) ? [{ champion: p.champion, game: gone.get(p.champion)! }] : [])),
      games: inputs.map((inp, i) => {
        const list = inp.candidates[role] ?? []
        const picked = list.length === 1 && inp.locked.includes(list[0]) ? list[0] : null
        return { game: i + 1, picked, left: picked ? [] : list.flatMap(c => { const s = shown(c); return s ? [s] : [] }).sort(order) }
      }),
    }]
  })
}

export type DryPlayer = { role: Role; name: string; champions: Shown[] }

/**
 * The other team's player one ban phase can leave with nothing proven in the game being drafted: the
 * established player with the fewest proven champions left, when the bans at hand cover them all.
 */
export function dryPlayer(rows: readonly PlayerRow[], game: number, bans: number): DryPlayer | null {
  const thin = rows.flatMap(row => {
    const now = row.games[game - 1]
    return now && !now.picked && row.established && now.left.length > 0 && now.left.length <= Math.min(bans, BAN_PHASE) ? [{ row, left: now.left }] : []
  }).sort((a, b) => a.left.length - b.left.length || b.row.proven.length - a.row.proven.length)[0]
  return thin ? { role: thin.row.role, name: thin.row.name, champions: thin.left } : null
}
