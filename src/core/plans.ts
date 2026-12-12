import plansJson from '../data/plans.json'
import traitsJson from '../data/traits.json'
import { ROLES, type Role } from './pack'

/**
 * Game plans as role requirements, and which plans a team's five players can still draft.
 * The Python twin is pipeline/plans.py; tests/fixtures/plans-parity.json pins both to the same answers.
 */

export type Test =
  | { any: Test[] }
  | { all: Test[] }
  | { tag: string[] }
  | { trait: string; min?: number; max?: number }

export type Evidence = 'pro' | 'soloq' | 'tag'
export type Requirement = { id: string; label: string; roles: Role[]; count: number; test: Test; evidence: Evidence }
export type Plan = { id: string; name: string; short: string; does: string; requires: Requirement[]; choices: string[] }
export type ChampionTraits = { tags: string[]; roles: Partial<Record<Role, { n: number; p: Record<string, number> }>> }
export type Traits = Record<string, ChampionTraits>

export const PLANS = plansJson.plans as unknown as Plan[]
export const EVIDENCE = plansJson.evidence as Record<Evidence, string>
export const TRAITS = traitsJson.champions as unknown as Traits
export const TRAIT_INFO = traitsJson.traits as { id: string; label: string; roles: Role[] }[]
export const TRAIT_SOURCE = traitsJson.source

export type Candidates = Partial<Record<Role, readonly string[]>>
export type Comfort = Partial<Record<Role, Record<string, number>>>

/** Whether a champion, played in a role, meets one requirement test. */
export function passes(test: Test, champion: string, role: Role, traits: Traits = TRAITS): boolean {
  if ('any' in test) return test.any.some(t => passes(t, champion, role, traits))
  if ('all' in test) return test.all.every(t => passes(t, champion, role, traits))
  const entry = traits[champion]
  if ('tag' in test) return test.tag.some(t => entry?.tags.includes(t) ?? false)
  const value = entry?.roles[role]?.p[test.trait]
  if (value === undefined) return false
  if (test.min !== undefined && value < test.min) return false
  if (test.max !== undefined && value > test.max) return false
  return true
}

const unique = (list: readonly string[] | undefined) => [...new Set(list ?? [])]

/** Which requirements a champion meets in a role, as bits, remembered per plan: the same question comes back thousands of times. */
const signatures = new WeakMap<Traits, WeakMap<Plan, Map<string, number>>>()
function signatureOf(plan: Plan, traits: Traits) {
  let byPlan = signatures.get(traits)
  if (!byPlan) signatures.set(traits, byPlan = new WeakMap())
  let known = byPlan.get(plan)
  if (!known) byPlan.set(plan, known = new Map())
  const table = known
  return (champion: string, role: Role) => {
    const key = `${role}|${champion}`
    let bits = table.get(key)
    if (bits === undefined) {
      bits = 0
      plan.requires.forEach((req, j) => { if (req.roles.includes(role) && passes(req.test, champion, role, traits)) bits! |= 1 << j })
      table.set(key, bits)
    }
    return bits
  }
}

const countBits = (bits: number) => { let n = 0; for (let b = bits; b; b &= b - 1) n++; return n }

export type Answer = { open: boolean; drafts: number; best: Partial<Record<Role, string>>; comfort: number }

/**
 * One plan against fixed candidate lists, prepared once so many ban sets can be tried fast. Champions
 * are numbered, what they meet is a bit mask, and the state of a partial draft (how far each
 * requirement is met, which flexible champions are used) is one number.
 */
class Board {
  readonly need: number[]
  readonly roles: boolean[][]
  readonly lists: string[][]
  readonly ids: number[][]
  readonly masks: number[][]
  readonly order: number[][]
  readonly flex: boolean[]
  readonly numbers = new Map<string, number>()
  private readonly radix: number[]
  private readonly states: number

