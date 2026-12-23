import { inputsFor, type Cell, type Inputs } from './board'
import type { Constraint } from './constraints'
import { ROLES, type Pack } from './pack'
import { analyse, bansToClose, carriers, PLANS, type Candidates, type Comfort, type Plan } from './plans'
import { current, type SeriesState } from './series'

/**
 * The burn order: which plan a team spends in which game of a Fearless series.
 *
 * Under hard Fearless a team's own picks burn too, so the draft that executes Game 2's plan takes
 * champions away from the plans filed for Games 3 to 5. `burnOrder` plays a filed order forward:
 * each game's draft is the most comfortable one for its plan once the earlier filed drafts are
 * burned, steered away from champions the later plans lean on, and each game reads the bans the
 * other team needs to close it at that point. `suggest` searches for the order in which the
 * weakest game keeps the most bans between the plan and its closing.
 */

export type Order = Record<number, string>

/**
 * From docs/plan-evaluation.json (`python -m pipeline.plan_eval --self-burn`): the share of the
 * bans-to-close a team's plans lost from Game 2 on that its own earlier picks took, in GRID series
 * since July 2025. A unit test holds these to the file.
 */
export const SELF_BURN = { share: 0.529, low: 0.519, high: 0.541, series: 277 }

/** What an earlier filed draft costs a later game: its depth with and without that draft burned. */
export type Cost = { game: number; plan: string; before: number; after: number; champions: string[] }

export type BurnStep = {
  game: number
  plan: Plan | null
  /** The plan once our earlier filed drafts are burned as well. */
  cell: Cell | null
  /** The same plan with only the series' real burns, as the board shows it. */
  alone: Cell | null
  /** Later filed games that lose depth because this game's draft burns their champions. */
  costs: Cost[]
  /** Champions the most comfortable draft would have used, left for a later filed plan. */
  keeps: { champion: string; games: number[] }[]
}

/** How much a later plan's need outweighs a stage game of comfort when a draft is steered. */
export const KEEP_WEIGHT = 6

/** Depth of a cell: closed 0, n bans n, more than five 6. */
export const depth = (cell: Pick<Cell, 'open' | 'bans'> | null) => (!cell || !cell.open ? 0 : cell.bans ?? 6)
export const depthText = (d: number) => (d === 6 ? '5+' : d === 0 ? 'closed' : String(d))

const withoutChampions = (candidates: Candidates, gone: ReadonlySet<string>): Candidates => {
  const out: Candidates = {}
  for (const role of ROLES) {
    const list = candidates[role]
    if (list) out[role] = list.filter(c => !gone.has(c))
  }
  return out
}

/** The first game whose draft is still ahead: the current one, or the next when it is finished. */
export function firstOpenGame(series: SeriesState) {
  return current(series).winner ? series.games.length + 1 : series.games.length
}

/**
 * How much later filed plans lean on each champion: for every requirement of a later plan, each
 * champion that can meet it adds the requirement's count over the number of champions that can.
 */
export function reliance(later: { game: number; plan: Plan }[], candidates: Candidates) {
  const out = new Map<string, { weight: number; games: number[] }>()
  for (const { game, plan } of later) {
    for (const req of plan.requires) {
      const who = [...new Set(carriers(req, candidates).map(c => c.champion))]
      for (const champion of who) {
        const entry = out.get(champion) ?? { weight: 0, games: [] }
        entry.weight += Math.min(1, req.count / who.length)
        if (!entry.games.includes(game)) entry.games.push(game)
        out.set(champion, entry)
      }
    }
  }
  return out
}

function steered(comfort: Comfort, lean: Map<string, { weight: number }>): Comfort {
  const out: Comfort = {}
  for (const role of ROLES) {
    const base = comfort[role] ?? {}
    const row: Record<string, number> = { ...base }
    for (const [champion, { weight }] of lean) row[champion] = (base[champion] ?? 0) - KEEP_WEIGHT * weight
    out[role] = row
  }
  return out
}

function cellOf(plan: Plan, game: number, candidates: Candidates, comfort: Comfort, locked: readonly string[]): Cell {
  const answer = analyse(plan, candidates, undefined, comfort)
  const closing = answer.open ? bansToClose(plan, candidates, undefined, locked) : { bans: 0, champions: [] }
  return { plan: plan.id, game, open: answer.open, bans: closing.bans, closing: closing.champions, best: answer.best, drafts: answer.drafts }
}

