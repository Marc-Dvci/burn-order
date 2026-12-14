import ddragon from '../data/ddragon.json'
import { ROLES, type Pack, type PoolRow, type Role } from './pack'

/**
 * Teams beyond the GRID data: the league library (every team with ten or more stage games in the
 * year, from Leaguepedia scoreboards, CC BY-SA 3.0), teams a coach types in, and the coach's edits
 * to any team's pools. `augment` merges them into the pack, so the plan board, the forecast, the
 * draft and the Brief read every team the same way. Scouting reports stay GRID-only.
 */

export type LibraryPlayer = { name: string; games: number; pool: [string, number][] }
export type LibraryTeam = {
  id: string
  name: string
  league: string
  region: string
  games: number
  last: string
  players: Partial<Record<Role, LibraryPlayer>>
  /** Typed in by the coach rather than read from Leaguepedia. */
  custom?: true
  /** Loaded live from the wiki (src/core/wiki.ts), with pools as of `asOf`. */
  source?: 'Leaguepedia'
  asOf?: string
}
export type League = { id: string; region: string; teams: number }
export type Library = { asOf: string; days: number; source: string; leagues: League[]; teams: LibraryTeam[] }

/** A coach's change to one player's pool: champions added (practice picks) and dropped. */
export type PoolEdit = { add?: string[]; drop?: string[]; name?: string }
export type PoolEdits = Record<string, Partial<Record<Role, PoolEdit>>>

const everyChampion = new WeakMap<Pack, string[]>()

/**
 * Every champion a coach can enter: the forecast's champions (those seen in the GRID games) and
 * the rest of Data Dragon's list. The forecast gives the others no probability, but the draft,
 * the pools and the plan board take them like any other.
 */
export function allChampions(pack: Pack): readonly string[] {
  let list = everyChampion.get(pack)
  if (!list) {
    list = [...new Set([...pack.champions, ...Object.keys(ddragon.ids)])].sort((a, b) => a.localeCompare(b))
    everyChampion.set(pack, list)
  }
  return list
}

export const LIBRARY_URL = () => new URL('data/library.json', document.baseURI).href

/** A short, stable id for a typed team. */
export function customId(name: string, taken: Iterable<string> = []) {
  const base = `my:${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'team'}`
  const used = new Set(taken)
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}

/** An empty team for the editor: five roles, no champions. */
export function blankTeam(name: string, taken: Iterable<string> = []): LibraryTeam {
  const players: Partial<Record<Role, LibraryPlayer>> = {}
  for (const role of ROLES) players[role] = { name: '', games: 0, pool: [] }
  return { id: customId(name, taken), name, league: 'Your teams', region: '', games: 0, last: '', players, custom: true }
}

/** Apply one player's edit to a pool of [champion, stage games, solo-queue games] rows. */
export function editPool(pool: readonly PoolRow[], edit: PoolEdit | undefined): PoolRow[] {
  if (!edit) return [...pool]
  const drop = new Set(edit.drop ?? [])
  const out = pool.filter(([c]) => !drop.has(c))
  for (const c of edit.add ?? []) if (!drop.has(c) && !out.some(([x]) => x === c)) out.push([c, 0, 0])
  return out
}

/** Stage games in the year that make a champion proven; the boards count only proven champions unless a coach says otherwise. */
export const PROVEN = 2
/** A player with fewer proven champions than this (a rookie, a role swap) keeps the whole pool. */
const PROVEN_FLOOR = 3

/** The rows of a pool a coach would count on. The Python twin is `proven` in pipeline/pools.py. */
export function provenPool(pool: readonly PoolRow[], stage: number): PoolRow[] {
  const kept = pool.filter(([, n]) => n >= stage)
  return kept.length >= PROVEN_FLOOR ? kept : [...pool]
}

/**
 * The pack with extra teams and pool edits merged in, and every measured pool cut to the champions with
 * `stage` or more stage games. A pick the coach adds always counts, and so does a typed team's pool. GRID teams keep every field; a library or
 * typed team gets a roster, player pools (for the forecast's pool features and the plan board) and
 * a name. Nothing in the pack object passed in is changed.
 */
