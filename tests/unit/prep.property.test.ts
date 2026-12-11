import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PLANS } from '../../src/core/plans'
import { asShared, decodeShared, emptyPrep, emptyStore, encodeShared, isPlan, loadStore, remember, saveStore, STORE_KEY, type Shared } from '../../src/core/prep'
import { act, isOver, open, record, turnOf, type SeriesState } from '../../src/core/series'

const runs = { seed: 20261211, numRuns: 200 }
const text = fc.string({ unit: 'grapheme', maxLength: 20 })

class Memory {
  data = new Map<string, string>()
  getItem(key: string) { return this.data.get(key) ?? null }
  setItem(key: string, value: string) { this.data.set(key, value) }
  removeItem(key: string) { this.data.delete(key) }
}

const sharedArbitrary = fc.record({
  shape: fc.oneof(
    fc.record({ bestOf: fc.constant(3 as const), length: fc.integer({ min: 1, max: 3 }) }),
    fc.record({ bestOf: fc.constant(5 as const), length: fc.integer({ min: 1, max: 5 }) }),
  ),
  ids: fc.uniqueArray(text, { minLength: 2, maxLength: 2 }),
  blues: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  firsts: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  winners: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
  champions: fc.uniqueArray(text, { maxLength: 20 }),
  constraints: text,
  notes: text,
  repeats: fc.boolean(),
  updated: fc.nat(),
  order: fc.array(text, { maxLength: 5 }),
  withExtras: fc.boolean(),
  replay: fc.boolean(),
}).map(({ shape, ids, blues, firsts, winners, champions, constraints, notes, repeats, updated, order, withExtras, replay }): Shared => {
  const teams: [string, string] = [`team-${ids[0]}`, `team-${ids[1]}`]
  const side = (choice: boolean) => teams[choice ? 1 : 0]
  const scores = [0, 0]
  let series: SeriesState = { bestOf: shape.bestOf, teams, games: [{ blue: side(blues[0]), first: side(firsts[0]), actions: [], winner: null }], ...(replay ? { replay: true } : {}) }
  for (let game = 0; game < shape.length - 1; game++) {
    for (let slot = 0; slot < 20; slot++) series = act(series, `finished-${game}-${slot}`)
    let winner = winners[game] ? 1 : 0
    if (scores[winner] === Math.floor(shape.bestOf / 2)) winner = 1 - winner
    scores[winner]++
    series = open(record(series, teams[winner]), side(blues[game + 1]), side(firsts[game + 1]))
  }
  for (const champion of champions) series = act(series, `current-${champion}`)
  return {
    v: 1, us: teams[0], them: teams[1], series,
    prep: { constraints, notes, repeats, updated, order: Object.fromEntries(order.map((plan, i) => [i + 1, plan])) },
    ...(withExtras ? {
      pools: { [teams[0]]: { top: { add: champions, drop: [], name: notes } } },
      plans: [PLANS[0]],
      teams: [{ id: teams[0], name: notes, league: '', region: '', games: 0, last: '', players: { top: { name: notes, games: 0, pool: champions.map(c => [c, 1]) } }, custom: true }],
      view: 'plan',
    } : {}),
  }
})