const draftChampions = (cell: Cell | null) => (cell?.open ? (Object.values(cell.best).filter(Boolean) as string[]) : [])

/** Over simulated series starts: how many reached each later game, and in how many of those each team had picked each champion since the current game began. */
export type BurnCounts = { reached: Record<number, number>; picked: Record<string, Record<number, Record<string, number>>> }

export function countBurns(starts: readonly SeriesState[], series: SeriesState): BurnCounts {
  const picked: BurnCounts['picked'] = {}
  const reached: BurnCounts['reached'] = {}
  const real = series.games.length - 1
  for (const s of starts) {
    const game = s.games.length
    reached[game] = (reached[game] ?? 0) + 1
    for (const g of s.games.slice(real, -1)) {
      for (const a of g.actions) {
        if (a.kind !== 'pick') continue
        const row = ((picked[a.team] ??= {})[game] ??= {})
        row[a.champion] = (row[a.champion] ?? 0) + 1
      }
    }
  }
  return { reached, picked }
}

/** For each team and later game, the share of the series reaching that game in which the team had picked each champion. */
export function burnShares(parts: readonly BurnCounts[]): Record<string, Record<number, Record<string, number>>> {
  const reached: Record<number, number> = {}
  const out: BurnCounts['picked'] = {}
  for (const part of parts) {
    for (const [game, n] of Object.entries(part.reached)) reached[Number(game)] = (reached[Number(game)] ?? 0) + n
    for (const [team, games] of Object.entries(part.picked)) for (const [game, row] of Object.entries(games)) {
      const into = ((out[team] ??= {})[Number(game)] ??= {})
      for (const [c, n] of Object.entries(row)) into[c] = (into[c] ?? 0) + n
    }
  }
  for (const games of Object.values(out)) for (const [game, row] of Object.entries(games)) {
    for (const c of Object.keys(row)) row[c] = Math.round((row[c] / reached[Number(game)]) * 1000) / 1000
  }
  return out
}

export const burnsFrom = (starts: readonly SeriesState[], series: SeriesState) => burnShares([countBurns(starts, series)])

/** Champions the other team is expected to burn before each game: its likeliest picks, as many as it makes on average. */
export function likelyBurns(shares: Record<number, Record<string, number>> | undefined): Record<number, string[]> {
  const out: Record<number, string[]> = {}
  for (const [game, row] of Object.entries(shares ?? {})) {
    const ranked = Object.entries(row).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const expected = Math.round(ranked.reduce((sum, [, p]) => sum + p, 0))
    out[Number(game)] = ranked.slice(0, expected).map(([c]) => c)
  }
  return out
}

/** A team's inputs for a game with the other team's expected burns removed from its candidates. */
function plannedInputs(pack: Pack, series: SeriesState, team: string, game: number, constraints: readonly Constraint[], extra?: Record<number, readonly string[]>) {
  const raw = inputsFor(pack, series, team, game - 1, constraints)
  const gone = new Set(extra?.[game] ?? [])
  return { raw, inputs: gone.size ? { ...raw, candidates: withoutChampions(raw.candidates, gone) } : raw }
}

/** `theirBurns`: champions expected gone before each game besides the real burns, such as the other team's likeliest picks and our own bans of the game at hand. */
export type Options = { theirBurns?: Record<number, readonly string[]> }

/** Expected burns with our own bans of one game added: a champion we ban is gone for us too, for that game only. */
export const withOurBans = (burns: Record<number, string[]>, game: number, bans: readonly string[]): Record<number, string[]> =>
  (bans.length ? { ...burns, [game]: [...new Set([...(burns[game] ?? []), ...bans])] } : burns)

type Filed = { game: number; plan: Plan; inputs: Inputs; raw: Inputs }

