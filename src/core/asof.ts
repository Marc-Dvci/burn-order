import model from '../data/forecast.json'
import type { LibraryTeam } from './library'
import { NONE, playerKey, regionOf, type Drafts } from './drafts'
import { ROLES, type Counts, type Memory, type Pack, type PlanHabit, type Role, type TeamScout } from './pack'
import { PLANS, plansOf, type Plan } from './plans'
import { POOL_DAYS, scoutOf } from './report'

/**
 * What the app knows on a day, counted from every pro draft played before it: the league and regional meta, both
 * teams' habits, the ten players' recent champions, which champions go together, team strength and the plans each
 * team runs. The showcase keeps the pack it ships with, built from GRID; every other series reads this, so a series
 * from any league on any day is forecast from what was known that morning. Python twin: `pipeline/asof.py`.
 */

export type Basis = {
  /** Same key, same answer: the day, the teams and their line-ups. */
  key: string
  day: string
  games: number
  champions: string[]
  priors: Pack['priors']
  weights: Pack['weights']
  league: Pick<Memory, 'leagueGames' | 'league' | 'region' | 'pairs'>
  teams: Record<string, { games: number; pick: Counts; ban: Counts }>
  players: Record<string, { games: number; pool: Counts }>
  regionOf: Record<string, string>
  strength: Pack['strength']
  habits: Record<string, Partial<Record<'early' | 'late', PlanHabit>>>
  scout: Record<string, TeamScout>
}

const { halfLife } = model as { halfLife: Record<'league' | 'team' | 'player', number> }

/** The full Leaguepedia name of a library or loaded team; a typed team has none. */
export const wikiNameOf = (team: LibraryTeam) => (team.custom ? null : team.wiki ?? team.name)

export const basisKey = (day: string, teams: readonly LibraryTeam[]) =>
  JSON.stringify([day, ...teams.filter(t => !t.custom).map(t => [t.id, wikiNameOf(t), ...ROLES.map(r => t.players[r]?.name ?? '')])])

/**
 * Team strength from results alone: an Elo rating per team on top of one per home league (where the team has played
 * most), so two teams that never met in the same league compare through the games between leagues.
 */
export function ratings(drafts: Drafts, before: number): (team: string) => number {
  const { blue, red, page, flags } = drafts.columns
  const regions = [...new Set(drafts.pages.map(regionOf))].sort()
  const at = new Map(regions.map((r, i) => [r, i]))
  const regionAt = drafts.pages.map(p => at.get(regionOf(p))!)
  const team = new Float64Array(drafts.teams.length)
  const league = new Float64Array(regions.length).fill(1500)
  const played = new Map<number, Map<number, number>>()
  const home = new Int32Array(drafts.teams.length).fill(-1)
  const { k, leagueK } = model.strength
  for (let g = 0; g < before; g++) {
    const b = blue[g]
    const r = red[g]
    const here = regionAt[page[g]]
    const hb = home[b] < 0 ? here : home[b]
    const hr = home[r] < 0 ? here : home[r]
    const change = (flags[g] & 2 ? 1 : 0) - 1 / (1 + 10 ** ((league[hr] + team[r] - league[hb] - team[b]) / 400))
    team[b] += k * change
    team[r] -= k * change
    if (hb !== hr) { league[hb] += leagueK * change; league[hr] -= leagueK * change }
    for (const t of [b, r]) {
      const counts = played.get(t) ?? new Map<number, number>()
      played.set(t, counts)
      counts.set(here, (counts.get(here) ?? 0) + 1)
      // regions are in name order, so the lower number wins a tie as in Python
      const held = home[t] < 0 ? -1 : counts.get(home[t])!
      const now = counts.get(here)!
      if (now > held || (now === held && here < home[t])) home[t] = here
    }
  }
  const of = new Map(drafts.teams.map((name, i) => [name, i]))
  return name => {
    const i = of.get(name)
    return i === undefined ? 1500 : (home[i] < 0 ? 1500 : league[home[i]]) + team[i]
  }
}

const counts = (values: Float64Array, names: readonly string[], scale: number): Counts => {
  const out: Counts = {}
  for (let i = 0; i < names.length; i++) if (values[i]) out[names[i]] = values[i] * scale
  return out
}