  constructor(readonly plan: Plan, candidates: Candidates, traits: Traits) {
    const meets = signatureOf(plan, traits)
    this.need = plan.requires.map(r => r.count)
    this.roles = ROLES.map(role => plan.requires.map(r => r.roles.includes(role)))
    this.lists = ROLES.map(role => unique(candidates[role]))
    const seen: number[] = []
    this.ids = this.lists.map(list => list.map(c => {
      let id = this.numbers.get(c)
      if (id === undefined) this.numbers.set(c, id = this.numbers.size)
      seen[id] = (seen[id] ?? 0) + 1
      return id
    }))
    this.flex = seen.map(n => n > 1)
    this.masks = this.lists.map((list, i) => list.map(c => meets(c, ROLES[i])))
    // stable sort, like Python's sorted: champions meeting more requirements first
    this.order = this.masks.map(masks => masks.map((_, k) => k).sort((x, y) => countBits(masks[y]) - countBits(masks[x]) || x - y))
    let states = 1
    this.radix = this.need.map(n => { const r = states; states *= n + 1; return r })
    this.states = states
  }

  none() {
    return new Uint8Array(this.numbers.size)
  }

  /** How many champions each requirement can still gain from roles i to the last, one per role. */
  private reach(removed: Uint8Array) {
    const n = this.need.length
    const out: number[][] = Array.from({ length: ROLES.length + 1 }, () => new Array<number>(n).fill(0))
    for (let i = ROLES.length - 1; i >= 0; i--) {
      let met = 0
      for (let k = 0; k < this.ids[i].length; k++) if (!removed[this.ids[i][k]]) met |= this.masks[i][k]
      for (let j = 0; j < n; j++) out[i][j] = out[i + 1][j] + (this.roles[i][j] && met & (1 << j) ? 1 : 0)
    }
    return out
  }

  private short(have: number, reach: number[]) {
    for (let j = 0; j < this.need.length; j++) if (Math.floor(have / this.radix[j]) % (this.need[j] + 1) + reach[j] < this.need[j]) return true
    return false
  }

  /** The requirement counts after a champion that meets `bits`, each capped at what is needed. */
  private after(have: number, bits: number) {
    for (let j = 0; bits >> j; j++) if (bits & (1 << j) && Math.floor(have / this.radix[j]) % (this.need[j] + 1) < this.need[j]) have += this.radix[j]
    return have
  }

  /** One open draft (index of the champion per role, in ROLES order) avoiding `removed`, or null. */
  witness(removed: Uint8Array): number[] | null {
    const reach = this.reach(removed)
    const dead = new Set<string | number>()
    const pick = [0, 0, 0, 0, 0]
    const go = (i: number, have: number, used: number[]): boolean => {
      if (this.short(have, reach[i])) return false
      if (i === ROLES.length) return true
      const key = this.key(i, have, used)
      if (dead.has(key)) return false
      const ids = this.ids[i]
      const masks = this.masks[i]
      const tried: number[] = []
      for (const k of this.order[i]) {
        const id = ids[k]
        if (removed[id]) continue
        const flex = this.flex[id]
        if (used.includes(id) || (!flex && tried.includes(masks[k]))) continue
        if (!flex) tried.push(masks[k])
        pick[i] = k
        if (go(i + 1, this.after(have, masks[k]), flex ? [...used, id].sort((x, y) => x - y) : used)) return true
      }
      dead.add(key)
      return false
    }
    return go(0, 0, []) ? pick : null
  }

  /**
   * Whether more than `k` open drafts exist that share no bannable champion, starting from `draft`. Every
   * closing set has to hit each of them, so more than `k` such drafts means `k` bans are not enough.
   */
  outlasts(draft: number[], removed: Uint8Array, k: number, fixed: ReadonlySet<string>) {
    const gone = removed.slice()
    let next: number[] | null = draft
    for (let found = 1; next; found++) {
      if (found > k) return true
      let bannable = false
      next.forEach((at, i) => {
        if (fixed.has(this.lists[i][at])) return
        gone[this.ids[i][at]] = 1
        bannable = true
      })
      if (!bannable) return true
      next = this.witness(gone)
    }
    return false
  }