export function augment(pack: Pack, teams: readonly LibraryTeam[] = [], edits: PoolEdits = {}, stage = 1): Pack {
  if (!teams.length && !Object.keys(edits).length && stage <= 1) return pack
  const memory = {
    ...pack.memory,
    teams: { ...pack.memory.teams },
    rosters: { ...pack.memory.rosters },
    players: { ...pack.memory.players },
    regionOf: { ...pack.memory.regionOf },
  }
  const block = pack.plans ?? { source: { stage: '', soloq: '' }, pools: {}, habits: {} }
  const pools = { ...block.pools }
  for (const team of teams) {
    if (pack.memory.teams[team.id] && !team.custom) continue
    memory.teams[team.id] = { name: team.name, games: team.games, pick: {}, ban: {} }
    const roster: Partial<Record<Role, string>> = {}
    const out: NonNullable<Pack['plans']>['pools'][string] = {}
    for (const role of ROLES) {
      const p = team.players[role]
      if (!p) continue
      const id = `${team.id}:${role}`
      roster[role] = id
      // a typed team's champions have no stage games yet: count each once so the forecast's pool features see them
      memory.players[id] = { name: p.name || role, games: p.games, pool: Object.fromEntries(p.pool.map(([c, n]) => [c, team.custom ? Math.max(n, 1) : n])) }
      out[role] = { player: id, name: p.name || role, pool: p.pool.map(([c, n]) => [c, n, 0] as PoolRow) }
    }
    memory.rosters[team.id] = roster
    pools[team.id] = out
  }
  if (stage > 1) {
    const typed = new Set(teams.filter(t => t.custom).map(t => t.id))
    for (const team of Object.keys(pools)) {
      if (typed.has(team)) continue
      pools[team] = Object.fromEntries(Object.entries(pools[team]).map(([role, entry]) => [role, { ...entry!, pool: provenPool(entry!.pool, stage) }]))
    }
  }
  for (const [team, byRole] of Object.entries(edits)) {
    const current = pools[team]
    if (!current) continue
    const next = { ...current }
    for (const role of ROLES) {
      const edit = byRole[role]
      const entry = next[role]
      if (!edit || !entry) continue
      const pool = editPool(entry.pool, edit)
      next[role] = { ...entry, pool, name: edit.name || entry.name }
      const player = memory.players[entry.player]
      if (player) {
        const counts = { ...player.pool }
        const drop = new Set(edit.drop ?? [])
        for (const c of drop) delete counts[c]
        // as in editPool: a champion both added and dropped stays out
        for (const c of edit.add ?? []) if (!drop.has(c)) counts[c] = Math.max(counts[c] ?? 0, 1)
        memory.players[entry.player] = { ...player, name: edit.name || player.name, pool: counts }
      }
    }
    pools[team] = next
  }
  return { ...pack, memory, plans: { ...block, pools } }
}

/** Every team a coach can pick, GRID teams first, grouped by league. */
export type TeamOption = { id: string; name: string; league: string; grid: boolean; custom: boolean; games: number }

export function teamOptions(pack: Pack, library: Library | null, custom: readonly LibraryTeam[]): TeamOption[] {
  const out: TeamOption[] = []
  const seen = new Set<string>()
  for (const [id, s] of Object.entries(pack.scout)) {
    out.push({ id, name: s.name, league: `${s.region} · GRID`, grid: true, custom: false, games: s.record.games })
    seen.add(s.name.toLowerCase())
  }
  for (const t of custom) out.push({ id: t.id, name: t.name, league: 'Your teams', grid: false, custom: true, games: t.games })
  for (const t of library?.teams ?? []) {
    if (seen.has(t.name.toLowerCase())) continue
    out.push({ id: t.id, name: t.name, league: t.league, grid: false, custom: false, games: t.games })
  }
  return out
}