function expectValidShared(shared: Shared) {
  expect(shared.v).toBe(1)
  expect(typeof shared.us).toBe('string')
  expect(typeof shared.them).toBe('string')
  expect(shared.us).not.toBe(shared.them)
  expect([3, 5]).toContain(shared.series.bestOf)
  expect(Array.isArray(shared.series.teams)).toBe(true)
  expect(shared.series.teams).toHaveLength(2)
  expect(shared.series.teams).toEqual(expect.arrayContaining([shared.us, shared.them]))
  expect([undefined, true]).toContain(shared.series.replay)
  expect(Array.isArray(shared.series.games)).toBe(true)
  expect(shared.series.games.length).toBeGreaterThan(0)
  for (const game of shared.series.games) {
    expect(shared.series.teams).toContain(game.blue)
    expect(shared.series.teams).toContain(game.first)
    if (game.winner !== null) expect(shared.series.teams).toContain(game.winner)
    expect(Array.isArray(game.actions)).toBe(true)
    for (const action of game.actions) {
      expect(shared.series.teams).toContain(action.team)
      expect(['pick', 'ban']).toContain(action.kind)
      expect(typeof action.champion).toBe('string')
    }
  }
  expect(typeof shared.prep.constraints).toBe('string')
  expect(typeof shared.prep.notes).toBe('string')
  expect(typeof shared.prep.repeats).toBe('boolean')
  expect(Number.isFinite(shared.prep.updated)).toBe(true)
  expect(shared.prep.order).toBeTypeOf('object')
  expect(Array.isArray(shared.prep.order)).toBe(false)
  expect(Object.values(shared.prep.order).every(plan => typeof plan === 'string')).toBe(true)
  if (shared.pools !== undefined) {
    expect(Array.isArray(shared.pools)).toBe(false)
    for (const roles of Object.values(shared.pools)) {
      expect(Array.isArray(roles)).toBe(false)
      for (const edit of Object.values(roles)) {
        for (const list of [edit.add, edit.drop]) if (list !== undefined) {
          expect(Array.isArray(list)).toBe(true)
          expect(list.every(champion => typeof champion === 'string')).toBe(true)
        }
        if (edit.name !== undefined) expect(typeof edit.name).toBe('string')
      }
    }
  }
  if (shared.plans !== undefined) {
    expect(Array.isArray(shared.plans)).toBe(true)
    expect(shared.plans.every(isPlan)).toBe(true)
  }
  if (shared.teams !== undefined) {
    expect(Array.isArray(shared.teams)).toBe(true)
    for (const team of shared.teams) {
      for (const field of [team.id, team.name, team.league, team.region, team.last]) expect(typeof field).toBe('string')
      expect(Number.isFinite(team.games)).toBe(true)
      expect([undefined, true]).toContain(team.custom)
      expect(Array.isArray(team.players)).toBe(false)
      for (const player of Object.values(team.players)) {
        expect(typeof player.name).toBe('string')
        expect(Number.isFinite(player.games)).toBe(true)
        expect(Array.isArray(player.pool)).toBe(true)
        for (const row of player.pool) {
          expect(row).toHaveLength(2)
          expect(typeof row[0]).toBe('string')
          expect(Number.isFinite(row[1])).toBe(true)
        }
      }
    }
  }
  if (shared.view !== undefined) expect(typeof shared.view).toBe('string')
}

