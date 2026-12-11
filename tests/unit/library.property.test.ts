import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import ddragon from '../../src/data/ddragon.json'
import { Model } from '../../src/core/forecast'
import { allChampions, augment, blankTeam, editPool, teamOptions, type Library, type LibraryTeam, type PoolEdit } from '../../src/core/library'
import { ROLES, type Pack, type PoolRow, type Role } from '../../src/core/pack'

const runs = { seed: 20261211, numRuns: 1000 }
const champion = fc.constantFrom('Ahri', 'Azir', 'Gwen', 'Jax', 'Syndra')
const champions = fc.array(champion, { maxLength: 10 })
const rows = fc.uniqueArray(fc.tuple(champion, fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 20 })), {
  selector: row => row[0], maxLength: 5,
})
const edit = fc.record({ add: champions, drop: champions, name: fc.constantFrom('', 'New name') })

function emptyPack(): Pack {
  return {
    asOf: '', source: { provider: '', series: 0, games: 0, seasonGames: 0, first: '', last: '' },
    order: [], champions: [], priors: {}, weights: { pick: {}, ban: {} },
    memory: { leagueGames: 0, league: {}, region: {}, teams: {}, players: {}, pairs: { one: {}, with: {}, into: {} }, rosters: {}, regionOf: {} },
    scout: {}, league: { comfortByGame: {}, comfortByGameFive: {}, fiveGameSeries: 0 },
    strength: { elo: {}, blue: { a: 0, b: 0 }, games: 0 }, grid: 0, showcase: null,
  }
}

function team(pool: PoolRow[], custom = false, role: Role = 'top'): LibraryTeam {
  return {
    ...blankTeam('Example'), id: 'example', ...(custom ? {} : { custom: undefined }),
    league: 'League', region: 'Region', games: 12,
    players: { [role]: { name: 'Original', games: 12, pool: pool.map(([c, n]) => [c, n]) } },
  }
}