/** Play the filed games forward with some games' drafts left out of the burn (to price each draft). */
function playForward(filed: Filed[], skip?: number) {
  const gone = new Set<string>()
  const cells: Cell[] = []
  const lean: Map<string, { weight: number; games: number[] }>[] = []
  filed.forEach((f, i) => {
    const candidates = withoutChampions(f.inputs.candidates, gone)
    const leans = reliance(filed.slice(i + 1).map(x => ({ game: x.game, plan: x.plan })), candidates)
    const cell = cellOf(f.plan, f.game, candidates, steered(f.inputs.comfort, leans), f.inputs.locked)
    cells.push(cell)
    lean.push(leans)
    if (f.game !== skip) for (const c of draftChampions(cell)) gone.add(c)
  })
  return { cells, lean, gone }
}

/** Play a filed order forward from the first open game to the last game the series can reach. */
export function burnOrder(pack: Pack, series: SeriesState, team: string, order: Order, constraints: readonly Constraint[] = [], plans: Plan[] = PLANS,
  { theirBurns, projected }: Options & { projected?: readonly string[] } = {}): BurnStep[] {
  // A staff brief already has the live five. Never substitute a second template
  // for it or spend the same champions again in a later game.
  const start = projected ? series.games.length + 1 : firstOpenGame(series)
  const byId = new Map(plans.map(p => [p.id, p]))
  const filed: Filed[] = []
  for (let game = start; game <= series.bestOf; game++) {
    const plan = byId.get(order[game] ?? '')
    if (!plan) continue
    const burns = projected ? { [game]: [...projected, ...(theirBurns?.[game] ?? [])] } : theirBurns
    filed.push({ game, plan, ...plannedInputs(pack, series, team, game, constraints, burns) })
  }
  const { cells, lean } = playForward(filed)
  const steps: BurnStep[] = []
  for (let game = start; game <= series.bestOf; game++) {
    const i = filed.findIndex(f => f.game === game)
    if (i < 0) {
      steps.push({ game, plan: null, cell: null, alone: null, costs: [], keeps: [] })
      continue
    }
    const f = filed[i]
    const cell = cells[i]
    const alone = cellOf(f.plan, game, f.raw.candidates, f.raw.comfort, f.raw.locked)
    const costs: Cost[] = []
    if (i < filed.length - 1) {
      const without = playForward(filed, game).cells
      const picked = draftChampions(cell)
      for (let j = i + 1; j < filed.length; j++) {
        const before = depth(without[j])
        const after = depth(cells[j])
        if (after >= before) continue
        const needs = new Set(filed[j].plan.requires.flatMap(r => carriers(r, f.inputs.candidates).map(c => c.champion)))
        costs.push({ game: filed[j].game, plan: filed[j].plan.id, before, after, champions: picked.filter(c => needs.has(c)) })
      }
    }
    const comfortable = analyse(f.plan, withoutChampions(f.inputs.candidates, burnedBefore(filed, cells, i)), undefined, f.inputs.comfort)
    const picked = draftChampions(cell)
    const keeps = comfortable.open
      ? (Object.values(comfortable.best).filter(Boolean) as string[])
        .filter(c => !picked.includes(c) && lean[i].has(c))
        .map(c => ({ champion: c, games: lean[i].get(c)!.games.filter(game => {
          const j = filed.findIndex(f => f.game === game)
          const candidates = withoutChampions(filed[j].inputs.candidates, burnedBefore(filed, cells, j))
          return filed[j].plan.requires.some(req => carriers(req, candidates).some(carrier => carrier.champion === c))
        }) }))
        .filter(keep => keep.games.length > 0)
      : []
    steps.push({ game, plan: f.plan, cell, alone, costs, keeps })
  }
  return steps
}

function burnedBefore(filed: Filed[], cells: Cell[], i: number) {
  const gone = new Set<string>()
  for (let k = 0; k < i; k++) for (const c of draftChampions(cells[k])) gone.add(c)
  return gone
}

export type Score = { floor: number; total: number; breadth: number }
export type Suggestion = Score & { order: Order; steps: BurnStep[]; explored: number }

const higher = (a: Score, b: Score) => a.floor - b.floor || a.total - b.total || (Math.abs(a.breadth - b.breadth) > 1e-9 ? a.breadth - b.breadth : 0)

/** Complete orders kept for the final comparison. */
const FINALISTS = 30

