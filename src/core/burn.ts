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
export const SELF_BURN = { share: 0.522, low: 0.508, high: 0.533, series: 277 }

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

/**
 * From simulated series starts: for each team and later game, the share of the series reaching that
 * game in which the team had picked each champion since the current game began.
 */
export function burnsFrom(starts: readonly SeriesState[], series: SeriesState) {
  const out: Record<string, Record<number, Record<string, number>>> = {}
  const reached: Record<number, number> = {}
  const real = series.games.length - 1
  for (const s of starts) {
    const game = s.games.length
    reached[game] = (reached[game] ?? 0) + 1
    for (const g of s.games.slice(real, -1)) {
      for (const a of g.actions) {
        if (a.kind !== 'pick') continue
        const row = ((out[a.team] ??= {})[game] ??= {})
        row[a.champion] = (row[a.champion] ?? 0) + 1
      }
    }
  }
  for (const team of Object.keys(out)) {
    for (const game of Object.keys(out[team]).map(Number)) {
      for (const c of Object.keys(out[team][game])) out[team][game][c] = Math.round((out[team][game][c] / reached[game]) * 1000) / 1000
    }
  }
  return out
}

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

export type Options = { theirBurns?: Record<number, readonly string[]> }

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
  { theirBurns }: Options = {}): BurnStep[] {
  const start = firstOpenGame(series)
  const byId = new Map(plans.map(p => [p.id, p]))
  const filed: Filed[] = []
  for (let game = start; game <= series.bestOf; game++) {
    const plan = byId.get(order[game] ?? '')
    if (plan) filed.push({ game, plan, ...plannedInputs(pack, series, team, game, constraints, theirBurns) })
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

const better = (a: Omit<Score, 'floor'>, b: Omit<Score, 'floor'> | null) => !b || a.total > b.total || (a.total === b.total && a.breadth > b.breadth + 1e-9)

/**
 * The order in which the weakest game keeps the most bans to close; among those, the most bans in
 * total, then the most drafts left (summed log10 of each game's draft count). The bar starts at the
 * best the weakest game could reach with no planned burns and drops one ban at a time; for each bar
 * a depth-first search tries at each game the plans that thin most by the last game first, so
 * fragile plans are spent early and deep ones kept. Each bar gets `budget` plan checks.
 */
export async function suggest(pack: Pack, series: SeriesState, team: string, constraints: readonly Constraint[] = [], plans: Plan[] = PLANS,
  { budget = 500, yieldEvery = 40, theirBurns, distinct = false }: Options & { budget?: number; yieldEvery?: number; distinct?: boolean } = {}): Promise<Suggestion | null> {
  const start = firstOpenGame(series)
  const last = series.bestOf
  if (start > last || !plans.length) return null
  const inputs = Array.from({ length: last - start + 1 }, (_, i) => plannedInputs(pack, series, team, start + i, constraints, theirBurns).inputs)
  let explored = 0
  const cache = new Map<string, { d: number; breadth: number; picked: string[] }>()
  const evaluate = async (index: number, plan: Plan, gone: ReadonlySet<string>) => {
    const key = `${index}|${plan.id}|${[...gone].sort().join(',')}`
    const hit = cache.get(key)
    if (hit) return hit
    explored++
    if (explored % yieldEvery === 0) await new Promise(resolve => setTimeout(resolve, 0))
    const inp = inputs[index]
    const cell = cellOf(plan, start + index, withoutChampions(inp.candidates, gone), inp.comfort, inp.locked)
    const out = { d: depth(cell), breadth: Math.log10(cell.drafts + 1), picked: draftChampions(cell) }
    cache.set(key, out)
    return out
  }
  const none = new Set<string>()
  const alone: number[][] = []
  for (let i = 0; i < inputs.length; i++) {
    const row: number[] = []
    for (const plan of plans) row.push((await evaluate(i, plan, none)).d)
    alone.push(row)
  }
  const lastRow = alone[alone.length - 1]
  const tryOrder = plans.map((p, i) => ({ p, i })).sort((a, b) => lastRow[a.i] - lastRow[b.i]).map(x => x.p)
  const upper = Math.min(...alone.map(row => Math.max(...row)))
  for (let bar = upper; bar >= 1; bar--) {
    let found: { order: Order; total: number; breadth: number } | null = null
    const stop = explored + budget
    const walk = async (index: number, gone: ReadonlySet<string>, chosen: Order, total: number, breadth: number): Promise<void> => {
      if (explored > stop) return
      if (index === inputs.length) {
        if (better({ total, breadth }, found)) found = { order: { ...chosen }, total, breadth }
        return
      }
      const f = found as { total: number } | null
      if (f && total + 6 * (inputs.length - index) < f.total) return
      for (const plan of tryOrder) {
        if (distinct && Object.values(chosen).includes(plan.id)) continue
        const step = await evaluate(index, plan, gone)
        if (step.d < bar) continue
        await walk(index + 1, new Set([...gone, ...step.picked]), { ...chosen, [start + index]: plan.id }, total + step.d, breadth + step.breadth)
      }
    }
    await walk(0, none, {}, 0, 0)
    const hit = found as { order: Order; total: number; breadth: number } | null
    if (hit) {
      // report the order as it plays with steering, which is what the strip shows
      const steps = burnOrder(pack, series, team, hit.order, constraints, plans, { theirBurns })
      return { order: hit.order, ...scoreOf(steps), steps, explored }
    }
  }
  return null
}

/** The score of a filed order, as `suggest` ranks orders (games without a plan count as closed). */
export function scoreOf(steps: BurnStep[]): Score {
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