  private key(i: number, have: number, used: number[]): string | number {
    if (this.numbers.size > 126 || this.states > 4096) return `${i}|${have}|${used.join(',')}`
    let u = 0
    for (const id of used) u = u * 127 + id + 1
    return (u * this.states + have) * 6 + i
  }

  /** Every draft counted, and the most comfortable one. */
  analyse(comfort: Comfort): Answer {
    const removed = this.none()
    const reach = this.reach(removed)
    const score = this.lists.map((list, i) => list.map(c => comfort[ROLES[i]]?.[c] ?? 0))
    const groups = this.lists.map((_, i) => {
      const out = new Map<number, number[]>()
      this.ids[i].forEach((id, k) => {
        const g = this.masks[i][k] * 2 + (this.flex[id] ? 1 : 0)
        const members = out.get(g)
        if (members) members.push(k)
        else out.set(g, [k])
      })
      return [...out]
    })
    const memo = new Map<string | number, [number, number, number[]]>()
    const go = (i: number, have: number, used: number[]): [number, number, number[]] => {
      if (this.short(have, reach[i])) return [0, -Infinity, []]
      if (i === ROLES.length) return [1, 0, []]
      const key = this.key(i, have, used)
      const hit = memo.get(key)
      if (hit) return hit
      let total = 0, best = -Infinity, pick: number[] = []
      // groups in the order their first usable champion is listed, so ties fall the same way every time
      const live = used.length
        ? groups[i].map(([g, members]) => [g, members.filter(k => !used.includes(this.ids[i][k]))] as const).filter(([, m]) => m.length).sort((x, y) => x[1][0] - y[1][0])
        : groups[i]
      for (const [g, members] of live) {
        const next = this.after(have, g >> 1)
        if (g & 1) {
          for (const k of members) {
            const [n, b, p] = go(i + 1, next, [...used, this.ids[i][k]].sort((x, y) => x - y))
            total += n
            if (n && b + score[i][k] > best) { best = b + score[i][k]; pick = [k, ...p] }
          }
        } else {
          const [n, b, p] = go(i + 1, next, used)
          if (n) {
            total += n * members.length
            let k = members[0]
            for (const m of members) if (score[i][m] > score[i][k]) k = m
            if (b + score[i][k] > best) { best = b + score[i][k]; pick = [k, ...p] }
          }
        }
      }
      const out: [number, number, number[]] = [total, best, pick]
      memo.set(key, out)
      return out
    }
    const [total, best, pick] = go(0, 0, [])
    if (!total) return { open: false, drafts: 0, best: {}, comfort: 0 }
    const draft: Partial<Record<Role, string>> = {}
    ROLES.forEach((role, i) => { draft[role] = this.lists[i][pick[i]] })
    return { open: true, drafts: total, best: draft, comfort: best }
  }

  /** Bans that surely close the plan: empty its thinnest role or requirement. */
  upperBound(locked: ReadonlySet<string>) {
    let best = Math.min(...this.lists.map(list => (list.some(c => locked.has(c)) ? 1e6 : list.length)))
    this.need.forEach((need, j) => {
      const meet = this.meeting(j)
      const have = [...meet].filter(c => locked.has(c)).length
      if (have < need) best = Math.min(best, Math.max(0, meet.size - have - (need - have) + 1))
    })
    return best
  }

  meeting(j: number) {
    const out = new Set<string>()
    this.lists.forEach((list, i) => {
      if (this.roles[i][j]) list.forEach((c, k) => { if (this.masks[i][k] & (1 << j)) out.add(c) })
    })
    return out
  }

  closingSet(locked: ReadonlySet<string>, ub: number): string[] {
    for (const list of this.lists) {
      if (!list.some(c => locked.has(c)) && list.length === ub) return [...list]
    }
    for (let j = 0; j < this.need.length; j++) {
      const meet = [...this.meeting(j)]
      const free = meet.filter(c => !locked.has(c))
      const have = meet.length - free.length
      if (have < this.need[j] && free.length - (this.need[j] - have) + 1 === ub) return free.slice(0, ub)
    }
    return []
  }
}