describe('pool and library merge properties', () => {
  it('applies random edits without changing their inputs, retaining counts and giving drops precedence', () => {
    fc.assert(fc.property(rows, edit, (pool, changes) => {
      const before = structuredClone({ pool, changes })
      const result = editPool(pool, changes)
      const dropped = new Set(changes.drop)
      const expected = pool.filter(([c]) => !dropped.has(c)).map(row => [...row] as PoolRow)
      for (const c of changes.add) if (!dropped.has(c) && !expected.some(row => row[0] === c)) expected.push([c, 0, 0])
      expect(result).toEqual(expected)
      expect(editPool(result, changes)).toEqual(result)
      expect({ pool, changes }).toEqual(before)
      expect(editPool(pool, undefined)).toEqual(pool)
    }), runs)
  })

  it('merges library pools and random edits without changing the source pack, teams or edits', () => {
    fc.assert(fc.property(rows, edit, fc.constantFrom(...ROLES), (pool, changes, role) => {
      const pack = emptyPack()
      const teams = [team(pool, false, role)]
      const edits = { example: { [role]: changes } }
      const before = structuredClone({ pack, teams, edits })
      const merged = augment(pack, teams, edits)
      const entry = merged.plans!.pools.example[role]!
      expect(entry.pool).toEqual(editPool(pool.map(([c, n]) => [c, n, 0]), changes))
      expect(entry.name).toBe(changes.name || 'Original')
      expect(merged.memory.rosters.example[role]).toBe(entry.player)
      const counts = Object.fromEntries(pool.map(([c, n]) => [c, n]))
      for (const c of changes.drop) delete counts[c]
      for (const c of changes.add) if (!changes.drop.includes(c)) counts[c] = Math.max(counts[c] ?? 0, 1)
      expect(merged.memory.players[entry.player].pool).toEqual(counts)
      expect(merged.memory.players[entry.player].name).toBe(changes.name || 'Original')
      expect({ pack, teams, edits }).toEqual(before)
      expect(augment(pack)).toBe(pack)
    }), runs)
  })

  it('gives drops precedence on the board and in forecast memory alike', () => {
    fc.assert(fc.property(champion, c => {
      const changes: PoolEdit = { add: [c], drop: [c] }
      const merged = augment(emptyPack(), [team([])], { example: { top: changes } })
      expect(merged.plans!.pools.example.top!.pool).toEqual([])
      expect(merged.memory.rosters).toEqual({ example: { top: 'example:top' } })
      expect(merged.memory.players).toEqual({ 'example:top': { name: 'Original', games: 12, pool: {} } })
    }), runs)
  })

  it('keeps edited player names consistent in the board and forecast memory', () => {
    fc.assert(fc.property(fc.constantFrom('Replacement', 'Renamed'), name => {
      const merged = augment(emptyPack(), [team([])], { example: { top: { name } } })
      expect(merged.plans!.pools.example.top!.name).toBe(name)
      expect(merged.memory.players['example:top'].name).toBe(name)
    }), runs)
  })

  it('does not change pick or ban probabilities when only a player name changes', () => {
    const pack = packJson as unknown as Pack
    const [id, pools] = Object.entries(pack.plans!.pools)[0]
    const role = ROLES.find(r => pools[r])!
    const baseline = augment(pack, [], { [id]: { [role]: {} } })
    const renamed = augment(pack, [], { [id]: { [role]: { name: 'Replacement' } } })
    const player = pools[role]!.player
    expect(baseline.memory.players[player].name).not.toBe('Replacement')
    expect(renamed.memory.players[player]).toEqual({ ...baseline.memory.players[player], name: 'Replacement' })
    const enemy = Object.keys(pack.memory.teams).find(teamId => teamId !== id)!
    for (const kind of ['pick', 'ban'] as const) {
      const state = { kind, index: 0, team: id, enemy, number: 1, unavailable: new Set<string>(), ownPicks: [], enemyPicks: [], seriesBans: {} }
      expect(new Model(renamed).probabilities(state)).toEqual(new Model(baseline).probabilities(state))
      expect(new Model(renamed).probabilities({ ...state, team: enemy, enemy: id })).toEqual(new Model(baseline).probabilities({ ...state, team: enemy, enemy: id }))
    }
  })

  it('edits an existing pack without altering unrelated players or input snapshots', () => {
    fc.assert(fc.property(rows, edit, fc.constantFrom(...ROLES), (pool, changes, role) => {
      const pack = augment(emptyPack(), [team(pool, false, role), { ...team([]), id: 'other' }])
      const edits = { example: { [role]: changes } }
      const before = structuredClone({ pack, edits })
      const merged = augment(pack, [], edits)
      const player = pack.plans!.pools.example[role]!.player
      expect(merged.plans!.pools.example[role]!.pool).toEqual(editPool(pack.plans!.pools.example[role]!.pool, changes))
      expect(merged.memory.players['other:top']).toEqual(pack.memory.players['other:top'])
      expect(merged.memory.teams).toEqual(pack.memory.teams)
      expect(merged.memory.rosters).toEqual(pack.memory.rosters)
      expect(merged.memory.players[player].name).toBe(changes.name || pack.memory.players[player].name)
      const counts = { ...pack.memory.players[player].pool }
      for (const c of changes.drop) delete counts[c]
      for (const c of changes.add) if (!changes.drop.includes(c)) counts[c] = Math.max(counts[c] ?? 0, 1)
      expect(merged.memory.players[player].pool).toEqual(counts)
      expect({ pack, edits }).toEqual(before)
    }), runs)
  })

  it('applies random edits to the shipped pack without changing its JSON snapshot', () => {
    const pack = packJson as unknown as Pack
    const teamRoles = Object.entries(pack.plans!.pools).flatMap(([id, pools]) =>
      ROLES.filter(role => pools[role]).map(role => ({ id, role })))
    expect(teamRoles.length).toBeGreaterThan(0)
    expect(pack.champions.length).toBeGreaterThan(0)
    const packChampions = fc.array(fc.constantFrom(...pack.champions), { maxLength: 10 })
    fc.assert(fc.property(fc.constantFrom(...teamRoles), packChampions, packChampions, ({ id, role }, add, drop) => {
      const edits = { [id]: { [role]: { add, drop } } }
      const before = JSON.stringify({ pack, edits })
      const merged = augment(pack, [], edits)
      expect(merged.plans!.pools[id][role]!.pool).toEqual(editPool(pack.plans!.pools[id][role]!.pool, { add, drop }))
      const pool = merged.plans!.pools[id][role]!.pool.map(([c]) => c)
      for (const c of drop) expect(pool).not.toContain(c)
      for (const c of add) if (!drop.includes(c)) expect(pool).toContain(c)
      expect(JSON.stringify({ pack, edits })).toBe(before)
    }), runs)
  }, 30000)

  it('edits the selected board pool while preserving legacy shared-player forecast memory', () => {
    fc.assert(fc.property(champion, c => {
      const pack = augment(emptyPack(), [team([])])
      pack.memory.teams.other = { name: 'Other', games: 1, pick: {}, ban: {} }
      pack.memory.rosters.other = { top: 'example:top' }
      pack.plans!.pools.other = { top: { ...pack.plans!.pools.example.top!, pool: [] } }
      pack.memory.players['example:top:edit'] = { name: 'Existing', games: 0, pool: {} }
      const before = structuredClone(pack)
      const merged = augment(pack, [], { example: { top: { add: [c] } } })
      expect(merged.memory.rosters).toEqual(pack.memory.rosters)
      expect(merged.memory.rosters.example.top).toBe('example:top')
      expect(merged.memory.rosters.other.top).toBe('example:top')
      expect(merged.memory.players).toEqual({
        'example:top': { name: 'Original', games: 12, pool: { [c]: 1 } },
        'example:top:edit': { name: 'Existing', games: 0, pool: {} },
      })
      expect(merged.plans!.pools.example.top!.player).toBe('example:top')
      expect(merged.plans!.pools.example.top!.pool).toEqual([[c, 0, 0]])
      expect(merged.plans!.pools.other.top!.pool).toEqual([])
      expect(merged.memory.players['example:top:edit'].name).toBe('Existing')
      const both = augment(pack, [], { example: { top: { add: [c], name: 'First' } }, other: { top: { drop: [c], name: 'Second' } } })
      expect(both.memory.rosters).toEqual(pack.memory.rosters)
      expect(both.memory.players).toEqual({
        'example:top': { name: 'Second', games: 12, pool: {} },
        'example:top:edit': { name: 'Existing', games: 0, pool: {} },
      })
      expect(both.plans!.pools.example.top).toMatchObject({ name: 'First', pool: [[c, 0, 0]] })
      expect(both.plans!.pools.other.top).toMatchObject({ name: 'Second', pool: [] })
      expect(pack).toEqual(before)
    }), runs)
  })

  it('preserves GRID data on matching library ids and ignores edits for missing teams or roles', () => {
    fc.assert(fc.property(rows, edit, (pool, changes) => {
      const original = team(pool)
      const pack = augment(emptyPack(), [original])
      const before = structuredClone(pack)
      const other = { ...original, name: 'Duplicate', games: 999, players: {} }
      const merged = augment(pack, [other], { missing: { top: changes }, example: { mid: changes } })
      expect(merged.memory.teams.example).toEqual(pack.memory.teams.example)
      expect(merged.memory.rosters.example).toEqual(pack.memory.rosters.example)
      expect(merged.memory.players).toEqual(pack.memory.players)
      expect(merged.plans!.pools.example).toEqual(pack.plans!.pools.example)
      expect(pack).toEqual(before)
    }), runs)
  })

  it('returns a sorted unique union of pack and Data Dragon champions', () => {
    const catalogue = fc.array(fc.oneof(champion, fc.integer({ min: 0, max: 20 }).map(n => `Other${n}`)), { maxLength: 10 })
    fc.assert(fc.property(catalogue, names => {
      const pack = { ...emptyPack(), champions: names }
      const before = [...names]
      expect(allChampions(pack)).toEqual([...new Set([...names, ...Object.keys(ddragon.ids)])].sort((a, b) => a.localeCompare(b)))
      expect(names).toEqual(before)
    }), runs)
  })

  it('lists GRID options before custom and non-duplicate library teams', () => {
    fc.assert(fc.property(fc.constantFrom('Example', 'EXAMPLE', 'Another'), name => {
      const pack = emptyPack()
      pack.scout.grid = { name: 'Example', region: 'LCS', record: { games: 5 } } as Pack['scout'][string]
      const custom = [{ ...team([]), id: 'custom', name: 'Typed', custom: true as const }]
      const library: Library = { asOf: '', days: 0, source: '', leagues: [], teams: [{ ...team([]), name }] }
      const before = structuredClone({ pack, custom, library })
      const options = teamOptions(pack, library, custom)
      expect(options.map(o => o.id)).toEqual(name.toLowerCase() === 'example' ? ['grid', 'custom'] : ['grid', 'custom', 'example'])
      expect(options[0].grid).toBe(true)
      expect(options[1].custom).toBe(true)
      expect({ pack, custom, library }).toEqual(before)
    }), runs)
  })
})