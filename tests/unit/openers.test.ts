import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { cellFor, habitShare, inputsFor } from '../../src/core/board'
import { depth } from '../../src/core/burn'
import { banEffects, bestBans } from '../../src/core/openers'
import { ROLES, type Pack, type Role } from '../../src/core/pack'
import { PLANS, passes, type Candidates, type Plan } from '../../src/core/plans'
import { fromShowcase, unavailable, type SeriesState } from '../../src/core/series'

const pack = packJson as unknown as Pack
const teams = pack.showcase!.teams

function fixture(lists: Record<Role, string[]>, share: Record<string, number> = {}): Pack {
  const pools = Object.fromEntries(ROLES.map(role => [role, {
    player: role, name: role, pool: lists[role].map(champion => [champion, 1, 0]),
  }]))
  return {
    ...pack,
    plans: {
      ...pack.plans!,
      pools: { ...pack.plans!.pools, a: pools },
      habits: { ...pack.plans!.habits, a: { early: { n: 10, share }, late: { n: 10, share } } },
    },
  }
}

const fresh = (): SeriesState => ({ bestOf: 5, teams: ['a', 'b'], games: [{ blue: 'a', first: 'a', actions: [], winner: null }] })
const unrestricted: Plan = { id: 'all', name: 'All', short: 'All', does: '', requires: [], choices: [] }
const without = (candidates: Candidates, bans: readonly string[]): Candidates =>
  Object.fromEntries(ROLES.map(role => [role, (candidates[role] ?? []).filter(c => !bans.includes(c))]))

describe('ban effects on the showcase', () => {
  for (let game = 1; game <= 5; game++) for (const team of teams) {
    it(`matches independently filtered board cells for Game ${game}, ${team}`, () => {
      const series = fromShowcase(pack, game, 0)
      const inputs = inputsFor(pack, series, team, game - 1)
      const bans = [...new Set(ROLES.flatMap(role => inputs.candidates[role] ?? []))].slice(0, 2)
      expect(bans).toHaveLength(2)
      const result = banEffects(pack, series, team, bans)
      const share = habitShare(pack, team, game)
      let weightedDepth = 0, weightedDrafts = 0
      expect(result.effects).toHaveLength(PLANS.length)
      for (const plan of PLANS) {
        const before = cellFor(plan, game, inputs)
        const after = cellFor(plan, game, { ...inputs, candidates: without(inputs.candidates, bans) })
        const effect = result.effects.find(e => e.plan === plan.id)!
        const weight = share[plan.id] ?? 0
        const drafts = before.drafts ? (before.drafts - after.drafts) / before.drafts : 0
        expect(effect).toBeDefined()
        expect(effect.weight).toBe(weight)
        expect(effect.before).toBe(depth(before))
        expect(effect.after).toBe(depth(after))
        expect(effect.drafts).toBeCloseTo(drafts, 9)
        weightedDepth += (weight + 0.01) * (depth(before) - depth(after))
        weightedDrafts += (weight + 0.01) * drafts
      }
      expect(result.score.depth).toBeCloseTo(weightedDepth, 9)
      expect(result.score.drafts).toBeCloseTo(weightedDrafts, 9)
    })
  }

  it('leaves every plan unchanged and removes no drafts when there are no bans', () => {
    const result = banEffects(pack, fromShowcase(pack, 5, 0), teams[0], [])
    expect(result.champions).toEqual([])
    expect(result.effects).toHaveLength(PLANS.length)
    for (const effect of result.effects) {
      expect(effect.after).toBe(effect.before)
      expect(effect.drafts).toBe(0)
    }
    expect(result.score).toEqual({ depth: 0, drafts: 0 })
  })

  for (const team of teams) for (const slot of [0, 8]) {
    it(`scores the selected bans against direct board cells for ${team} at slot ${slot}`, () => {
      const series = fromShowcase(pack, 1, slot)
      const inputs = inputsFor(pack, series, team, 0)
      const result = bestBans(pack, series, team, 3)!
      expect(result).not.toBeNull()
      for (const plan of PLANS) {
        const before = cellFor(plan, 1, inputs)
        const after = cellFor(plan, 1, { ...inputs, candidates: without(inputs.candidates, result.champions) })
        const effect = result.effects.find(e => e.plan === plan.id)!
        expect(effect.before).toBe(depth(before))
        expect(effect.after).toBe(depth(after))
        expect(effect.drafts).toBeCloseTo(before.drafts ? (before.drafts - after.drafts) / before.drafts : 0, 9)
      }
    })
  }
})

