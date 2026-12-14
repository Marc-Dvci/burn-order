import ddragon from '../data/ddragon.json'
import { onBasis, type Basis } from './asof'
import { playerKey, type Drafts } from './drafts'
import { ROLES, type Pack, type PoolRow, type Role } from './pack'
import { POOL_DAYS } from './report'

/**
 * Teams beyond the GRID data: the league library (every team with ten or more stage games in the
 * year, counted from the draft file), teams a coach types in, and the coach's edits to any team's
 * pools. `augment` merges them into the pack, so the plan board, the forecast, the draft, Scout and
 * the Brief read every team the same way.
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
  /** A team of a loaded series, with pools as of `asOf`. */
  source?: 'Leaguepedia'
  asOf?: string
  /** The team's full name on Leaguepedia, where it differs from the one shown. */
  wiki?: string
}
export type League = { id: string; region: string; teams: number }
export type Library = { asOf: string; leagues: League[]; teams: LibraryTeam[] }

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

/** A team is in the library with this many stage games in the year. */
const MIN_GAMES = 10
/** A player's pool keeps the champions played most. */
export const POOL_CAP = 20

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** "lp:gen-g" for "Gen.G"; names that share a slug get -2, -3 in name order. The Python twin is `team_ids`. */
function teamIds(names: readonly string[]): Map<string, string> {
  const groups = new Map<string, string[]>()
  for (const name of names) {
    const id = `lp:${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'team'}`
    groups.set(id, [...(groups.get(id) ?? []), name])
  }
  const taken = new Set([...groups].filter(([, list]) => list.length === 1).map(([id]) => id))
  const out = new Map<string, string>()
  for (const id of [...groups.keys()].sort(byCode)) {
    const list = groups.get(id)!
    if (list.length === 1) { out.set(list[0], id); continue }
    for (const name of [...list].sort((a, b) => byCode(a.toLowerCase(), b.toLowerCase()) || byCode(a, b))) {
      let given = id
      for (let n = 2; taken.has(given); n++) given = `${id}-${n}`
      taken.add(given)
      out.set(name, given)
    }
  }
  return out
}

/** A player's stage games in the year before a day: all of them by role, and by champion in each role. */
function yearOf(drafts: Drafts, key: string, from: number, end: number) {
  const { day } = drafts.columns
  const byRole = new Map<Role, Map<string, number>>()
  const picks: number[] = []
  for (const g of drafts.gamesOfPlayer(key)) {
    if (g >= end) break
    if (day[g] < from) continue
    for (const side of ['blue', 'red'] as const) ROLES.forEach((role, r) => {
      if (drafts.playerKeyAt(g, side, role) !== key) return
      const champion = drafts.champions[drafts.byRole(g, side, picks)[r]]
      const pool = byRole.get(role) ?? new Map<string, number>()
      byRole.set(role, pool)
      pool.set(champion, (pool.get(champion) ?? 0) + 1)
    })
  }
  return byRole
}

/**
 * A player as they stood on a day: stage games in the role over the year before, and the champions behind them, most
 * played first. A player new to the role gets the pool of all their roles.
 */
export function playerAsOf(drafts: Drafts, link: string, role: Role, asOf: string): LibraryPlayer {
  const byRole = yearOf(drafts, playerKey(link), drafts.dayNumber(asOf) - POOL_DAYS, drafts.before(asOf))
  const own = byRole.get(role)
  const games = new Map<string, number>()
  for (const pool of own ? [own] : byRole.values()) for (const [c, n] of pool) games.set(c, (games.get(c) ?? 0) + n)
  return {
    name: link.split(' (')[0].trim(),
    games: own ? [...own.values()].reduce((a, b) => a + b, 0) : 0,
    pool: [...games].sort((a, b) => b[1] - a[1] || byCode(a[0], b[0])).slice(0, POOL_CAP),
  }
}

/** The players of a team's latest game before a day. */
export function lineupAsOf(drafts: Drafts, team: string, asOf: string): Partial<Record<Role, string>> {
  const end = drafts.before(asOf)
  const last = drafts.gamesOf(team).filter(g => g < end).at(-1)
  if (last === undefined) return {}
  const side = drafts.sideOf(last, team)
  return Object.fromEntries(ROLES.map(r => [r, drafts.playerAt(last, side, r)]))
}

/**
 * Every team with ten or more stage games in the year before a day, with the five players of its latest game and
 * their pools. `pipeline/library.py` builds the same list from the scoreboards; a test holds the two equal.
 */
