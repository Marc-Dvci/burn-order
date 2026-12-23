import { applyConstraints, type Constraint, type PoolEntry } from './constraints'
import { ROLES, type Pack, type Role } from './pack'
import { analyse, bansToClose, isOpen, PLANS, plansOf, type Candidates, type Comfort, type Plan } from './plans'
import { burned, picksOf, type SeriesState } from './series'

/**
 * The plan board: for one team, each plan's state at each game of a series. The number a coach
 * reads is the bans the other team needs to close the plan, after Fearless has burned earlier
 * games' champions and after this game's bans and picks so far.
 */

export type Cell = {
  plan: string
  game: number
  open: boolean
  /** Bans the other team needs to close the plan; null when more than five. */
  bans: number | null
  closing: string[]
  best: Partial<Record<Role, string>>
  drafts: number
  /** Whether the team's real draft of a finished game executed the plan. */
  ran?: boolean
  /** For a game not started yet: share of simulated series in which the plan is still open then. */
  projected?: number
}

export type Inputs = { candidates: Candidates; comfort: Comfort; locked: string[]; players: Partial<Record<Role, string>> }

/** A team's pools from the pack, as entries the constraint language can filter. */
export function poolsOf(pack: Pack, team: string): Partial<Record<Role, PoolEntry[]>> {
  const block = pack.plans?.pools[team] ?? {}
  const out: Partial<Record<Role, PoolEntry[]>> = {}
  for (const role of ROLES) out[role] = (block[role]?.pool ?? []).map(([champion, stage, soloq]) => ({ champion, stage, soloq }))
  return out
}

export function playersOf(pack: Pack, team: string): Partial<Record<Role, string>> {
  const block = pack.plans?.pools[team] ?? {}
  const out: Partial<Record<Role, string>> = {}
  for (const role of ROLES) if (block[role]) out[role] = block[role]!.name
  return out
}

/**
 * Put a team's picks of the current game in roles: the assignment that best fits the league's
 * role shares, with a strong preference for the role whose player has the champion in pool.
 */
export function assignRoles(picks: readonly string[], pools: Partial<Record<Role, PoolEntry[]>>, priors: Pack['priors']): Partial<Record<Role, string>> {
  let best: { score: number; roles: Role[] } = { score: -Infinity, roles: [] }
  const fit = (champion: string, role: Role) =>
    Math.log((priors[champion]?.[role] ?? 0) + 0.01) + ((pools[role] ?? []).some(e => e.champion === champion) ? 3 : 0)
  const walk = (i: number, used: Role[], score: number) => {
    if (i === picks.length) {
      if (score > best.score) best = { score, roles: [...used] }
      return
    }
    for (const role of ROLES) if (!used.includes(role)) walk(i + 1, [...used, role], score + fit(picks[i], role))
  }
  walk(0, [], 0)
  const out: Partial<Record<Role, string>> = {}
  best.roles.forEach((role, i) => { out[role] = picks[i] })
  return out
}

/** Every way to put a team's picks in roles whose players have them in their pools, the most natural one first. */
export function rolesFor(picks: readonly string[], pools: Partial<Record<Role, PoolEntry[]>>, priors: Pack['priors']) {
  const natural = assignRoles(picks, pools, priors)
  const all = [natural]
  const walk = (i: number, out: Partial<Record<Role, string>>) => {
    if (i === picks.length) {
      if (ROLES.some(r => out[r] !== natural[r])) all.push(out)
      return
    }
    for (const role of ROLES) if (!out[role] && pools[role]?.some(e => e.champion === picks[i])) walk(i + 1, { ...out, [role]: picks[i] })
  }
  if (picks.length) walk(0, {})
  return all
}

/**
 * Candidates of a team for a game of the series: its pools under the coach's constraints, minus
 * champions burned by earlier games. For the game being drafted, minus this game's bans and the
 * other team's picks, with the team's own picks fixed in their roles.
 */
