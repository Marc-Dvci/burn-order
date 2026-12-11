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

const signature = (plan: Plan, champion: string, role: Role, traits: Traits) =>
  plan.requires.map(req => (req.roles.includes(role) && passes(req.test, champion, role, traits) ? 1 : 0))

const unique = (list: readonly string[] | undefined) => [...new Set(list ?? [])]

export type Answer = { open: boolean; drafts: number; best: Partial<Record<Role, string>>; comfort: number }

/** Is the plan open with these candidates? Count its drafts and find the most comfortable one. */
export function analyse(plan: Plan, candidates: Candidates, traits: Traits = TRAITS, comfort: Comfort = {}): Answer {
  const reqs = plan.requires
  const need = reqs.map(r => r.count)
  const lists = ROLES.map(role => unique(candidates[role]))
  const seen = new Map<string, number>()
  for (const list of lists) for (const c of list) seen.set(c, (seen.get(c) ?? 0) + 1)
  const flex = new Set([...seen].filter(([, n]) => n > 1).map(([c]) => c))
  const sigs = lists.map((list, i) => list.map(c => signature(plan, c, ROLES[i], traits)))
  const score = lists.map((list, i) => list.map(c => comfort[ROLES[i]]?.[c] ?? 0))
  const reach: number[][] = Array.from({ length: ROLES.length + 1 }, () => reqs.map(() => 0))
  for (let i = ROLES.length - 1; i >= 0; i--) {
    reqs.forEach((req, j) => { reach[i][j] = reach[i + 1][j] + (req.roles.includes(ROLES[i]) && sigs[i].some(s => s[j]) ? 1 : 0) })
  }
  const memo = new Map<string, [number, number, number[]]>()
  const go = (i: number, have: number[], used: string[]): [number, number, number[]] => {
    if (have.some((h, j) => h + reach[i][j] < need[j])) return [0, -Infinity, []]
    if (i === ROLES.length) return [1, 0, []]
    const key = `${i}|${have.join(',')}|${used.join(',')}`
    const hit = memo.get(key)
    if (hit) return hit
    let total = 0, best = -Infinity, pick: number[] = []
    const groups = new Map<string, number[]>()
    lists[i].forEach((c, k) => {
      if (used.includes(c)) return
      const g = `${sigs[i][k].join('')}|${flex.has(c) ? 1 : 0}`
      groups.set(g, [...(groups.get(g) ?? []), k])
    })
    for (const [g, members] of groups) {
      const sig = sigs[i][members[0]]
      const next = have.map((h, j) => Math.min(need[j], h + sig[j]))
      if (g.endsWith('|1')) {
        for (const k of members) {
          const [n, b, p] = go(i + 1, next, [...used, lists[i][k]].sort())
          total += n
          if (n && b + score[i][k] > best) { best = b + score[i][k]; pick = [k, ...p] }
        }
      } else {
        const [n, b, p] = go(i + 1, next, used)
        if (n) {
          total += n * members.length
          const k = members.reduce((a, m) => (score[i][m] > score[i][a] ? m : a), members[0])
          if (b + score[i][k] > best) { best = b + score[i][k]; pick = [k, ...p] }
        }
      }
    }
    const out: [number, number, number[]] = [total, best, pick]
    memo.set(key, out)
    return out
  }
  const [total, best, pick] = go(0, reqs.map(() => 0), [])
  if (!total) return { open: false, drafts: 0, best: {}, comfort: 0 }
  const draft: Partial<Record<Role, string>> = {}
  ROLES.forEach((role, i) => { draft[role] = lists[i][pick[i]] })
  return { open: true, drafts: total, best: draft, comfort: best }
}

/** One plan against fixed candidate lists, prepared once so many ban sets can be tried fast. */
class Board {
  readonly reqs: Requirement[]
  readonly need: number[]
  readonly lists: string[][]
  readonly sigs: number[][][]
  readonly order: number[][]
  readonly flex: Set<string>

  constructor(plan: Plan, candidates: Candidates, traits: Traits) {
    this.reqs = plan.requires
    this.need = this.reqs.map(r => r.count)
    this.lists = ROLES.map(role => unique(candidates[role]))
    this.sigs = this.lists.map((list, i) => list.map(c => signature(plan, c, ROLES[i], traits)))
    const sum = (s: number[]) => s.reduce((a, b) => a + b, 0)
    // stable sort, like Python's sorted: champions meeting more requirements first
    this.order = this.lists.map((list, i) => list.map((_, k) => k).sort((a, b) => sum(this.sigs[i][b]) - sum(this.sigs[i][a]) || a - b))
    const seen = new Map<string, number>()
    for (const list of this.lists) for (const c of list) seen.set(c, (seen.get(c) ?? 0) + 1)
    this.flex = new Set([...seen].filter(([, n]) => n > 1).map(([c]) => c))
  }

