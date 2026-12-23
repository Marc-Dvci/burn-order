import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { blank, interpret, WISH, type CheckIn, type Wish } from '../../src/core/checkin'
import { encode, readInvite, readReply } from '../../src/core/invite'
import { augment } from '../../src/core/library'
import { fieldFor, initialIntent, solve, type Field, type Five, type Intent } from '../../src/core/lineup'
import { ROLES, type Pack, type Role } from '../../src/core/pack'
import type { PairId, Partners } from '../../src/core/partners'
import { PLANS, TRAITS, type Plan, type Requirement } from '../../src/core/plans'
import { act, current, fromShowcase, nextTurn, turnOf, undo, unavailable, type SeriesState } from '../../src/core/series'
import { onStage } from '../../src/core/stage'
import { optionsFor, review } from '../../src/core/turns'

const seed = 20261223
const numRuns = 300
const champions = ['Ahri', 'Akali', 'Alistar', 'Ashe', 'Azir', 'Braum', 'Caitlyn', 'Darius', 'Ezreal', 'Garen',
  'Gnar', 'Gragas', 'Jinx', 'Lee Sin', 'Leona', 'Lulu', 'Nautilus', 'Orianna', 'Renekton', 'Vi']
const outside = 'Not in any pool'
const wishes = ['open', 'melee', 'ranged', 'comfort', 'carry'] as const
const tags = ['melee', 'ranged', 'mage', 'fighter', 'tank', 'marksman'] as const

const requirement = fc.record({
  tag: fc.constantFrom(...tags),
  roles: fc.shuffledSubarray([...ROLES], { minLength: 3 }),
  count: fc.integer({ min: 1, max: 2 }),
}).map((x): Requirement => ({ id: 'random-' + x.tag, label: x.tag, roles: x.roles, count: x.count, test: { tag: [x.tag] }, evidence: 'tag' }))

const scenario = fc.record({
  pools: fc.tuple(...ROLES.map(() => fc.shuffledSubarray(champions, { minLength: 3, maxLength: 7 }))),
  requirements: fc.array(requirement, { maxLength: 2 }),
  lockCount: fc.integer({ min: 0, max: 2 }),
  removed: fc.shuffledSubarray(champions, { maxLength: 3 }),
  stageOffset: fc.integer({ min: 0, max: 15 }),
  preference: fc.tuple(...ROLES.map(() => fc.record({
    wish: fc.constantFrom(...wishes), pin: fc.boolean(), veto: fc.boolean(), melee: fc.boolean(),
    star: fc.boolean(), avoid: fc.boolean(), pick: fc.nat({ max: 6 }),
  }))),
  role: fc.constantFrom(...ROLES),
  choice: fc.nat({ max: 19 }),
})
type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never

function pairBonus(id: PairId, a: string, b: string) {
  return ((champions.indexOf(a) * 7 + champions.indexOf(b) * 3 + (id === 'river' ? 1 : 2)) % 6) / 5
}
const partners: Partners = {
  day: '2026-01-01', total: 100,
  pair: (id, a, b) => ({ a, b, games: 20, left: 30, right: 30, lift: 1, bonus: pairBonus(id, a, b) }),
  matchup: () => null,
}

function setup(s: Scenario) {
  const rows = Object.fromEntries(ROLES.map((r, i) => [r, {
    player: r, name: r, pool: s.pools[i].map((c, j) => [c, 2 + (s.stageOffset + j * 3 + i) % 18, 0]),
  }])) as NonNullable<Pack['plans']>['pools'][string]
  const pack = { plans: { pools: { us: rows, them: {} }, source: { stage: '', soloq: '' }, habits: {} }, priors: {} } as unknown as Pack
  const locks = [...new Set(s.pools.slice(0, s.lockCount).map(row => row[0]))]
  const gone = s.removed.filter(c => !locks.includes(c))
  const series: SeriesState = { bestOf: 3, teams: ['us', 'them'], games: [
    { blue: 'us', first: 'us', winner: 'us', actions: gone.slice(0, 1).map(champion => ({ champion, team: 'them', kind: 'pick' })) },
    { blue: 'us', first: 'us', winner: null, actions: [
      ...gone.slice(1, 2).map(champion => ({ champion, team: 'them', kind: 'ban' as const })),
      ...gone.slice(2).map(champion => ({ champion, team: 'them', kind: 'pick' as const })),
      ...locks.map(champion => ({ champion, team: 'us', kind: 'pick' as const })),
    ] },
  ] }
  const plan: Plan = { id: 'random', name: 'Random', short: '', does: '', choices: [], requires: s.requirements }
  const intent: Intent = { ...initialIntent(), through: 'open', style: 'open', custom: plan.id }
  ROLES.forEach((role, i) => {
    const p = s.preference[i], pool = s.pools[i], c = pool[p.pick % pool.length]
    if (p.pin && p.pick < 2) intent.pins[role] = c
    intent.checks[role] = { ...blank(), wish: p.wish, veto: p.veto && p.pick < 3 ? c : '',
      melee: p.melee && p.pick === 0, stars: p.star ? [c] : [], avoid: p.avoid ? c : '' }
  })
  const make = (i = intent, requirements = s.requirements) => fieldFor(pack, series, 'us', [], [{ ...plan, requires: requirements }], i, partners)
  return { pack, series, locks, gone, intent, make }
}

