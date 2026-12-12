import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ROLES, type Role } from '../../src/core/pack'
import { bansToClose, isOpen, TRAIT_INFO, TRAITS, type Candidates, type Plan, type Requirement, type Test } from '../../src/core/plans'

/**
 * The plan editor lets a coach write any plan, so the fewest-bans search must stay exact beyond the eight
 * shipped plans. Random plans (classes or measured traits, one to three needs, counts of one or two, any
 * roles) on random small pools, against brute force over every ban set of up to three champions.
 */

const champions = Object.keys(TRAITS).sort()
const tags = [...new Set(Object.values(TRAITS).flatMap(t => t.tags))].sort()

const test: fc.Arbitrary<Test> = fc.oneof(
  fc.uniqueArray(fc.constantFrom(...tags), { minLength: 2, maxLength: 5 }).map(tag => ({ tag })),
  fc.record({ trait: fc.constantFrom(...TRAIT_INFO.map(t => t.id)), min: fc.integer({ min: 5, max: 60 }) }),
)
const requirement: fc.Arbitrary<Requirement> = fc.record({
  roles: fc.uniqueArray(fc.constantFrom(...ROLES), { minLength: 1, maxLength: 3 }),
  count: fc.integer({ min: 1, max: 2 }),
  test,
}).map(r => ({ id: "need", label: "need", roles: r.roles as Role[], count: r.count, test: r.test, evidence: "tag" as const }))
const plan: fc.Arbitrary<Plan> = fc.array(requirement, { minLength: 1, maxLength: 3 })
  .map(requires => ({ id: 'coach', name: 'Coach plan', short: 'Coach', does: '', requires: requires.map((r, i) => ({ ...r, id: `need-${i}` })), choices: [] }))
// small pools, with flex champions shared between roles
const pools: fc.Arbitrary<Candidates> = fc.tuple(...ROLES.map(() => fc.uniqueArray(fc.constantFrom(...champions.slice(0, 90)), { minLength: 2, maxLength: 7 })))
  .map(lists => Object.fromEntries(ROLES.map((r, i) => [r, lists[i]])) as Candidates)

function bruteForce(p: Plan, candidates: Candidates, limit: number): number | null {
  const all = [...new Set(ROLES.flatMap(r => candidates[r] ?? []))].sort()
  const without = (gone: Set<string>): Candidates => Object.fromEntries(ROLES.map(r => [r, (candidates[r] ?? []).filter(c => !gone.has(c))]))
  if (!isOpen(p, candidates)) return 0
  const walk = (start: number, chosen: string[], k: number): boolean => {
    if (chosen.length === k) return !isOpen(p, without(new Set(chosen)))
    for (let i = start; i < all.length; i++) if (walk(i + 1, [...chosen, all[i]], k)) return true
    return false
  }
  for (let k = 1; k <= limit; k++) if (walk(0, [], k)) return k
  return null
}

describe('the fewest bans to close a coach-written plan', () => {
  it('equals brute force over every ban set of up to three champions', () => {
    fc.assert(fc.property(plan, pools, (p, candidates) => {
      expect(bansToClose(p, candidates, TRAITS, [], 3).bans).toBe(bruteForce(p, candidates, 3))
    }), { seed: 20261211, numRuns: 400 })
  })

  it('equals brute force up to five bans, the most the board answers, on deep pools that share champions', () => {
    // needs that most champions meet, on pools of four to six per role drawn from 18 champions: answers of 4 and 5 bans
    // (about two thirds of the runs), where the search's pruning matters most
    const broad: fc.Arbitrary<Test> = fc.oneof(
      { arbitrary: fc.constant<Test>({ tag: ['melee', 'ranged'] }), weight: 3 },
      { arbitrary: fc.uniqueArray(fc.constantFrom(...tags), { minLength: 3, maxLength: 9 }).map(tag => ({ tag })), weight: 1 },
    )
    const need: fc.Arbitrary<Requirement> = fc.record({ roles: fc.uniqueArray(fc.constantFrom(...ROLES), { minLength: 1, maxLength: 3 }), count: fc.integer({ min: 1, max: 2 }), test: broad })
      .map(r => ({ id: 'need', label: 'need', roles: r.roles as Role[], count: r.count, test: r.test, evidence: 'tag' as const }))
    const deepPlan: fc.Arbitrary<Plan> = fc.array(need, { minLength: 1, maxLength: 2 })
      .map(requires => ({ id: 'coach', name: 'Coach plan', short: 'Coach', does: '', requires: requires.map((r, i) => ({ ...r, id: `need-${i}` })), choices: [] }))
    const deep: fc.Arbitrary<Candidates> = fc.tuple(...ROLES.map(() => fc.uniqueArray(fc.constantFrom(...champions.slice(0, 18)), { minLength: 4, maxLength: 6 })))
      .map(lists => Object.fromEntries(ROLES.map((r, i) => [r, lists[i]])) as Candidates)
    fc.assert(fc.property(deepPlan, deep, (p, candidates) => {
      expect(bansToClose(p, candidates, TRAITS, [], 5).bans).toBe(bruteForce(p, candidates, 5))
    }), { seed: 20261213, numRuns: 300 })
  })

  it('returns a closing set that really closes the plan', () => {
    fc.assert(fc.property(plan, pools, (p, candidates) => {
      const answer = bansToClose(p, candidates, TRAITS, [], 3)
      if (answer.bans === null || answer.bans === 0) return
      expect(answer.champions.length).toBe(answer.bans)
      const gone = new Set(answer.champions)
      expect(isOpen(p, Object.fromEntries(ROLES.map(r => [r, (candidates[r] ?? []).filter(c => !gone.has(c))])))).toBe(false)
    }), { seed: 20261212, numRuns: 400 })
  })
})