/** How often drafts ran each plan, in Games 1 and 2 and in Games 3 to 5. */
function habitOf(drafts: Drafts, games: readonly [number, 'blue' | 'red'][], plans: readonly Plan[]): Partial<Record<'early' | 'late', PlanHabit>> {
  const tally = { early: { n: 0, ran: {} as Counts }, late: { n: 0, ran: {} as Counts } }
  const picks: number[] = []
  for (const [g, side] of games) {
    const phase = tally[drafts.number(g) >= 3 ? 'late' : 'early']
    drafts.byRole(g, side, picks)
    const draft = Object.fromEntries(ROLES.map((r, i) => [r, drafts.champions[picks[i]]])) as Record<Role, string>
    phase.n++
    for (const id of plansOf(draft, plans as Plan[])) phase.ran[id] = (phase.ran[id] ?? 0) + 1
  }
  return Object.fromEntries((['early', 'late'] as const).filter(p => tally[p].n).map(p =>
    [p, { n: tally[p].n, share: Object.fromEntries(plans.map(plan => [plan.id, (tally[p].ran[plan.id] ?? 0) / tally[p].n])) }]))
}

/** How often the drafts of some leagues ran each plan in the year before a day. */
function leagueHabits(drafts: Drafts, day: string, regions: readonly string[], plans: readonly Plan[]) {
  const { day: days, page } = drafts.columns
  const wanted = drafts.pages.map(p => regions.includes(regionOf(p)))
  const from = drafts.dayNumber(day) - POOL_DAYS
  const games: [number, 'blue' | 'red'][] = []
  for (let g = drafts.before(day) - 1; g >= 0 && days[g] >= from; g--) if (wanted[page[g]]) games.push([g, 'blue'], [g, 'red'])
  return habitOf(drafts, games, plans)
}

/** One team's report and plan habits over the year before a day, with its league's habits to read them against. */
export function reportFor(drafts: Drafts, day: string, name: string, plans: readonly Plan[] = PLANS, lineup?: LibraryTeam) {
  const scout = scoutOf(drafts, name, day, lineup)
  if (!scout) return null
  const before = drafts.before(day)
  const from = drafts.dayNumber(day) - POOL_DAYS
  const games = drafts.gamesOf(name).filter(g => g < before && drafts.columns.day[g] >= from)
  return {
    scout,
    habits: habitOf(drafts, games.map(g => [g, drafts.sideOf(g, name)]), plans),
    league: () => leagueHabits(drafts, day, [regionOf(drafts.page(games[games.length - 1]))], plans),
  }
}