// Recompute the applicable requirement and preference from raw traits, not fieldFor's task bits or scores.
function hasTag(c: string, tag: string) { return TRAITS[c]?.tags.includes(tag) ?? false }
function liked(wish: Wish, role: Role, c: string, stage: number, high: number) {
  if (wish === 'open') return true
  if (wish === 'melee' || wish === 'ranged') return hasTag(c, wish)
  if (wish === 'comfort') return stage > 0 && stage >= high * 0.6
  if (wish === 'carry') return (TRAITS[c]?.roles[role]?.p.damage ?? -Infinity) >= 65
  throw new Error('Unexpected wish in generator')
}

function exhaustive(s: Scenario, taken: readonly string[] = [], fixed: Five = {}, reference: Five = {}) {
  const { pack, locks, gone, intent } = setup(s)
  const rows = ROLES.map(role => {
    const pool = pack.plans!.pools.us[role]!.pool.filter(([c]) => !gone.includes(c) || locks.includes(c))
    const high = Math.max(0, ...pool.map(([, stage]) => stage))
    const check = intent.checks[role]!
    return pool.filter(([c]) => !taken.includes(c) && (!fixed[role] || fixed[role] === c) &&
      (!intent.pins[role] || intent.pins[role] === c) && check.veto !== c && (!check.melee || hasTag(c, 'melee')))
      .map(([c, stage]) => {
        const like = liked(check.wish, role, c, stage, high), favorite = check.stars.includes(c)
        const met = like && (!check.stars.length || favorite) && check.avoid !== c
        return { c, score: (met ? 256 : 0) + (favorite ? 10 : 0) + (like ? 8 : 0) - (check.avoid === c ? 18 : 0) +
          Math.min(5, Math.log1p(stage)) + (reference[role] === c ? 0.65 : 0) }
      })
  })
  let count = 0, score = -Infinity
  const chosen: string[] = []
  const walk = (i: number, sum: number) => {
    if (i === ROLES.length) {
      if (locks.some(c => !chosen.includes(c)) || s.requirements.some(q => {
        const tag = 'tag' in q.test ? q.test.tag[0] : ''
        return ROLES.filter((r, j) => q.roles.includes(r) && hasTag(chosen[j], tag)).length < q.count
      })) return
      count++
      score = Math.max(score, sum + pairBonus('river', chosen[1], chosen[2]) + pairBonus('bottom', chosen[3], chosen[4]))
      return
    }
    for (const option of rows[i]) if (!chosen.includes(option.c)) {
      chosen.push(option.c)
      walk(i + 1, sum + option.score)
      chosen.pop()
    }
  }
  walk(0, 0)
  return { count, score }
}