describe('ban selection and scoring', () => {
  it('excludes burned, banned, enemy-picked and already locked champions, even when requesting every candidate', () => {
    const data = fixture({
      top: ['Alpha', 'Burned', 'Banned', 'Enemy'], jungle: ['Bravo', 'Charlie'],
      mid: ['Delta'], bot: ['Echo'], support: ['Foxtrot'],
    })
    const series: SeriesState = {
      bestOf: 5, teams: ['a', 'b'], games: [
        { blue: 'a', first: 'a', actions: [{ team: 'b', kind: 'pick', champion: 'Burned' }], winner: 'a' },
        { blue: 'b', first: 'b', actions: [
          { team: 'b', kind: 'ban', champion: 'Banned' },
          { team: 'b', kind: 'pick', champion: 'Enemy' },
          { team: 'a', kind: 'pick', champion: 'Alpha' },
        ], winner: null },
      ],
    }
    const inputs = inputsFor(data, series, 'a', 1)
    expect(inputs.locked).toEqual(['Alpha'])
    expect(inputs.candidates.top).toEqual(['Alpha'])
    const eligible = [...new Set(ROLES.flatMap(role => inputs.candidates[role] ?? []))].filter(c => !inputs.locked.includes(c))
    expect(eligible.sort()).toEqual(['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'])
    const result = bestBans(data, series, 'a', 5, [unrestricted])!
    expect(result).not.toBeNull()
    expect(result.champions).toHaveLength(Math.min(5, eligible.length))
    expect(new Set(result.champions).size).toBe(result.champions.length)
    expect([...result.champions].sort()).toEqual(eligible)
    for (const champion of result.champions) expect(unavailable(series).has(champion)).toBe(false)
    expect(bestBans(data, series, 'a', 1, [unrestricted])!.champions).toEqual(['Delta'])
  })

  it('returns fewer champions when fewer than the requested number are eligible', () => {
    const data = fixture({ top: ['A'], jungle: ['B'], mid: [], bot: [], support: [] })
    const result = bestBans(data, fresh(), 'a', 5, [unrestricted])!
    expect(result).not.toBeNull()
    expect(result.champions).toEqual(['A', 'B'])
  })

  it('prefers depth taken from a more frequently played plan', () => {
    const top: Plan = {
      ...unrestricted, id: 'top', requires: [{ id: 'mage', label: 'mage', roles: ['top'], count: 1, test: { tag: ['mage'] }, evidence: 'tag' }],
    }
    const jungle: Plan = {
      ...unrestricted, id: 'jungle', requires: [{ id: 'fighter', label: 'fighter', roles: ['jungle'], count: 1, test: { tag: ['fighter'] }, evidence: 'tag' }],
    }
    const data = fixture({
      top: ['Ahri', 'Annie', 'Zed'], jungle: ['Aatrox', 'Garen', 'Lux'],
      mid: ['M1', 'M2', 'M3'], bot: ['B1', 'B2', 'B3'], support: ['S1', 'S2', 'S3'],
    }, { top: 0.9, jungle: 0.1 })
    expect(['Ahri', 'Annie', 'Zed'].map(c => passes(top.requires[0].test, c, 'top'))).toEqual([true, true, false])
    expect(['Aatrox', 'Garen', 'Lux'].map(c => passes(jungle.requires[0].test, c, 'jungle'))).toEqual([true, true, false])
    const plans = [top, jungle]
    const high = banEffects(data, fresh(), 'a', ['Ahri'], plans)
    const low = banEffects(data, fresh(), 'a', ['Aatrox'], plans)
    expect(high.effects.map(e => e.before - e.after)).toEqual([1, 0])
    expect(low.effects.map(e => e.before - e.after)).toEqual([0, 1])
    expect(high.score.depth).toBeCloseTo(0.91, 9)
    expect(low.score.depth).toBeCloseTo(0.11, 9)
    expect(bestBans(data, fresh(), 'a', 1, plans)!.champions).toEqual(['Ahri'])
  })

  it('breaks equal depth scores by drafts removed, including a flex champion in both roles', () => {
    const data = fixture({
      top: ['Alpha', 'Zulu', 'Yankee'], jungle: ['Zulu', 'J1', 'J2', 'J3'],
      mid: ['M1', 'M2', 'M3'], bot: ['B1', 'B2', 'B3'], support: ['S1', 'S2', 'S3'],
    })
    const alpha = banEffects(data, fresh(), 'a', ['Alpha'], [unrestricted])
    const zulu = banEffects(data, fresh(), 'a', ['Zulu'], [unrestricted])
    expect(alpha.effects[0]).toMatchObject({ before: 3, after: 2 })
    expect(zulu.effects[0]).toMatchObject({ before: 3, after: 2 })
    expect(alpha.effects[0].drafts).toBeCloseTo(4 / 11, 9)
    expect(zulu.effects[0].drafts).toBeCloseTo(5 / 11, 9)
    expect(zulu.score.depth).toBeCloseTo(alpha.score.depth, 9)
    expect(zulu.score.drafts).toBeGreaterThan(alpha.score.drafts)
    expect(bestBans(data, fresh(), 'a', 1, [unrestricted])!.champions).toEqual(['Zulu'])
  })

  it('matches board cells for candidate names containing commas', () => {
    const data = fixture({ top: ['A', 'A,B'], jungle: ['B', 'X'], mid: ['A'], bot: ['A,B', 'B'], support: ['S'] })
    const series = fresh()
    const result = bestBans(data, series, 'a', 1, [unrestricted])!
    const inputs = inputsFor(data, series, 'a', 0)
    const before = cellFor(unrestricted, 1, inputs)
    const after = cellFor(unrestricted, 1, { ...inputs, candidates: without(inputs.candidates, result.champions) })
    expect(result.effects[0].before).toBe(depth(before))
    expect(result.effects[0].after).toBe(depth(after))
    expect(result.effects[0].drafts).toBeCloseTo(before.drafts ? (before.drafts - after.drafts) / before.drafts : 0, 9)
  })

  it('returns null for nonpositive counts, a finished game, no pools, or only locked picks', () => {
    const start = fromShowcase(pack, 1, 0)
    expect(bestBans(pack, start, teams[0], 0)).toBeNull()
    expect(bestBans(pack, start, teams[0], -1)).toBeNull()
    const finished = fromShowcase(pack, 5, 20)
    finished.games[4].winner = teams[0]
    expect(bestBans(pack, finished, teams[0], 1)).toBeNull()
    expect(bestBans(pack, start, 'no-such-team', 1)).toBeNull()
    const empty = banEffects(pack, start, 'no-such-team', [])
    expect(empty.effects).toHaveLength(PLANS.length)
    for (const effect of empty.effects) expect(effect).toMatchObject({ before: 0, after: 0, drafts: 0 })
    expect(empty.score).toEqual({ depth: 0, drafts: 0 })
    const data = fixture({ top: ['Alpha'], jungle: [], mid: [], bot: [], support: [] })
    const locked = fresh()
    locked.games[0].actions.push({ team: 'a', kind: 'pick', champion: 'Alpha' })
    expect(inputsFor(data, locked, 'a', 0).locked).toEqual(['Alpha'])
    expect(bestBans(data, locked, 'a', 1, [unrestricted])).toBeNull()
  })
})