describe('shared prep properties', () => {
  it('round-trips legal drafts and coach data through URL-safe links', async () => {
    await fc.assert(fc.asyncProperty(sharedArbitrary, async shared => {
      const code = await encodeShared(shared)
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(asShared(shared)).not.toBeNull()
      expectValidShared(asShared(shared)!)
      expect(await decodeShared(code)).toEqual(asShared(shared))
    }), runs)
  })

  it('rejects truncated links and non-base64url corruption', async () => {
    await fc.assert(fc.asyncProperty(sharedArbitrary, async shared => {
      const code = await encodeShared(shared)
      expect(await decodeShared(code.slice(0, Math.floor(code.length / 2)))).toBeNull()
      expect(await decodeShared(`${code}!`)).toBeNull()
    }), runs)
  })

  it('generates legal series with completed earlier games and replay states', () => {
    const samples = fc.sample(sharedArbitrary, runs)
    expect(new Set(samples.map(({ series }) => series.games.length))).toEqual(new Set([1, 2, 3, 4, 5]))
    expect(new Set(samples.map(({ series }) => series.bestOf))).toEqual(new Set([3, 5]))
    expect(new Set(samples.map(({ series }) => !!series.replay))).toEqual(new Set([true, false]))
    expect(new Set(samples.map(({ us }) => us)).size).toBeGreaterThan(2)
    fc.assert(fc.property(sharedArbitrary, ({ us, them, series }) => {
      expect(us).not.toBe(them)
      const burned = new Set<string>()
      series.games.forEach((game, index) => {
        const earlier = index < series.games.length - 1
        expect(earlier ? series.teams.includes(game.winner!) : game.winner === null).toBe(true)
        if (earlier) expect(game.actions).toHaveLength(20)
        const used = new Set<string>()
        game.actions.forEach((action, slot) => {
          expect({ kind: action.kind, team: action.team }).toEqual(turnOf(series, game, slot))
          expect(used.has(action.champion) || burned.has(action.champion)).toBe(false)
          used.add(action.champion)
        })
        for (const action of game.actions) if (action.kind === 'pick') burned.add(action.champion)
        if (earlier) expect(isOver({ ...series, games: series.games.slice(0, index + 1) })).toBe(false)
      })
    }), runs)
  })

  it('returns null or a valid shared prep without throwing on anything', () => {
    fc.assert(fc.property(fc.anything(), value => {
      const shared = asShared(value)
      if (shared === null) return
      expectValidShared(shared)
      expect(asShared(shared)).toEqual(shared)
    }), runs)
  })

  it('rejects malformed present prep fields instead of returning an unsafe prep', () => {
    fc.assert(fc.property(sharedArbitrary, fc.oneof(fc.integer(), fc.boolean(), fc.constant(null)), (shared, notes) => {
      expect(asShared({ ...shared, prep: { ...shared.prep, notes } })).toBeNull()
    }), runs)
  })

  it('rejects games whose first drafter is not in the series', () => {
    fc.assert(fc.property(sharedArbitrary, text, (shared, suffix) => {
      const game = { ...shared.series.games[0], first: `outsider${suffix}` }
      expect(asShared({ ...shared, series: { ...shared.series, games: [game] } })).toBeNull()
    }), runs)
  })

  it('rejects invalid replay markers', () => {
    fc.assert(fc.property(sharedArbitrary, fc.constantFrom(false, null, 0, 'bad'), (shared, replay) => {
      expect(asShared({ ...shared, series: { ...shared.series, replay } })).toBeNull()
    }), runs)
  })

  it('rejects malformed optional pool data before it reaches the library', () => {
    fc.assert(fc.property(sharedArbitrary, fc.constantFrom(null, 0, 'bad'), (shared, bad) => {
      const read = asShared({ ...shared, pools: { a: { top: { add: bad } } } })!
      expect(read.pools).toBeUndefined()
    }), runs)
  })

  it('drops malformed optional teams before they reach the library', () => {
    fc.assert(fc.property(sharedArbitrary, fc.constantFrom(null, 0, 'bad'), (shared, bad) => {
      const read = asShared({ ...shared, teams: [{ id: 'a', name: 'A', league: '', region: '', games: 0, last: '', players: { top: { name: '', games: 0, pool: bad } } }] })!
      expect(read.teams).toEqual([])
    }), runs)
  })

  it('fills fields absent from older prep objects', () => {
    fc.assert(fc.property(sharedArbitrary, shared => {
      expect(asShared({ ...shared, prep: { order: shared.prep.order, constraints: shared.prep.constraints } })?.prep)
        .toEqual({ ...emptyPrep(), order: shared.prep.order, constraints: shared.prep.constraints })
    }), runs)
  })

  it('drops plans with an invalid requirement test', () => {
    fc.assert(fc.property(sharedArbitrary, fc.constantFrom(true, 1, 'bad'), (shared, test) => {
      const invalid = { ...PLANS[0], requires: [{ ...PLANS[0].requires[0], test }] }
      expect(asShared({ ...shared, plans: [invalid, PLANS[0]] })?.plans).toEqual([PLANS[0]])
    }), runs)
  })

  it('accepts all shipped plans and rejects malformed nested tests', () => {
    for (const plan of PLANS) expect(isPlan(plan)).toBe(true)
    fc.assert(fc.property(fc.constantFrom(...PLANS), fc.constantFrom({ any: [true] }, { all: 'bad' }, { tag: [1] }, { trait: 'roam', min: 'bad' }), (plan, test) => {
      expect(isPlan(plan)).toBe(true)
      expect(isPlan({ ...plan, requires: [{ ...plan.requires[0], test }] })).toBe(false)
    }), runs)
  })

  it('rejects malformed present prep and series members', () => {
    fc.assert(fc.property(sharedArbitrary, fc.constantFrom('order', 'repeats', 'updated', 'blue', 'winner', 'actionTeam'), (shared, field) => {
      const prep = { ...shared.prep, ...(field === 'order' ? { order: [] } : {}), ...(field === 'repeats' ? { repeats: null } : {}), ...(field === 'updated' ? { updated: 'bad' } : {}) }
      const game = { ...shared.series.games[0], ...(field === 'blue' ? { blue: 'outsider' } : {}), ...(field === 'winner' ? { winner: 'outsider' } : {}), ...(field === 'actionTeam' ? { actions: [{ team: 'outsider', kind: 'pick', champion: 'X' }] } : {}) }
      expect(asShared({ ...shared, prep, series: { ...shared.series, games: [game] } })).toBeNull()
    }), runs)
  })
})