/** Is the plan open with these candidates? Count its drafts and find the most comfortable one. */
export function analyse(plan: Plan, candidates: Candidates, traits: Traits = TRAITS, comfort: Comfort = {}): Answer {
  return new Board(plan, candidates, traits).analyse(comfort)
}

export type Closing = { bans: number | null; champions: string[] }

/**
 * The fewest champions the opponent must ban to close the plan, and one such set. `locked`
 * champions are already ours, so they cannot be banned; `bans` is null when more than `limit`
 * are needed. Any closing set removes a champion from every open draft, so the search branches
 * on the champions of one open draft, deepening one ban at a time, bounded by the thinnest role
 * or requirement.
 */
export function bansToClose(plan: Plan, candidates: Candidates, traits: Traits = TRAITS, locked: Iterable<string> = [], limit = 5): Closing {
  const fixed = new Set(locked)
  const board = new Board(plan, candidates, traits)
  const removed = board.none()
  if (!board.witness(removed)) return { bans: 0, champions: [] }
  const ub = board.upperBound(fixed)
  const left = board.ids.map(list => list.length)
  const failed = new Set<string>()
  const out: number[] = []
  const search = (k: number): string[] | null => {
    const draft = board.witness(removed)
    if (!draft) return []
    const key = `${[...out].sort((x, y) => x - y).join(',')}|${k}`
    if (k === 0 || failed.has(key)) return null
    const at = [...draft]
    if (board.outlasts(at, removed, k, fixed)) return null
    for (let i = 0; i < at.length; i++) {
      const champion = board.lists[i][at[i]]
      if (fixed.has(champion)) continue
      // a champion that meets no requirement is replaceable unless its role can run dry
      if (!board.masks[i][at[i]] && left[i] > k + ROLES.length) continue
      const id = board.ids[i][at[i]]
      removed[id] = 1
      out.push(id)
      board.ids.forEach((list, r) => { if (list.includes(id)) left[r]-- })
      const found = search(k - 1)
      board.ids.forEach((list, r) => { if (list.includes(id)) left[r]++ })
      out.pop()
      removed[id] = 0
      if (found) return [champion, ...found]
    }
    failed.add(key)
    return null
  }
  for (let k = 1; k <= Math.min(limit, ub); k++) {
    if (k === ub) break
    const found = search(k)
    if (found) return { bans: k, champions: found }
  }
  if (ub <= limit) return { bans: ub, champions: board.closingSet(fixed, ub) }
  return { bans: null, champions: [] }
}

/** Whether some draft from these candidates executes the plan (no counting, for many quick checks). */
export function isOpen(plan: Plan, candidates: Candidates, traits: Traits = TRAITS) {
  const board = new Board(plan, candidates, traits)
  return board.witness(board.none()) !== null
}

/** Whether a finished draft (role to champion) meets every requirement of the plan. */
export function fits(plan: Plan, draft: Partial<Record<Role, string>>, traits: Traits = TRAITS) {
  const candidates: Candidates = {}
  for (const role of ROLES) if (draft[role]) candidates[role] = [draft[role]!]
  return analyse(plan, candidates, traits).open
}

/** Every plan a finished draft can execute. */
export const plansOf = (draft: Partial<Record<Role, string>>, plans: Plan[] = PLANS, traits: Traits = TRAITS) =>
  plans.filter(p => fits(p, draft, traits)).map(p => p.id)

/** Candidates that meet a requirement, by role, for showing who carries a plan. */
export function carriers(req: Requirement, candidates: Candidates, traits: Traits = TRAITS) {
  const out: { role: Role; champion: string }[] = []
  for (const role of req.roles) for (const c of unique(candidates[role])) if (passes(req.test, c, role, traits)) out.push({ role, champion: c })
  return out
}