describe('lineup properties', () => {
  it('counts and scores the exhaustive optimum with flex locks, pins, pairs and a reference', () => {
    let feasible = 0, flexibleLock = 0, withRequirement = 0, withReference = 0, withFixed = 0, withPin = 0, withPair = 0
    fc.assert(fc.property(scenario, s => {
      const { make, locks, intent } = setup(s)
      const taken = s.choice % 3 === 0 ? [champions[s.choice]] : []
      const fixed: Five = s.choice % 4 === 0 ? { [s.role]: s.pools[ROLES.indexOf(s.role)][0] } : {}
      const reference: Five = Object.fromEntries(ROLES.map((role, i) => [role, s.pools[i][s.choice % s.pools[i].length]]))
      const actual = solve(make(), taken, fixed, reference)
      const expected = exhaustive(s, taken, fixed, reference)
      expect(actual.count).toBe(expected.count)
      if (expected.count) {
        expect(actual.score).toBeCloseTo(expected.score, 8)
        for (const r of ROLES) if (fixed[r]) expect(actual.best[r]).toBe(fixed[r])
        const witness = exhaustive(s, taken, actual.best, reference)
        expect(witness.count).toBe(1)
        expect(witness.score).toBeCloseTo(expected.score, 8)
        feasible++
        if (locks.some(c => s.pools.filter(row => row.includes(c)).length > 1)) flexibleLock++
        if (s.requirements.length) withRequirement++
        if (ROLES.some(r => actual.best[r] === reference[r])) withReference++
        if (Object.keys(fixed).length) withFixed++
        if (Object.keys(intent.pins).length) withPin++
        if (pairBonus('river', actual.best.jungle!, actual.best.mid!) || pairBonus('bottom', actual.best.bot!, actual.best.support!)) withPair++
      } else expect(actual.score).toBe(-Infinity)
    }), { seed, numRuns })
    expect(feasible).toBeGreaterThan(0)
    expect(flexibleLock).toBeGreaterThan(0)
    expect(withRequirement).toBeGreaterThan(0)
    expect(withReference).toBeGreaterThan(0)
    expect(withFixed).toBeGreaterThan(0)
    expect(withPin).toBeGreaterThan(0)
    expect(withPair).toBeGreaterThan(0)
  })

  it('returns a legal five meeting locks, pins, vetoes and every plan requirement', () => {
    fc.assert(fc.property(scenario, s => {
      const { make, locks, gone, intent } = setup(s)
      const result = solve(make())
      if (!result.count) return
      const picks = ROLES.map(r => result.best[r]!)
      expect(new Set(picks).size).toBe(5)
      expect(locks.every(c => picks.includes(c))).toBe(true)
      ROLES.forEach((r, i) => {
        const check = intent.checks[r]!
        expect(s.pools[i]).toContain(picks[i])
        expect(gone).not.toContain(picks[i])
        expect(check.veto).not.toBe(picks[i])
        if (intent.pins[r]) expect(picks[i]).toBe(intent.pins[r])
        if (check.melee) expect(hasTag(picks[i], 'melee')).toBe(true)
      })
      for (const q of s.requirements) {
        const tag = 'tag' in q.test ? q.test.tag[0] : ''
        expect(ROLES.filter((r, i) => q.roles.includes(r) && hasTag(picks[i], tag)).length).toBeGreaterThanOrEqual(q.count)
      }
    }), { seed: seed + 1, numRuns })
  })

  it('cannot gain fives when a champion is removed, and ignores one outside all pools', () => {
    fc.assert(fc.property(scenario, s => {
      const field = setup(s).make(), base = solve(field)
      const pool = s.pools[ROLES.indexOf(s.role)]
      expect(solve(field, [pool[s.choice % pool.length]]).count).toBeLessThanOrEqual(base.count)
      expect(solve(field, [outside])).toEqual(base)
    }), { seed: seed + 2, numRuns })
  })

  it('cannot gain fives when another plan requirement is added', () => {
    fc.assert(fc.property(scenario, requirement, (s, extra) => {
      const { make } = setup(s)
      expect(solve(make(undefined, [...s.requirements, extra])).count).toBeLessThanOrEqual(solve(make()).count)
    }), { seed: seed + 3, numRuns })
  })

  it('preserves the count for a wish but never gains fives from a veto, pin or melee limit', () => {
    fc.assert(fc.property(scenario, fc.constantFrom(...wishes), (s, wish) => {
      const { make, intent } = setup(s), role = s.role, check = intent.checks[role]!
      const withCheck = (change: Partial<CheckIn>) => ({ ...intent, checks: { ...intent.checks, [role]: { ...check, ...change } } })
      const base = solve(make()).count
      expect(solve(make(withCheck({ wish }))).count).toBe(base)
      expect(solve(make(withCheck({ veto: check.veto || s.pools[ROLES.indexOf(role)][s.choice % s.pools[ROLES.indexOf(role)].length] }))).count).toBeLessThanOrEqual(base)
      expect(solve(make({ ...intent, pins: { ...intent.pins, [role]: intent.pins[role] || s.pools[ROLES.indexOf(role)][0] } })).count).toBeLessThanOrEqual(base)
      expect(solve(make(withCheck({ melee: true }))).count).toBeLessThanOrEqual(base)
    }), { seed: seed + 4, numRuns })
  })

  it('can change the best five with a wish, or strictly reduce the count with a limit', () => {
    const preference = ROLES.map(() => ({ wish: 'open' as const, pin: false, veto: false, melee: false,
      star: false, avoid: false, pick: 0 }))
    const s: Scenario = {
      pools: [['Garen', 'Darius', 'Ashe'], ['Vi', 'Lee Sin', 'Gragas'], ['Ahri', 'Orianna', 'Azir'],
        ['Jinx', 'Ezreal', 'Caitlyn'], ['Braum', 'Alistar', 'Leona']],
      requirements: [], lockCount: 0, removed: [], stageOffset: 0, preference, role: 'top', choice: 0,
    }
    const { make, intent } = setup(s)
    const base = solve(make())
    const top = intent.checks.top!
    const changed = solve(make({ ...intent, checks: { ...intent.checks, top: { ...top, wish: 'melee' } } }))
    expect(base.best.top).toBe('Ashe')
    expect(changed.best.top).toBe('Darius')
    expect(changed.count).toBe(base.count)
    expect(solve(make({ ...intent, checks: { ...intent.checks, top: { ...top, veto: 'Ashe' } } })).count).toBeLessThan(base.count)
    expect(solve(make({ ...intent, checks: { ...intent.checks, top: { ...top, melee: true } } })).count).toBeLessThan(base.count)
    expect(solve(make({ ...intent, pins: { top: 'Garen' } })).count).toBeLessThan(base.count)
  })
})

