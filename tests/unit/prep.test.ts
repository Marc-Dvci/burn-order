import { describe, expect, it } from 'vitest'
import { rank } from '../../src/components/Palette'
import { asShared, decodeShared, emptyPrep, emptyStore, encodeShared, fileName, isPlan, keepLoaded, loadStore, matchKey, RECORDS_KEPT, remember, saveStore, type Shared } from '../../src/core/prep'
import type { LibraryTeam } from '../../src/core/library'
import { ORDER } from '../../src/core/series'
import type { WikiRecord } from '../../src/core/wiki'
import { PLANS } from '../../src/core/plans'

class Memory {
  data = new Map<string, string>()
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) { this.data.set(k, v) }
  removeItem(k: string) { this.data.delete(k) }
}

const shared: Shared = {
  v: 1, us: 'a', them: 'b',
  series: { bestOf: 5, teams: ['a', 'b'], games: [{ blue: 'b', first: 'a', actions: [{ team: 'a', kind: 'ban', champion: 'Rell' }], winner: null }] },
  prep: { ...emptyPrep(), order: { 1: 'engage', 3: 'pick' }, constraints: 'Thanatos: melee only', notes: 'Ban Rell first.' },
  pools: { a: { top: { add: ['Jax'] } } },
  plans: [{ ...PLANS[0], id: 'my-mid', short: 'Mid*' }],
  view: 'plan',
}

describe('the prep store', () => {
  it('carries over what the earlier version kept, then forgets the old keys', () => {
    const storage = new Memory()
    storage.setItem('fogless.constraints', 'mid: no assassins')
    storage.setItem('fogless.filed', JSON.stringify({ 4: 'split' }))
    const store = loadStore(storage, matchKey('a', 'b'))
    expect(store.preps['a|b']).toMatchObject({ constraints: 'mid: no assassins', order: { 4: 'split' } })
    saveStore(storage, store)
    expect(storage.getItem('fogless.filed')).toBeNull()
    expect(loadStore(storage).preps['a|b'].constraints).toBe('mid: no assassins')
  })

  it('starts empty on a damaged store and keeps the eight most recent matchups, newest first', () => {
    const storage = new Memory()
    storage.setItem('burnorder.v1', '{not json')
    let store = loadStore(storage)
    expect(store).toEqual(emptyStore())
    for (let i = 0; i < 10; i++) store = remember(store, { us: 'a', them: `t${i}`, bestOf: 5 }, i)
    store = remember(store, { us: 'a', them: 't3', bestOf: 3 }, 99)
    expect(store.recent.length).toBe(8)
    expect(store.recent[0]).toMatchObject({ them: 't3', bestOf: 3 })
    expect(store.recent.filter(r => r.them === 't3').length).toBe(1)
  })
})

describe('what counts as proven', () => {
  it('is two stage games unless the coach says otherwise, and a damaged value falls back to it', () => {
    const storage = new Memory()
    expect(loadStore(storage).proven).toBe(2)
    saveStore(storage, { ...emptyStore(), proven: 3 })
    expect(loadStore(storage).proven).toBe(3)
    storage.setItem('burnorder.v1', JSON.stringify({ v: 1, proven: 'many' }))
    expect(loadStore(storage).proven).toBe(2)
  })

  it('travels with a shared prep, and only as a value the app offers', () => {
    expect(asShared({ ...shared, proven: 1 })!.proven).toBe(1)
    expect(asShared({ ...shared, proven: 7 })!.proven).toBeUndefined()
  })
})

describe('a suggested order', () => {
  it('is remembered as suggested, so it can follow the series until the coach changes it', () => {
    const storage = new Memory()
    saveStore(storage, { ...emptyStore(), preps: { 'a|b': { ...emptyPrep(), order: { 1: 'engage' }, auto: true } } })
    expect(loadStore(storage).preps['a|b'].auto).toBe(true)
    expect(asShared({ ...shared, prep: { ...shared.prep, auto: 'yes' } })).toBeNull()
  })
})

describe('shared preps', () => {
  it('survive a round trip through a link', async () => {
    const code = await encodeShared(shared)
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(await decodeShared(code)).toEqual({ ...shared, teams: undefined })
  })

  it('refuse cut links and foreign objects', async () => {
    const code = await encodeShared(shared)
    expect(await decodeShared(code.slice(0, code.length / 2))).toBeNull()
    expect(await decodeShared('not a prep')).toBeNull()
    expect(asShared({ v: 2 })).toBeNull()
    expect(asShared({ ...shared, them: 'a' })).toBeNull()
    expect(asShared({ ...shared, series: { ...shared.series, teams: ['a', 'c'] } })).toBeNull()
    expect(asShared({ ...shared, series: { ...shared.series, games: [{ blue: 'b', first: 'a', actions: [{ kind: 'steal' }] }] } })).toBeNull()
  })

  it('drops plans that are not plans', () => {
    const read = asShared({ ...shared, plans: [PLANS[1], { id: 'x' }] })!
    expect(read.plans!.map(p => p.id)).toEqual([PLANS[1].id])
    expect(isPlan(PLANS[0])).toBe(true)
  })

  it('names an exported file after the teams', () => {
    expect(fileName('Cloud9 Kia', 'Gen.G')).toBe('burn-order-cloud9-kia-vs-gen.g.json')
  })
})