export function inputsFor(pack: Pack, series: SeriesState, team: string, gameIndex: number, constraints: readonly Constraint[] = [], roles?: Partial<Record<Role, string>>): Inputs {
  const pools = poolsOf(pack, team)
  const gone = new Set(burned(series, Math.min(gameIndex, series.games.length - 1)).keys())
  const live = gameIndex === series.games.length - 1 ? series.games[gameIndex] : undefined
  if (gameIndex > series.games.length - 1) {
    // a later game: the current game's picks so far are burned too
    for (const a of series.games[series.games.length - 1].actions) if (a.kind === 'pick') gone.add(a.champion)
  }
  const own = roles ?? (live ? assignRoles(picksOf(live, team), pools, pack.priors) : {})
  if (live) for (const a of live.actions) if (a.kind === 'ban' || a.team !== team) gone.add(a.champion)
  const ownPicked = new Set(Object.values(own))
  const candidates: Candidates = {}
  const comfort: Comfort = {}
  for (const role of ROLES) {
    const entries = pools[role] ?? []
    comfort[role] = Object.fromEntries(entries.map(e => [e.champion, e.stage + e.soloq / 10]))
    if (own[role]) {
      candidates[role] = [own[role]!]
      continue
    }
    candidates[role] = applyConstraints(entries, role, gameIndex + 1, gameIndex < series.games.length - 1 ? [] : constraints).filter(c => !gone.has(c) && !ownPicked.has(c))
  }
  return { candidates, comfort, locked: [...ownPicked], players: playersOf(pack, team) }
}

export function cellFor(plan: Plan, game: number, inputs: Inputs): Cell {
  const answer = analyse(plan, inputs.candidates, undefined, inputs.comfort)
  const closing = answer.open ? bansToClose(plan, inputs.candidates, undefined, inputs.locked) : { bans: 0, champions: [] }
  return { plan: plan.id, game, open: answer.open, bans: closing.bans, closing: closing.champions, best: answer.best, drafts: answer.drafts }
}

/**
 * A plan in the game being drafted. A champion already locked may still play another role, so the plan is read in each
 * role its players cover, and the reading that leaves it most open counts.
 */
export function liveCells(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[], plans: Plan[]): Cell[] {
  const index = series.games.length - 1, game = series.games[index]
  const ways = rolesFor(game.winner ? [] : picksOf(game, team), poolsOf(pack, team), pack.priors)
  const inputs = game.winner ? [inputsFor(pack, series, team, index, constraints)] : ways.map(w => inputsFor(pack, series, team, index, constraints, w))
  const depth = (c: Cell) => !c.open ? 0 : c.bans ?? 6
  return plans.map(plan => inputs.map(i => cellFor(plan, index + 1, i)).reduce((a, b) => depth(b) > depth(a) ? b : a))
}

/** One team's board: a row per plan, a cell per game from Game 1 to the last game the series can reach. Pass constraints for our team only. */
export function boardFor(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[] = [], plans: Plan[] = PLANS): Cell[][] {
  const games = series.bestOf
  const inputs = Array.from({ length: games }, (_, i) => inputsFor(pack, series, team, i, constraints))
  const now = liveCells(pack, series, team, constraints, plans)
  return plans.map((plan, row) => inputs.map((inp, i) => {
    const cell = i === series.games.length - 1 ? now[row] : cellFor(plan, i + 1, inp)
    const game = series.games[i]
    if (game?.winner) {
      const draft = assignRoles(picksOf(game, team), poolsOf(pack, team), pack.priors)
      cell.ran = Object.keys(draft).length === 5 && plansOf(draft, [plan]).length === 1
    }
    return cell
  }))
}


/** Feasibility only, for the many checks of a simulated series. */
export function openAt(plan: Plan, inputs: Inputs) {
  return isOpen(plan, inputs.candidates)
}

/** How a cell reads, from the bans the other team needs: their ban phase has three bans, the game five. */
export function tier(cell: Pick<Cell, 'open' | 'bans'>): 'closed' | 'thin' | 'phase' | 'deep' {
  if (!cell.open) return 'closed'
  if (cell.bans === null) return 'deep'
  if (cell.bans <= 2) return 'thin'
  if (cell.bans <= 3) return 'phase'
  return 'deep'
}

/** How often a team's drafts executed each plan, for the phase of the series a game belongs to. */
export function habitShare(pack: Pack, team: string, game: number): Record<string, number> {
  const phase = game >= 3 ? 'late' : 'early'
  const own = pack.plans?.habits[team]?.[phase]
  const league = pack.plans?.habits.league?.[phase]
  return own && own.n >= 4 ? own.share : league?.share ?? {}
}

export type BanSet = { champions: string[]; closes: string[]; weight: number }

/**
 * Bans that close the most of a team's plans in the game being drafted, weighted by how often
 * the team runs each plan at this stage of a series. Candidates are the champions of the closing
 * sets of plans that can be closed with the bans available; sets of one to three are tried.
 */