const pack = augment(JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack, [], {}, 2)
const intent = { ...initialIntent(), through: 'open' as const, style: 'open' as const }

// Keep reply searches small while preserving every currently locked flex pick.
function smallField(series: SeriesState, us: string, plan: Intent = intent): Field {
  const field = fieldFor(pack, series, us, [], PLANS, plan, null)
  for (const role of ROLES) {
    const row = field.lists[role]
    field.lists[role] = row.filter((o, i) => i < 3 || field.locks.includes(o.c))
  }
  return field
}

const pickCases = pack.showcase!.games.flatMap(game => Array.from({ length: 20 }, (_, slot) => {
  const series = fromShowcase(pack, game.number, slot)
  const turn = nextTurn(series)
  if (turn?.kind !== 'pick') return []
  return ([intent, { ...intent, style: 'engage' as const }] as Intent[]).flatMap(plan => {
    const field = smallField(series, turn.team, plan)
    const line = solve(field)
    const options = optionsFor(series, turn.team, field, line, plan)
    return options.length ? [{ series, team: turn.team, field, line, options }] : []
  })
}).flat())

describe('draft window properties', () => {
  it('only offers unlocked members of the best five in the next tournament slots', () => {
    expect(pickCases.length).toBeGreaterThan(0)
    let singles = 0, pairs = 0
    fc.assert(fc.property(fc.constantFrom(...pickCases), ({ series, team, field, line, options }) => {
      const next = turnOf(series, current(series), current(series).actions.length + 1)
      const size = next?.team === team && next.kind === 'pick' ? 2 : 1
      if (size === 1) singles++
      else pairs++
      expect(options).toHaveLength(size === 1 ? 5 - field.locks.length : (5 - field.locks.length) * (4 - field.locks.length) / 2)
      for (const option of options) {
        expect(option.picks).toHaveLength(size)
        expect(new Set(option.picks).size).toBe(size)
        option.roles.forEach((role, i) => {
          expect(option.picks[i]).toBe(line.best[role])
          expect(field.locks).not.toContain(option.picks[i])
        })
      }
    }), { seed, numRuns })
    expect(singles).toBeGreaterThan(0)
    expect(pairs).toBeGreaterThan(0)
  })

  it('replies use only available champions and working branches retain a legal five', () => {
    let singleReplies = 0, doubleReplies = 0, working = 0, constrained = 0
    fc.assert(fc.property(fc.constantFrom(...pickCases), fc.nat(), ({ series, field, line, options }, n) => {
      const window = options[n % options.length]
      const after = window.picks.reduce(act, series)
      const result = review(pack, series, field, line, window)
      for (const branch of result.branches) {
        if (branch.actions.length === 1) singleReplies++
        if (branch.actions.length === 2) doubleReplies++
        let reply = after
        for (const champion of branch.actions) {
          expect(unavailable(reply).has(champion)).toBe(false)
          reply = act(reply, champion)
        }
        if (!branch.line.count) continue
        working++
        if (field.plan.requires.length) constrained++
        const best = branch.line.best
        const chosen = ROLES.map(r => best[r]!)
        expect(new Set(chosen).size).toBe(5)
        expect([...field.locks, ...window.picks].every(c => chosen.includes(c))).toBe(true)
        expect(branch.actions.every(c => !chosen.includes(c))).toBe(true)
        expect(chosen.every(c => field.locks.includes(c) || !unavailable(series).has(c))).toBe(true)
        ROLES.forEach(r => expect(field.lists[r].some(o => o.c === best[r])).toBe(true))
        field.plan.requires.forEach((req, k) => {
          expect(ROLES.reduce((sum, r) => sum + field.lists[r].find(o => o.c === best[r])!.tasks[k], 0)).toBeGreaterThanOrEqual(req.count)
        })
      }
    }), { seed: seed + 1, numRuns })
    expect(singleReplies).toBeGreaterThan(0)
    expect(doubleReplies).toBeGreaterThan(0)
    expect(working).toBeGreaterThan(0)
    expect(constrained).toBeGreaterThan(0)
  }, 20000)

  it('playing and undoing any legal sequence restores the field and the line', () => {
    const games = pack.showcase!.games.map(g => g.number)
    fc.assert(fc.property(fc.constantFrom(...games), fc.shuffledSubarray(pack.champions, { maxLength: 20 }), (game, champions) => {
      const start = fromShowcase(pack, game, 0)
      const team = start.teams[0]
      const field = smallField(start, team)
      const line = solve(field)
      const legal = champions.filter(c => !unavailable(start).has(c))
      let series = legal.reduce(act, start)
      for (const _ of legal) series = undo(series)
      expect(series).toEqual(start)
      const restored = smallField(series, team)
      expect(restored).toEqual(field)
      expect(solve(restored)).toEqual(line)
    }), { seed: seed + 2, numRuns })
  })

  it('matches every recorded slot and stops showing the record after any differing action', () => {
    const slots = pack.showcase!.games.flatMap(game => game.draft.map((_, slot) => ({ game, slot })))
    const check = ({ game, slot }: typeof slots[number], offset: number) => {
      const series = fromShowcase(pack, game.number, slot)
      const [team, kind] = game.draft[slot]
      const expected = [] as string[]
      for (let i = slot; game.draft[i]?.[0] === team && game.draft[i][1] === 'pick'; i++) expected.push(game.draft[i][2])
      const stage = onStage(pack, series, team)
      if (kind === 'ban') expect(stage).toBeNull()
      else {
        expect(stage?.picks).toEqual(expected)
        expect(stage?.roles).toEqual(expected.map(c => Object.values(game.players).find(([t, , champ]) => t === team && champ === c)![1]))
        expect(stage?.won).toBe(game.winner === team)
      }
      const alternatives = pack.champions.filter(c => c !== game.draft[slot][2] && !unavailable(series).has(c))
      const changed = act(series, alternatives[offset % alternatives.length])
      for (const side of series.teams) expect(onStage(pack, changed, side)).toBeNull()
    }
    slots.forEach(slot => check(slot, 0))
    fc.assert(fc.property(fc.constantFrom(...slots), fc.nat(), check), { seed: seed + 3, numRuns })
  }, 20000)

  it('never invents champions and safely decodes text while valid links round-trip', () => {
    vi.useFakeTimers({ now: 10000 })
    try {
      const pool = ['Gnar', 'Gwen', 'Aurora', 'Vi']
      fc.assert(fc.property(fc.string({ unit: 'grapheme' }), fc.jsonValue(), fc.constantFrom(...Object.keys(WISH) as Wish[]),
        fc.boolean(), fc.boolean(), fc.shuffledSubarray(pool, { maxLength: 2 }), fc.string({ unit: 'grapheme' }),
        (text, json, wish, melee, late, stars, name) => {
          const invite = { role: 'top' as const, name, game: 2, pool, expires: 20000, token: 'a'.repeat(40), live: false }
          const check = { ...blank(), wish, melee, late, stars }
          const response = { token: invite.token, version: 1, check }
          expect(() => readInvite(text)).not.toThrow()
          expect(() => readReply(text, invite)).not.toThrow()
          expect(() => readInvite(encode(json))).not.toThrow()
          expect(() => readReply(encode(json), invite)).not.toThrow()
          expect(readInvite(encode(invite))).toEqual(invite)
          expect(readReply(encode(response), invite)).toEqual(response)
          const patch = interpret(text, pool).patch
          expect((patch.stars ?? []).every(c => pool.includes(c))).toBe(true)
          expect(!patch.veto || pool.includes(patch.veto)).toBe(true)
          expect(!patch.avoid || pool.includes(patch.avoid)).toBe(true)
        }), { seed: seed + 4, numRuns })
    } finally { vi.useRealTimers() }
  })
})