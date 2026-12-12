import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { inputsFor } from '../../src/core/board'
import { banEffects, bestBans, type BanPlan, type Score } from '../../src/core/openers'
import { ROLES, type Pack, type PoolRow } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { fromShowcase, type SeriesState } from '../../src/core/series'

const pack = packJson as unknown as Pack
const teams = pack.showcase!.teams
const seed = 20261212
const epsilon = 1e-9

// Keep the exhaustive oracle small: four pools have two champions, and one has two to four.
const scenario = fc.constantFrom(...teams).chain(team => fc.integer({ min: 0, max: 4 }).chain(larger => {
  const rows = ROLES.map((role, i) => fc.shuffledSubarray(pack.plans!.pools[team][role]!.pool, {
    minLength: 2, maxLength: i === larger ? 4 : 2,
  }))
  return fc.tuple(...rows).map(pools => {
    const own = { ...pack.plans!.pools[team] }
    ROLES.forEach((role, i) => { own[role] = { ...own[role]!, pool: pools[i] } })
    const small: Pack = { ...pack, plans: { ...pack.plans!, pools: { ...pack.plans!.pools, [team]: own } } }
    return { small, team }
  })
}))

const candidatesFor = (small: Pack, series: SeriesState, team: string) => {
  const inputs = inputsFor(small, series, team, series.games.length - 1)
  const locked = new Set(inputs.locked)
  return [...new Set(ROLES.flatMap(role => [...(inputs.candidates[role] ?? [])]))].filter(c => !locked.has(c)).sort()
}

// Negative means a ranks ahead of b. Compare the numeric scores before alphabetical names.
function compareScores(a: Score, b: Score) {
  if (Math.abs(a.depth - b.depth) >= epsilon) return a.depth > b.depth ? -1 : 1
  if (Math.abs(a.drafts - b.drafts) >= epsilon) return a.drafts > b.drafts ? -1 : 1
  return 0
}

function compareNames(a: string[], b: string[]) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

function bruteForce(small: Pack, series: SeriesState, team: string, count: number): BanPlan | null {
  const candidates = candidatesFor(small, series, team)
  const size = Math.min(count, candidates.length)
  if (!size) return null
  let best: BanPlan | null = null
  let names: string[] = []
  const walk = (start: number, chosen: string[]) => {
    if (chosen.length === size) {
      const result = banEffects(small, series, team, chosen)
      const cmp = best ? compareScores(result.score, best.score) : -1
      if (cmp < 0 || (cmp === 0 && compareNames(chosen, names) < 0)) {
        best = result
        names = chosen
      }
      return
    }
    for (let i = start; i <= candidates.length - (size - chosen.length); i++) walk(i + 1, [...chosen, candidates[i]])
  }
  walk(0, [])
  return best
}

function shufflePools(small: Pack, team: string, numbers: number[]): Pack {
  const own = { ...small.plans!.pools[team] }
  let index = 0
  for (const role of ROLES) {
    const player = own[role]!
    const shuffled: PoolRow[] = [...player.pool]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = numbers[index++ % numbers.length] % (i + 1)
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    if (shuffled.every((row, i) => row === player.pool[i])) shuffled.reverse()
    own[role] = { ...player, pool: shuffled }
  }
  return { ...small, plans: { ...small.plans!, pools: { ...small.plans!.pools, [team]: own } } }
}

describe('opener properties', () => {
  it('finds the exhaustive optimum, including score and alphabetical tie-breaks', () => {
    fc.assert(fc.property(scenario, ({ small, team }) => {
      const series = fromShowcase(small, 1, 0)
      const singles = new Map(candidatesFor(small, series, team).map(c => [c, banEffects(small, series, team, [c]).score]))
      for (const count of [1, 2, 3]) {
        const expected = bruteForce(small, series, team, count)
        const actual = bestBans(small, series, team, count, PLANS, Infinity)
        expect(actual).not.toBeNull()
        expect(actual).toEqual(expected)
        const ordered = [...actual!.champions].sort((a, b) => compareScores(singles.get(a)!, singles.get(b)!) || (a < b ? -1 : a > b ? 1 : 0))
        expect(actual!.champions).toEqual(ordered)
      }
    }), { seed, numRuns: 16 })
  }, 30000)

  it('finds the exhaustive optimum for four and five bans too', () => {
    fc.assert(fc.property(scenario, ({ small, team }) => {
      const series = fromShowcase(small, 1, 0)
      for (const count of [4, 5]) {
        expect(bestBans(small, series, team, count, PLANS, Infinity)).toEqual(bruteForce(small, series, team, count))
      }
    }), { seed: seed + 1, numRuns: 3 })
  }, 30000)

  it('never raises depth or lowers it by more than one for each additional ban', () => {
    fc.assert(fc.property(scenario, fc.integer({ min: 0, max: 8 }), fc.nat(), ({ small, team }, slot, offset) => {
      const series = fromShowcase(small, 1, slot)
      const candidates = candidatesFor(small, series, team)
      if (!candidates.length) return
      const start = offset % candidates.length
      const bans = [...candidates.slice(start), ...candidates.slice(0, start)].slice(0, 5)
      let previous = banEffects(small, series, team, [])
      for (let i = 0; i < bans.length; i++) {
        const next = banEffects(small, series, team, bans.slice(0, i + 1))
        expect(next.effects).toHaveLength(PLANS.length)
        next.effects.forEach((effect, j) => {
          expect(effect.plan).toBe(previous.effects[j].plan)
          expect(effect.before).toBe(previous.effects[j].before)
          expect(effect.after).toBeLessThanOrEqual(previous.effects[j].after)
          expect(effect.after).toBeGreaterThanOrEqual(previous.effects[j].after - 1)
        })
        previous = next
      }
    }), { seed, numRuns: 24 })
  }, 30000)

  it('returns the same best bans and effects after independently shuffling each pool', () => {
    fc.assert(fc.property(scenario, fc.array(fc.nat(), { minLength: 20, maxLength: 20 }), fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 0, max: 8 }), ({ small, team }, numbers, count, slot) => {
        const shuffled = shufflePools(small, team, numbers)
        const series = fromShowcase(small, 1, slot)
        expect(bestBans(shuffled, series, team, count)).toEqual(bestBans(small, series, team, count))
      }), { seed, numRuns: 12 })
  }, 30000)
})