/** Everything known on `day` for a series between these teams. */
export function basisFor(drafts: Drafts, day: string, teams: readonly LibraryTeam[], plans: readonly Plan[] = PLANS): Basis {
  const known = teams.filter(t => !t.custom)
  const names = drafts.champions
  const n = names.length
  const before = drafts.before(day)
  const today = drafts.dayNumber(day)
  const { day: days, page, blue, red } = drafts.columns
  const weight = (g: number, kind: 'league' | 'team' | 'player') => 2 ** ((days[g] - today) / halfLife[kind])

  // which region each team was last seen in, for the two teams of the series
  const region: Record<string, string> = {}
  const teamAt = new Map(drafts.teams.map((name, i) => [name, i]))
  const wanted = new Map<number, { id: string; games: number; rows: [Float64Array, Float64Array] }>()
  for (const t of known) {
    const name = wikiNameOf(t)!
    const i = teamAt.get(name)
    if (i !== undefined && (drafts.gamesOf(name)[0] ?? Infinity) < before) wanted.set(i, { id: t.id, games: 0, rows: [new Float64Array(n), new Float64Array(n)] })
  }
  const lastPage = new Map<number, number>()
  for (let g = 0; g < before; g++) if (drafts.ordered(g)) for (const t of [blue[g], red[g]]) if (wanted.has(t)) lastPage.set(t, page[g])
  for (const [t, held] of wanted) if (lastPage.has(t)) region[held.id] = regionOf(drafts.pages[lastPage.get(t)!])
  const regional = new Map([...new Set(Object.values(region))].map(r => [r, { games: 0, rows: [new Float64Array(n), new Float64Array(n)] as const }]))
  const regionOfPage = drafts.pages.map(p => regional.get(regionOf(p)))

  let leagueGames = 0
  const league = Array.from({ length: 6 }, () => new Float64Array(n)) // pick, ban, pick1, pick2, ban1, ban2
  const one = new Float64Array(n)
  const together = new Float64Array(n * n)
  const against = new Float64Array(n * n)
  const roles = new Float64Array(n * 5)
  const sides = { blue: [] as number[], red: [] as number[] }
  for (let g = 0; g < before; g++) {
    if (!drafts.ordered(g)) continue
    const wl = weight(g, 'league')
    const wt = weight(g, 'team')
    leagueGames += wl
    const here = regionOfPage[page[g]]
    if (here) here.games += wl
    const teamsHere = { blue: wanted.get(blue[g]), red: wanted.get(red[g]) }
    if (teamsHere.blue) teamsHere.blue.games += wt
    if (teamsHere.red) teamsHere.red.games += wt
    drafts.actions(g).forEach(([kind, side, c], i) => {
      if (c === NONE) return
      const q = kind === 'pick' ? 0 : 1
      league[q][c] += wl
      league[2 + 2 * q + (i < 12 ? 0 : 1)][c] += wl
      if (here) here.rows[q][c] += wl
      const own = teamsHere[side]
      if (own) own.rows[q][c] += wt
    })
    drafts.byRole(g, 'blue', sides.blue)
    drafts.byRole(g, 'red', sides.red)
    for (const [mine, theirs] of [[sides.blue, sides.red], [sides.red, sides.blue]]) {
      for (let a = 0; a < 5; a++) {
        one[mine[a]] += wt
        roles[mine[a] * 5 + a]++
        for (let b = 0; b < 5; b++) {
          if (b !== a) together[mine[a] * n + mine[b]] += wt
          against[mine[a] * n + theirs[b]] += wt
        }
      }
    }
  }

  const priors: Pack['priors'] = {}
  for (let c = 0; c < n; c++) {
    let seen = 0
    for (let r = 0; r < 5; r++) seen += roles[c * 5 + r]
    if (seen) priors[names[c]] = Object.fromEntries(ROLES.flatMap((role, r) => (roles[c * 5 + r] ? [[role, roles[c * 5 + r] / seen]] : [])))
  }
  const pairs = { one: counts(one, names, 1), with: {} as Counts, into: {} as Counts }
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    if (together[a * n + b]) pairs.with[`${names[a]}|${names[b]}`] = together[a * n + b]
    if (against[a * n + b]) pairs.into[`${names[a]}|${names[b]}`] = against[a * n + b]
  }

  const players: Basis['players'] = {}
  for (const t of known) for (const role of ROLES) {
    const p = t.players[role]
    if (!p?.name) continue
    const key = playerKey(p.name)
    const pool: Counts = {}
    let total = 0
    for (const g of drafts.gamesOfPlayer(key)) {
      if (g >= before) break
      if (!drafts.ordered(g)) continue
      const wp = weight(g, 'player')
      for (const side of ['blue', 'red'] as const) ROLES.forEach((r, i) => {
        if (drafts.playerKeyAt(g, side, r) !== key) return
        const c = names[drafts.byRole(g, side, sides.blue)[i]]
        pool[c] = (pool[c] ?? 0) + wp
        total += wp
      })
    }
    players[`${t.id}:${role}`] = { games: total, pool }
  }

  const rating = ratings(drafts, before)
  const habits: Basis['habits'] = { league: leagueHabits(drafts, day, Object.values(region), plans) }
  const scout: Basis['scout'] = {}
  for (const t of known) {
    const found = reportFor(drafts, day, wikiNameOf(t)!, plans, t)
    if (!found) continue
    scout[t.id] = found.scout
    habits[t.id] = found.habits
  }

  return {
    key: basisKey(day, teams), day, games: before, champions: [...names], priors, weights: model.weights,
    league: {
      leagueGames,
      league: Object.fromEntries(['pick', 'ban', 'pick1', 'pick2', 'ban1', 'ban2'].map((k, i) => [k, counts(league[i], names, 1)])),
      region: Object.fromEntries([...regional].map(([r, held]) => [r, { games: held.games, pick: counts(held.rows[0], names, 1), ban: counts(held.rows[1], names, 1) }])),
      pairs,
    },
    teams: Object.fromEntries([...wanted.values()].map(t => [t.id, { games: t.games, pick: counts(t.rows[0], names, 1), ban: counts(t.rows[1], names, 1) }])),
    players, regionOf: region,
    strength: { elo: Object.fromEntries(known.map(t => [t.id, rating(wikiNameOf(t)!)])), blue: model.strength.blue, games: before },
    habits, scout,
  }
}

/**
 * The pack with everything that depends on the day read from a basis. Pools, edits and rosters are `augment`'s. The
 * pack's own reports and habits stay only for a day after the pack was built.
 */
export function onBasis(pack: Pack, basis: Basis): Pack {
  const known = pack.asOf <= basis.day
  return {
    ...pack,
    asOf: basis.day,
    source: { ...pack.source, provider: 'Leaguepedia', games: basis.games },
    champions: basis.champions,
    priors: basis.priors,
    weights: basis.weights,
    memory: { ...pack.memory, ...basis.league, regionOf: { ...pack.memory.regionOf, ...basis.regionOf } },
    strength: basis.strength,
    scout: { ...(known ? pack.scout : {}), ...basis.scout },
    plans: pack.plans && { ...pack.plans, habits: { ...(known ? pack.plans.habits : {}), ...basis.habits } },
  }
}