/**
 * The order in which the weakest game keeps the most bans to close; among those, the most bans in
 * total, then the most drafts left (summed log10 of each game's draft count).
 *
 * The search walks the games depth-first with each game's most comfortable draft burned, trying first
 * the plans that thin most by the last game, so fragile plans are spent early and deep ones kept. A bar
 * on the weakest game starts at the best it could reach with no planned burns and drops one ban at a
 * time, with `budget` plan checks each, until orders are found and once more below. The finalists, and
 * the order a staff gets by playing its deepest plan at each game (each draft played forward as the app
 * shows it), are then played forward exactly as the app shows them, each draft steered away from what
 * later plans need, and the best of those is the answer: never shallower than the best plan first.
 */
export async function suggest(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[] = [], plans: Plan[] = PLANS,
  { budget = 700, yieldEvery = 40, theirBurns, distinct = false }: Options & { budget?: number; yieldEvery?: number; distinct?: boolean } = {}): Promise<Suggestion | null> {
  const start = firstOpenGame(series)
  const last = series.bestOf
  if (start > last || !plans.length) return null
  const games = Array.from({ length: last - start + 1 }, (_, i) => ({ game: start + i, ...plannedInputs(pack, series, team, start + i, constraints, theirBurns) }))
  const byId = new Map(plans.map(p => [p.id, p]))
  let explored = 0
  const cache = new Map<string, { d: number; breadth: number; picked: string[] }>()
  const evaluate = async (index: number, plan: Plan, gone: ReadonlySet<string>) => {
    const key = `${index}|${plan.id}|${[...gone].sort().join(',')}`
    const hit = cache.get(key)
    if (hit) return hit
    explored++
    if (explored % yieldEvery === 0) await new Promise(resolve => setTimeout(resolve, 0))
    const { inputs } = games[index]
    const cell = cellOf(plan, start + index, withoutChampions(inputs.candidates, gone), inputs.comfort, inputs.locked)
    const out = { d: depth(cell), breadth: Math.log10(cell.drafts + 1), picked: draftChampions(cell) }
    cache.set(key, out)
    return out
  }
  const none = new Set<string>()
  const alone: number[][] = []
  for (let i = 0; i < games.length; i++) {
    const row: number[] = []
    for (const plan of plans) row.push((await evaluate(i, plan, none)).d)
    alone.push(row)
  }
  const lastRow = alone[alone.length - 1]
  const tryOrder = plans.map((p, i) => ({ p, i })).sort((a, b) => lastRow[a.i] - lastRow[b.i]).map(x => x.p)
  const upper = Math.min(...alone.map(row => Math.max(...row)))
  const finalists = new Map<string, { order: Order; total: number; breadth: number }>()
  let bars = 0
  for (let bar = upper; bar >= 1 && bars < 2; bar--) {
    const stop = explored + budget
    const walk = async (index: number, gone: ReadonlySet<string>, chosen: Order, total: number, breadth: number): Promise<void> => {
      if (explored > stop) return
      if (index === games.length) {
        finalists.set(Object.values(chosen).join('|'), { order: { ...chosen }, total, breadth })
        return
      }
      for (const plan of tryOrder) {
        if (distinct && Object.values(chosen).includes(plan.id)) continue
        const step = await evaluate(index, plan, gone)
        if (step.d < bar) continue
        await walk(index + 1, new Set([...gone, ...step.picked]), { ...chosen, [start + index]: plan.id }, total + step.d, breadth + step.breadth)
      }
    }
    await walk(0, none, {}, 0, 0)
    if (finalists.size) bars++
  }
  const played = (order: Order): Score => {
    const { cells } = playForward(games.map(g => ({ ...g, plan: byId.get(order[g.game])! })))
    return scoreOf(cells.map(cell => ({ cell })))
  }
  const candidates = [...finalists.values()].sort((a, b) => b.total - a.total || b.breadth - a.breadth).slice(0, FINALISTS).map(f => f.order)
  // what a staff gets by playing its deepest plan at each game, each draft played forward as the app shows it:
  // always a candidate, so the answer is never shallower than the best plan first
  const bestNow: Order = {}
  for (let i = 0; i < games.length; i++) {
    let pick = ''
    let key = [-1, -1]
    for (const plan of plans) {
      if (distinct && Object.values(bestNow).includes(plan.id)) continue
      const cell = playForward(games.slice(0, i + 1).map((g, k) => ({ ...g, plan: k === i ? plan : byId.get(bestNow[g.game])! }))).cells[i]
      if (depth(cell) > key[0] || (depth(cell) === key[0] && cell.drafts > key[1])) { key = [depth(cell), cell.drafts]; pick = plan.id }
      explored++
    }
    if (!pick) break
    bestNow[start + i] = pick
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (Object.keys(bestNow).length === games.length) candidates.push(bestNow)
  let best: { order: Order; score: Score } | null = null
  for (const order of candidates) {
    const score = played(order)
    if (score.floor > 0 && (!best || higher(score, best.score) > 0)) best = { order, score }
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (!best) return null
  const steps = burnOrder(pack, series, team, best.order, constraints, plans, { theirBurns })
  return { order: best.order, ...scoreOf(steps), steps, explored }
}

/** One game of an order as a staff would play it without looking ahead. */
export type Greedy = { game: number; plan: string; depth: number }

/**
 * What most staffs do by default: each game plays the deepest plan still unused, with its most comfortable
 * draft and no thought for later games. Same pools, limits and likely burns as the burn order, so the two
 * can be read side by side.
 */
export function deepestFirst(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[] = [], plans: Plan[] = PLANS, { theirBurns }: Options = {}): Greedy[] {
  const gone = new Set<string>()
  const used = new Set<string>()
  const out: Greedy[] = []
  for (let game = firstOpenGame(series); game <= series.bestOf; game++) {
    const { inputs } = plannedInputs(pack, series, team, game, constraints, theirBurns)
    const candidates = withoutChampions(inputs.candidates, gone)
    let best: Cell | null = null
    for (const plan of plans) {
      if (used.has(plan.id)) continue
      const cell = cellOf(plan, game, candidates, inputs.comfort, inputs.locked)
      if (!best || depth(cell) > depth(best) || (depth(cell) === depth(best) && cell.drafts > best.drafts)) best = cell
    }
    if (!best) break
    used.add(best.plan)
    for (const c of draftChampions(best)) gone.add(c)
    out.push({ game, plan: best.plan, depth: depth(best) })
  }
  return out
}

/**
 * An order for a matchup nobody has planned: the suggested one; when thin pools leave some game with
 * nothing, the same with plans allowed twice; failing that, the games that still have a plan.
 */
export async function suggestAny(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[] = [], plans: Plan[] = PLANS, options: Options & { distinct?: boolean } = {}): Promise<Order> {
  const found = await suggest(pack, series, team, constraints, plans, options) ?? (options.distinct ? await suggest(pack, series, team, constraints, plans, { ...options, distinct: false }) : null)
  return found?.order ?? Object.fromEntries(deepestFirst(pack, series, team, constraints, plans, options).filter(g => g.depth > 0).map(g => [g.game, g.plan]))
}

/** The score of a filed order, as `suggest` ranks orders (games without a plan count as closed). */
export function scoreOf(steps: readonly Pick<BurnStep, 'cell'>[]): Score {
  const ds = steps.map(s => depth(s.cell))
  return {
    floor: ds.length ? Math.min(...ds) : 0,
    total: ds.reduce((a, b) => a + b, 0),
    breadth: steps.reduce((a, s) => a + (s.cell?.open ? Math.log10(s.cell.drafts + 1) : 0), 0),
  }
}

/** One sentence per filed game, for the strip and the Brief. */
export function stepLine(step: BurnStep, other: string, short: (id: string) => string): string {
  if (!step.plan || !step.cell) return `Game ${step.game}: no plan filed.`
  const c = step.cell
  const state = !c.open ? 'no draft left once your earlier drafts are burned'
    : c.bans === null ? `${other} needs more than five bans to close it`
      : `${other} closes it with ${c.bans} ban${c.bans === 1 ? '' : 's'}`
  const lost = step.alone && depth(step.alone) > depth(c) ? ` (${depthText(depth(step.alone))} before planned and likely burns)` : ''
  const cost = step.costs[0]
  const costs = cost
    ? ` Its draft takes ${cost.champions.length ? cost.champions.join(' and ') : 'champions'} from Game ${cost.game}'s ${short(cost.plan).toLowerCase()}: ${depthText(cost.before)} bans to ${depthText(cost.after)}.`
    : ''
  return `Game ${step.game}, ${step.plan.short.toLowerCase()}: ${state}${lost}.${costs}`
}
