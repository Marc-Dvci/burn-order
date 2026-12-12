import { habitShare, inputsFor } from './board'
import { ROLES, type Pack } from './pack'
import { analyse, bansToClose, PLANS, type Candidates, type Plan } from './plans'
import { nextTurn, type SeriesState } from './series'

/**
 * The ban what-if: what any set of bans does to the other team's plans in the game being drafted, and
 * which set hurts them most. A coach has three bans in the opening phase and eight plans in front of
 * them; the same champion can hold up several of those plans at once.
 */

export type BanEffect = {
  plan: string
  /** How often the team runs the plan at this stage of a series. */
  weight: number
  /** Bans to close the plan, 0 (closed) to 6 (more than five), before and after. */
  before: number
  after: number
  /** Share of the plan's drafts the bans remove. */
  drafts: number
}
/** Sets are compared by the depth they take, weighted by how often each plan is run, then by the drafts they remove. */
export type Score = { depth: number; drafts: number }
export type BanPlan = { champions: string[]; effects: BanEffect[]; score: Score }

const EPSILON = 1e-9
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byScore = (a: Score, b: Score) =>
  Math.abs(a.depth - b.depth) >= EPSILON ? b.depth - a.depth : Math.abs(a.drafts - b.drafts) >= EPSILON ? b.drafts - a.drafts : 0

/** One game prepared once: every plan's answer is remembered per set of champions that touches it. */
class Game {
  readonly pool: string[]
  private readonly rows: { plan: Plan; weight: number; present: Set<string>; known: Map<string, { depth: number; drafts: number }> }[]
  private readonly inputs: ReturnType<typeof inputsFor>
  private readonly singles = new Map<string, Score>()

  constructor(pack: Pack, series: SeriesState, team: string, plans: readonly Plan[]) {
    this.inputs = inputsFor(pack, series, team, series.games.length - 1)
    const locked = new Set(this.inputs.locked)
    this.pool = [...new Set(ROLES.flatMap(role => [...(this.inputs.candidates[role] ?? [])]))].filter(c => !locked.has(c)).sort(byName)
    const share = habitShare(pack, team, series.games.length)
    const present = new Set(this.pool)
    this.rows = plans.map(plan => ({ plan, weight: share[plan.id] ?? 0, present, known: new Map() }))
  }

  private state(row: Game['rows'][number], bans: readonly string[]) {
    const gone = new Set(bans.filter(c => row.present.has(c)))
    const key = [...gone].sort(byName).join('|')
    let hit = row.known.get(key)
    if (!hit) {
      const candidates: Candidates = {}
      for (const role of ROLES) candidates[role] = (this.inputs.candidates[role] ?? []).filter(c => !gone.has(c))
      const { drafts } = analyse(row.plan, candidates)
      hit = { drafts, depth: drafts ? bansToClose(row.plan, candidates, undefined, this.inputs.locked).bans ?? 6 : 0 }
      row.known.set(key, hit)
    }
    return hit
  }

  effects(bans: readonly string[]): BanPlan {
    const effects = this.rows.map((row): BanEffect => {
      const before = this.state(row, [])
      const after = this.state(row, bans)
      return { plan: row.plan.id, weight: row.weight, before: before.depth, after: after.depth, drafts: before.drafts ? (before.drafts - after.drafts) / before.drafts : 0 }
    })
    // a plan they have never run still counts a little, so the answer stays defined for a team with no drafts on record
    const score = { depth: 0, drafts: 0 }
    for (const e of effects) {
      score.depth += (e.weight + 0.01) * (e.before - e.after)
      score.drafts += (e.weight + 0.01) * e.drafts
    }
    return { champions: [...bans], effects, score }
  }

  private alone(champion: string) {
    let score = this.singles.get(champion)
    if (!score) this.singles.set(champion, score = this.effects([champion]).score)
    return score
  }

  /** Champions by what banning each one alone does, most harmful first. */
  ranked(champions: readonly string[] = this.pool) {
    return [...champions].sort((a, b) => byScore(this.alone(a), this.alone(b)) || byName(a, b))
  }
}

/** What banning these champions now does to each of the team's plans. */
export function banEffects(pack: Pack, series: SeriesState, team: string, bans: readonly string[], plans: readonly Plan[] = PLANS): BanPlan {
  const game = new Game(pack, series, team, plans)
  const real = [...new Set(bans)].filter(c => game.pool.includes(c))
  return { ...game.effects(real), champions: game.ranked(real) }
}

/** The bans that hurt most alone, for a coach to pick from. */
export function rankBans(pack: Pack, series: SeriesState, team: string, plans: readonly Plan[] = PLANS, limit = 10): string[] {
  return nextTurn(series) ? new Game(pack, series, team, plans).ranked().slice(0, limit) : []
}

/** The set of `count` bans that hurts most, tried exhaustively over the `shortlist` champions that hurt most alone. */
export function bestBans(pack: Pack, series: SeriesState, team: string, count: number, plans: readonly Plan[] = PLANS, shortlist = 10): BanPlan | null {
  if (!(count >= 1) || !Number.isFinite(count) || !nextTurn(series)) return null
  const game = new Game(pack, series, team, plans)
  const size = Math.min(5, Math.floor(count), game.pool.length)
  if (!size) return null
  const candidates = game.ranked().slice(0, Math.max(size, Math.floor(shortlist)))
  let best: BanPlan | null = null
  let names = ''
  const walk = (start: number, chosen: string[]) => {
    if (chosen.length === size) {
      const result = game.effects(chosen)
      const key = [...chosen].sort(byName).join('|')
      const order = best ? byScore(result.score, best.score) : -1
      if (order < 0 || (order === 0 && key < names)) { best = result; names = key }
      return
    }
    for (let i = start; i <= candidates.length - (size - chosen.length); i++) walk(i + 1, [...chosen, candidates[i]])
  }
  walk(0, [])
  return best
}