  /** One open draft (champion per role, in ROLES order) avoiding `removed`, or null. */
  witness(removed: ReadonlySet<string> = new Set()): string[] | null {
    const { reqs, need, lists, sigs, flex } = this
    const alive = lists.map((list, i) => this.order[i].filter(k => !removed.has(list[k])))
    const reach: number[][] = Array.from({ length: ROLES.length + 1 }, () => reqs.map(() => 0))
    for (let i = ROLES.length - 1; i >= 0; i--) {
      reqs.forEach((req, j) => { reach[i][j] = reach[i + 1][j] + (req.roles.includes(ROLES[i]) && alive[i].some(k => sigs[i][k][j]) ? 1 : 0) })
    }
    const dead = new Set<string>()
    const go = (i: number, have: number[], used: string[]): string[] | null => {
      if (have.some((h, j) => h + reach[i][j] < need[j])) return null
      if (i === ROLES.length) return []
      const key = `${i}|${have.join(',')}|${used.join(',')}`
      if (dead.has(key)) return null
      const tried = new Set<string>()
      for (const k of alive[i]) {
        const c = lists[i][k]
        const sig = sigs[i][k].join('')
        if (used.includes(c) || (tried.has(sig) && !flex.has(c))) continue
        if (!flex.has(c)) tried.add(sig)
        const next = have.map((h, j) => Math.min(need[j], h + sigs[i][k][j]))
        const rest = go(i + 1, next, flex.has(c) ? [...used, c].sort() : used)
        if (rest) return [c, ...rest]
      }
      dead.add(key)
      return null
    }
    return go(0, reqs.map(() => 0), [])
  }

  /** Bans that surely close the plan: empty its thinnest role or requirement. */
  upperBound(locked: ReadonlySet<string>) {
    let best = Math.min(...this.lists.map(list => (list.some(c => locked.has(c)) ? 1e6 : list.length)))
    this.reqs.forEach((req, j) => {
      const meet = this.meeting(j)
      const have = [...meet].filter(c => locked.has(c)).length
      if (have < this.need[j]) best = Math.min(best, Math.max(0, meet.size - have - (this.need[j] - have) + 1))
    })
    return best
  }

  meeting(j: number) {
    const out = new Set<string>()
    ROLES.forEach((role, i) => {
      if (this.reqs[j].roles.includes(role)) this.lists[i].forEach((c, k) => { if (this.sigs[i][k][j]) out.add(c) })
    })
    return out
  }

  closingSet(locked: ReadonlySet<string>, ub: number): string[] {
    for (const list of this.lists) {
      if (!list.some(c => locked.has(c)) && list.length === ub) return [...list]
    }
    for (let j = 0; j < this.reqs.length; j++) {
      const meet = [...this.meeting(j)]
      const free = meet.filter(c => !locked.has(c))
      const have = meet.length - free.length
      if (have < this.need[j] && free.length - (this.need[j] - have) + 1 === ub) return free.slice(0, ub)
    }
    return []
  }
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
  if (!board.witness()) return { bans: 0, champions: [] }
  const ub = board.upperBound(fixed)
  const failed = new Set<string>()
  const search = (removed: Set<string>, k: number): string[] | null => {
    const draft = board.witness(removed)
    if (!draft) return []
    const key = `${[...removed].sort().join(',')}|${k}`
    if (k === 0 || failed.has(key)) return null
    for (let i = 0; i < draft.length; i++) {
      const champion = draft[i]
      if (fixed.has(champion)) continue
      const kIdx = board.lists[i].indexOf(champion)
      const roleLeft = board.lists[i].filter(c => !removed.has(c)).length
      if (!board.sigs[i][kIdx].some(Boolean) && roleLeft > k + ROLES.length) continue
      const found = search(new Set([...removed, champion]), k - 1)
      if (found) return [champion, ...found]
    }
    failed.add(key)
    return null
  }
  for (let k = 1; k <= Math.min(limit, ub); k++) {
    if (k === ub) break
    const found = search(new Set(), k)
    if (found) return { bans: k, champions: found }
  }
  if (ub <= limit) return { bans: ub, champions: board.closingSet(fixed, ub) }
  return { bans: null, champions: [] }
}

/** Whether some draft from these candidates executes the plan (no counting, for many quick checks). */
export const isOpen = (plan: Plan, candidates: Candidates, traits: Traits = TRAITS) => new Board(plan, candidates, traits).witness() !== null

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