describe('prep store properties', () => {
  it('saves and reloads valid stores and removes legacy keys', () => {
    fc.assert(fc.property(sharedArbitrary, shared => {
      const storage = new Memory()
      storage.setItem('fogless.constraints', 'old')
      storage.setItem('fogless.filed', '{}')
      const store = { ...emptyStore(), preps: { 'a|b': shared.prep }, pools: shared.pools ?? {}, plans: shared.plans ?? [], teams: shared.teams ?? [] }
      saveStore(storage, store)
      expect(loadStore(storage)).toEqual(store)
      expect(storage.getItem('fogless.constraints')).toBeNull()
      expect(storage.getItem('fogless.filed')).toBeNull()
    }), runs)
  })

  it('keeps unique recent matchups in most-recent-first order, at most eight', () => {
    fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 3 }), fc.constantFrom(3 as const, 5 as const)), { maxLength: 50 }), entries => {
      let store = emptyStore()
      const expected: typeof store.recent = []
      entries.forEach(([us, them, bestOf], at) => {
        const entry = { us: String(us), them: String(them), bestOf }
        store = remember(store, entry, at)
        const index = expected.findIndex(r => r.us === entry.us && r.them === entry.them)
        if (index >= 0) expected.splice(index, 1)
        expected.unshift({ ...entry, at })
        expected.splice(8)
        expect(store.recent).toEqual(expected)
      })
    }), runs)
  })

  it('ignores malformed legacy filed data instead of throwing', () => {
    fc.assert(fc.property(fc.constantFrom('null', 'true', '0', '"x"', '[]'), filed => {
      const storage = new Memory()
      storage.setItem('fogless.filed', filed)
      expect(loadStore(storage, 'a|b')).toEqual(emptyStore())
    }), runs)
  })

  it('starts empty when storage access is blocked', () => {
    const storage = new Memory()
    storage.getItem = () => { throw new Error('blocked') }
    expect(loadStore(storage, 'a|b')).toEqual(emptyStore())
  })

  it('does not erase legacy keys if saving is blocked', () => {
    const storage = new Memory()
    storage.setItem('fogless.constraints', 'keep')
    storage.setItem = () => { throw new Error('blocked') }
    expect(() => saveStore(storage, emptyStore())).not.toThrow()
    expect(storage.getItem('fogless.constraints')).toBe('keep')
  })

  it('does not trust null collections in a saved version-one store', () => {
    fc.assert(fc.property(fc.constantFrom('preps', 'pools', 'plans', 'hidden', 'teams', 'recent'), key => {
      const storage = new Memory()
      storage.setItem(STORE_KEY, JSON.stringify({ v: 1, [key]: null }))
      expect(loadStore(storage)).toEqual(emptyStore())
    }), runs)
  })

  it('discards malformed nested values in a saved store', () => {
    fc.assert(fc.property(fc.constantFrom(
      ['preps', { 'a|b': null }], ['pools', { a: null }], ['plans', [null]], ['hidden', [null]],
      ['teams', [null]], ['recent', [null]], ['guided', null], ['practice', null],
    ), ([key, value]) => {
      const storage = new Memory()
      storage.setItem(STORE_KEY, JSON.stringify({ v: 1, [key as string]: value }))
      expect(loadStore(storage)).toEqual(emptyStore())
    }), runs)
  })

  it('preserves valid saved entries alongside invalid entries', () => {
    fc.assert(fc.property(sharedArbitrary, shared => {
      const storage = new Memory()
      storage.setItem(STORE_KEY, JSON.stringify({ v: 1, preps: { good: shared.prep, bad: null }, plans: [PLANS[0], null], hidden: ['keep', null] }))
      expect(loadStore(storage)).toEqual({ ...emptyStore(), preps: { good: shared.prep }, plans: [PLANS[0]], hidden: ['keep'] })
    }), runs)
  })
})