export function libraryFrom(drafts: Drafts, asOf = drafts.asOf): Library {
  const end = drafts.before(asOf)
  const from = drafts.dayNumber(asOf) - POOL_DAYS
  const { day, page } = drafts.columns
  const kept = drafts.teams.flatMap(name => {
    const games = drafts.gamesOf(name).filter(g => g < end && day[g] >= from)
    return games.length >= MIN_GAMES ? [{ name, games }] : []
  })
  const ids = teamIds(kept.map(t => t.name).sort(byCode))
  const teams = kept.map(({ name, games }): LibraryTeam => {
    // the league of the tournament it played most, first-tier tournaments first
    const pages = new Map<number, number>()
    for (const g of games) pages.set(page[g], (pages.get(page[g]) ?? 0) + 1)
    const [home] = [...pages].sort((a, b) => Number(drafts.leagues[a[0]][2] !== 'Primary') - Number(drafts.leagues[b[0]][2] !== 'Primary')
      || b[1] - a[1] || byCode(drafts.pages[a[0]], drafts.pages[b[0]]))[0]
    const [league, region] = drafts.leagues[home]
    const lineup = lineupAsOf(drafts, name, asOf)
    const players: LibraryTeam['players'] = {}
    for (const role of ROLES) players[role] = playerAsOf(drafts, lineup[role]!, role, asOf)
    return { id: ids.get(name)!, name, league, region, games: games.length, last: drafts.dayOf(games[games.length - 1]), players }
  }).sort((a, b) => byCode(a.league, b.league) || byCode(a.name.toLowerCase(), b.name.toLowerCase()) || byCode(a.name, b.name))
  const leagues = new Map<string, League>()
  for (const t of teams) {
    const held = leagues.get(t.league) ?? { id: t.league, region: t.region, teams: 0 }
    leagues.set(t.league, { ...held, teams: held.teams + 1 })
  }
  return { asOf, teams, leagues: [...leagues.values()].sort((a, b) => b.teams - a.teams || byCode(a.id, b.id)) }
}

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
 * a name. With a basis, the meta, the habits, the strength and the reports are those of its day
 * (src/core/asof.ts). Nothing in the pack object passed in is changed.
 */
export function augment(base: Pack, teams: readonly LibraryTeam[] = [], edits: PoolEdits = {}, stage = 1, basis: Basis | null = null): Pack {
  const pack = basis ? onBasis(base, basis) : base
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
    memory.teams[team.id] = { name: team.name, games: team.games, pick: {}, ban: {}, ...basis?.teams[team.id] }
    const roster: Partial<Record<Role, string>> = {}
    const out: NonNullable<Pack['plans']>['pools'][string] = {}
    for (const role of ROLES) {
      const p = team.players[role]
      if (!p) continue
      const id = `${team.id}:${role}`
      roster[role] = id
      // a typed team's champions have no stage games yet: count each once so the forecast's pool features see them
      memory.players[id] = { name: p.name || role, games: p.games, pool: Object.fromEntries(p.pool.map(([c, n]) => [c, team.custom ? Math.max(n, 1) : n])), ...basis?.players[id] }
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

export type TeamOption = { id: string; name: string; league: string; grid: boolean; custom: boolean; games: number }

/**
 * Every team a coach can pick: their own, then the library with today's line-ups. The teams of the GRID data, whose
 * line-ups stand at the pack's date, are offered only while the library is not there.
 */
export function teamOptions(pack: Pack, library: Library | null, custom: readonly LibraryTeam[]): TeamOption[] {
  const own = custom.map(t => ({ id: t.id, name: t.name, league: 'Your teams', grid: false, custom: true, games: t.games }))
  if (!library) return [...own, ...Object.entries(pack.scout).map(([id, s]) => ({ id, name: s.name, league: `${s.region} · GRID`, grid: true, custom: false, games: s.record.games }))]
  return [...own, ...library.teams.map(t => ({ id: t.id, name: t.name, league: t.league, grid: false, custom: false, games: t.games }))]
}

/** A team's name without its Leaguepedia disambiguation or its title sponsor, for matching the two. */
const plain = (name: string) => name.split(' (')[0].toLowerCase()

/** The Leaguepedia team a GRID team is: the same name, with or without a title sponsor ("Cloud9 Kia" is "Cloud9"). */
export function twinOf(name: string, teams: readonly string[]): string | null {
  const mine = plain(name)
  return teams.find(t => t.toLowerCase() === mine) ?? teams.find(t => plain(t) === mine)
    ?? teams.filter(t => mine.startsWith(`${plain(t)} `)).sort((a, b) => b.length - a.length)[0] ?? null
}