export function bansAgainst(pack: Pack, series: SeriesState, team: string, available: number, plans: Plan[] = PLANS, limit = 3): BanSet[] {
  if (available <= 0) return []
  const index = series.games.length - 1
  const inputs = inputsFor(pack, series, team, index)
  const share = habitShare(pack, team, index + 1)
  const open = plans.filter(p => isOpen(p, inputs.candidates))
  const pool = new Set<string>()
  for (const plan of open) {
    const closing = bansToClose(plan, inputs.candidates, undefined, inputs.locked, available)
    if (closing.bans !== null && closing.bans <= available) closing.champions.forEach(c => pool.add(c))
  }
  const champions = [...pool].slice(0, 14)
  const out: BanSet[] = []
  const without = (removed: Set<string>): Candidates => {
    const next: Candidates = {}
    for (const role of ROLES) next[role] = (inputs.candidates[role] ?? []).filter(c => !removed.has(c))
    return next
  }
  const size = Math.min(available, 3)
  const walk = (start: number, chosen: string[]) => {
    if (chosen.length) {
      const removed = new Set(chosen)
      const closes = open.filter(p => !isOpen(p, without(removed))).map(p => p.id)
      if (closes.length) out.push({ champions: [...chosen], closes, weight: closes.reduce((sum, id) => sum + (share[id] ?? 0) + 0.001, 0) })
    }
    if (chosen.length === size) return
    for (let i = start; i < champions.length; i++) walk(i + 1, [...chosen, champions[i]])
  }
  walk(0, [])
  // keep a set only if no smaller set closes the same plans
  out.sort((a, b) => b.weight - a.weight || a.champions.length - b.champions.length)
  const kept: BanSet[] = []
  for (const s of out) {
    if (kept.some(k => k.champions.length <= s.champions.length && s.closes.every(id => k.closes.includes(id)))) continue
    kept.push(s)
    if (kept.length === limit) break
  }
  return kept
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five']
const depth = (c: Cell) => (!c.open ? 0 : c.bans ?? 6)
const asBans = (c: Cell) => (!c.open ? 'closed' : c.bans === null ? '5+' : String(c.bans))

/**
 * Up to three sentences a coach reads before the numbers: plans that hang on one or two
 * champions, the plan Fearless has thinned most since Game 1, and plans already gone.
 * Every figure comes from the board's cells.
 */
export function story(rows: Cell[][], game: number, other: string, plans: Plan[] = PLANS, deep?: Record<number, Record<string, number>>): string[] {
  const out: string[] = []
  const now = rows.map((row, i) => ({ plan: plans[i], cell: row[game - 1], first: row[0] }))
  const gone = now.filter(r => !r.cell.open)
  const thin = now.filter(r => r.cell.open && r.cell.bans !== null && r.cell.bans <= 2).sort((a, b) => depth(a.cell) - depth(b.cell))
  const drops = now.filter(r => r.cell.open).map(r => ({ ...r, drop: depth(r.first) - depth(r.cell) })).sort((a, b) => b.drop - a.drop)
  const burnt = game > 1 && drops[0] && drops[0].drop >= 2 ? drops[0] : null
  const since = (r: { plan: Plan; first: Cell }) => (burnt?.plan.id === r.plan.id ? ` In Game 1 it needed ${asBans(r.first)}.` : '')
  for (const r of thin.slice(0, 2)) {
    const [a, b] = r.cell.closing
    out.push(r.cell.bans === 1
      ? `${r.plan.short} hangs on ${a}: one ${other} ban closes it.${since(r)}`
      : `${other} closes ${r.plan.short.toLowerCase()} with two bans: ${a} and ${b}.${since(r)}`)
  }
  if (burnt && !thin.slice(0, 2).some(r => r.plan.id === burnt.plan.id)) {
    out.push(`${burnt.plan.short} needed ${asBans(burnt.first)} bans in Game 1; Fearless has cut that to ${WORDS[depth(burnt.cell)] ?? asBans(burnt.cell)}.`)
  }
  if (gone.length) out.push(`${gone.map(r => r.plan.short).join(', ')}: no draft left.`)
  const last = deep ? Math.max(...Object.keys(deep).map(Number)) : 0
  if (deep && last > game) {
    const fastest = plans.map(p => ({ p, share: deep[last]?.[p.id] ?? 1 })).sort((a, b) => a.share - b.share)[0]
    if (fastest && fastest.share < 0.5 && !out.some(line => line.toLowerCase().includes(fastest.p.short.toLowerCase()))) {
      out.push(`${fastest.p.short} burns fastest: by Game ${last} it still needs three bans in ${Math.round(fastest.share * 100)}% of simulated series.`)
    }
  }
  if (!out.length || (out.length === 1 && out[0].includes('burns fastest'))) out.unshift(`Every plan needs three bans or more from ${other} today.`)
  return out.slice(0, 3)
}