describe('series loaded from Leaguepedia', () => {
  const team = (id: string): LibraryTeam => ({ id, name: id, league: 'L', region: '', games: 9, last: '2026-05-23', players: { mid: { name: 'P', games: 9, pool: [['Azir', 4]] } }, source: 'Leaguepedia', asOf: '2026-05-23' })
  const record = (id: string, teams: [string, string] = ['wiki:a@1', 'wiki:b@1']): WikiRecord => ({
    seriesId: id, matchId: id.slice(5), source: 'Leaguepedia', event: 'LCS 2026 Spring Playoffs', stage: 'Round 1', date: '2026-05-23', patch: '26.10', bestOf: 5,
    teams, names: { [teams[0]]: 'A', [teams[1]]: 'B' },
    games: [{ number: 1, sides: { [teams[0]]: 'blue', [teams[1]]: 'red' }, first: teams[1], winner: teams[0], players: {},
      draft: ORDER.map(([kind, who], i) => [who === 'F' ? teams[1] : teams[0], kind, `C${i}`] as [string, 'ban' | 'pick', string]) }],
  })

  it('travel in a share link with their record, and a damaged record is dropped', async () => {
    const rec = record('wiki:m1')
    const s: Shared = { ...shared, us: 'wiki:a@1', them: 'wiki:b@1', series: { bestOf: 5, teams: ['wiki:a@1', 'wiki:b@1'], games: [{ blue: 'wiki:a@1', first: 'wiki:b@1', actions: [], winner: null }], replay: true, record: 'wiki:m1' }, pools: {}, teams: [team('wiki:a@1'), team('wiki:b@1')], record: rec }
    const back = await decodeShared(await encodeShared(s))
    expect(back?.record).toEqual(rec)
    expect(back?.teams?.map(t => t.source)).toEqual(['Leaguepedia', 'Leaguepedia'])
    const cut = { ...rec, games: [{ ...rec.games[0], draft: rec.games[0].draft.slice(0, 19) }] }
    expect(asShared({ ...s, record: cut })?.record).toBeUndefined()
    expect(asShared({ ...s, record: { ...rec, seriesId: 'wiki:other' } })?.record).toBeUndefined()
  })

  it(`keep the ${RECORDS_KEPT} newest, and a loaded team only while a kept series or a recent matchup uses it`, () => {
    let store = emptyStore()
    for (let i = 0; i < RECORDS_KEPT + 2; i++) store = keepLoaded(store, [team(`wiki:a@${i}`), team(`wiki:b@${i}`)], record(`wiki:m${i}`, [`wiki:a@${i}`, `wiki:b@${i}`]))
    expect(Object.keys(store.records)).toHaveLength(RECORDS_KEPT)
    expect(store.records['wiki:m0']).toBeUndefined()
    expect(store.teams.some(t => t.id === 'wiki:a@0')).toBe(false)
    expect(store.teams.some(t => t.id === `wiki:a@${RECORDS_KEPT + 1}`)).toBe(true)
    const storage = new Memory()
    saveStore(storage, store)
    expect(Object.keys(loadStore(storage).records)).toEqual(Object.keys(store.records))
    store = keepLoaded(store, [team('wiki:today@x')])
    expect(store.teams.some(t => t.id === 'wiki:today@x')).toBe(true)
    store = keepLoaded(store, [team('wiki:twice@x'), team('wiki:twice@x')])
    expect(store.teams.filter(t => t.id === 'wiki:twice@x')).toHaveLength(1)
  })

  it('refuse a record with both teams on one side or an id a browser would sort as a number', () => {
    const rec = record('wiki:m9')
    const [a, b] = rec.teams
    const s: Shared = { ...shared, us: a, them: b, series: { bestOf: 5, teams: [a, b], games: [{ blue: a, first: b, actions: [], winner: null }], replay: true, record: 'wiki:m9' }, pools: {}, record: rec }
    expect(asShared(s)?.record).toEqual(rec)
    expect(asShared({ ...s, record: { ...rec, games: [{ ...rec.games[0], sides: { [a]: 'blue', [b]: 'blue' } }] } })?.record).toBeUndefined()
    expect(asShared({ ...s, series: { ...s.series, record: '42' }, record: { ...rec, seriesId: '42' } })?.record).toBeUndefined()
  })
})

describe('palette ranking', () => {
  it('puts word starts before substrings before scattered letters', () => {
    expect(rank('', 'anything')).toBe(0)
    expect(rank('gen', 'Gen.G')).toBe(0)
    expect(rank('geng', 'Gen.G')).toBe(0)
    expect(rank('burn', 'Suggest a burn order')).toBe(1)
    expect(rank('urn', 'Suggest a burn order')).toBe(2)
    expect(rank('sbo', 'Suggest a burn order')).toBe(3)
    expect(rank('zzz', 'Suggest a burn order')).toBeNull()
  })
})
