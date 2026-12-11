import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { inputsFor } from '../../src/core/board'
import { burnOrder, depth, likelyBurns, type Order } from '../../src/core/burn'
import { type Pack } from '../../src/core/pack'
import { carriers, fits, PLANS } from '../../src/core/plans'
import { burned, fromShowcase } from '../../src/core/series'

const pack = packJson as unknown as Pack
const teams = pack.showcase!.teams
const seed = 20261204
const orderRuns = { seed, numRuns: 200 }
const shareRuns = { seed, numRuns: 1000 }
const planId = fc.option(fc.constantFrom(...PLANS.map(plan => plan.id)), { nil: null })
const champion = fc.constantFrom(...pack.champions)
const subset = fc.uniqueArray(champion, { maxLength: 30 })
const scenario = fc.record({
  game: fc.integer({ min: 1, max: 5 }),
  team: fc.constantFrom(...teams),
  plans: fc.tuple(planId, planId, planId, planId, planId),
  theirBurns: fc.tuple(subset, subset, subset, subset, subset),
})

describe('burn order properties', () => {
  it('respects real, filed and likely burns while explaining each plan and its trade-offs', () => {
    fc.assert(fc.property(scenario, ({ game, team, plans, theirBurns }) => {
      const series = fromShowcase(pack, game, 0)
      const order: Order = Object.fromEntries(plans.flatMap((id, i) => id ? [[i + 1, id]] : []))
      const extra = Object.fromEntries(theirBurns.map((list, i) => [i + 1, list]))
      const steps = burnOrder(pack, series, team, order, [], PLANS, { theirBurns: extra })
      const realBurns = burned(series)
      const seen = new Set<string>()

      expect(steps.map(step => step.game)).toEqual(Array.from({ length: 6 - game }, (_, i) => game + i))
      for (const step of steps) {
        const draft = Object.values(step.cell?.best ?? {}).filter((c): c is string => !!c)
        if (step.cell?.open) {
          expect(step.plan).not.toBeNull()
          expect(fits(step.plan!, step.cell.best)).toBe(true)
        }
        expect(depth(step.cell)).toBeLessThanOrEqual(depth(step.alone))
        for (const c of draft) {
          expect(realBurns.has(c)).toBe(false)
          expect(seen.has(c)).toBe(false)
          expect(extra[step.game]).not.toContain(c)
          seen.add(c)
        }
        for (const cost of step.costs) {
          const later = steps.find(s => s.game === cost.game)
          expect(cost.game).toBeGreaterThan(step.game)
          expect(later?.plan?.id).toBe(cost.plan)
          expect(cost.after).toBeLessThan(cost.before)
          for (const c of cost.champions) expect(draft).toContain(c)
        }
        for (const keep of step.keeps) {
          expect(draft).not.toContain(keep.champion)
          expect(keep.games.length).toBeGreaterThan(0)
          for (const laterGame of keep.games) {
            const later = steps.find(s => s.game === laterGame)
            expect(laterGame).toBeGreaterThan(step.game)
            expect(later?.plan).not.toBeNull()
            const candidates = inputsFor(pack, series, team, laterGame - 1).candidates
            expect(later!.plan!.requires.some(req => carriers(req, candidates).some(c => c.champion === keep.champion))).toBe(true)
            expect(extra[laterGame]).not.toContain(keep.champion)
            for (const intermediate of steps.filter(s => s.game > step.game && s.game < laterGame)) {
              expect(Object.values(intermediate.cell?.best ?? {})).not.toContain(keep.champion)
            }
          }
        }
      }
    }), orderRuns)
  }, 60000)
})

const share = fc.integer({ min: 1, max: 1000 }).map(n => n / 1000)
const shareRow = fc.uniqueArray(fc.tuple(champion, share), { selector: ([c]) => c, maxLength: 30 })

it('takes the rounded sum of shares per game, in descending share order', () => {
  fc.assert(fc.property(fc.tuple(shareRow, shareRow, shareRow, shareRow, shareRow), rows => {
    const shares = Object.fromEntries(rows.map((row, i) => [i + 1, Object.fromEntries(row)]))
    const result = likelyBurns(shares)
    for (const [index, row] of rows.entries()) {
      const ranked = [...row].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      const count = Math.round(ranked.reduce((sum, [, p]) => sum + p, 0))
      expect(result[index + 1]).toHaveLength(count)
      expect(result[index + 1]).toEqual(ranked.slice(0, count).map(([c]) => c))
    }
  }), shareRuns)
})