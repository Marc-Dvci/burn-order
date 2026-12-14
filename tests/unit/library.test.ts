import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import libraryJson from '../fixtures/library.json'
import { boardFor, poolsOf } from '../../src/core/board'
import { decision } from '../../src/core/series'
import { forecast } from '../../src/core/forecast'
import { allChampions, augment, blankTeam, customId, editPool, teamOptions, type Library, type LibraryTeam } from '../../src/core/library'
import { ROLES, type Pack } from '../../src/core/pack'
import { fromShowcase, type SeriesState } from '../../src/core/series'

const pack = packJson as unknown as Pack
const library = libraryJson as unknown as Library
const show = pack.showcase!
const c9 = show.teams.find(t => show.names[t] === 'Cloud9 Kia')!
const geng = library.teams.find(t => t.name === 'Gen.G')!

describe('the league library', () => {
  it('holds hundreds of teams, each with five players and pools of real champions', () => {
    expect(library.teams.length).toBeGreaterThan(400)
    const known = new Set(allChampions(pack))
    expect(known.size).toBe(173)
    for (const t of library.teams) {
      expect(t.games).toBeGreaterThanOrEqual(10)
      for (const p of Object.values(t.players)) for (const [c, n] of p!.pool) expect(known.has(c) && n > 0).toBe(true)
    }
    expect(Object.keys(geng.players).sort()).toEqual([...ROLES].sort())
  })
})

describe('augment', () => {
  const merged = augment(pack, [geng])
  const series: SeriesState = { bestOf: 5, teams: [c9, geng.id], games: [{ blue: geng.id, first: c9, actions: [], winner: null }] }

  it('leaves the pack it was given untouched', () => {
    expect(pack.memory.teams[geng.id]).toBeUndefined()
    expect(pack.plans!.pools[geng.id]).toBeUndefined()
    expect(merged.memory.teams[geng.id].name).toBe('Gen.G')
  })

  it('gives a library team a plan board from its pools', () => {
    const rows = boardFor(merged, series, geng.id)
    expect(rows.length).toBe(8)
    expect(rows.every(r => r.length === 5)).toBe(true)
    expect(rows.some(r => r[0].open)).toBe(true)
    expect(poolsOf(merged, geng.id).mid?.[0].champion).toBe(geng.players.mid!.pool[0][0])
  })

  it('feeds the forecast its player pools: a pool champion outranks the same champion without them', () => {
    // Cloud9 Kia bans first: Gen.G's pools are the enemy pools the ban forecast reads
    const state = decision(series)!
    const top = geng.players.mid!.pool[0][0]
    const withPools = forecast(merged, state).find(c => c.champion === top)!.p
    const bare = augment(pack, [{ ...geng, players: { ...geng.players, mid: { ...geng.players.mid!, pool: [] } } }])
    const without = forecast(bare, state).find(c => c.champion === top)!.p
    expect(withPools).toBeGreaterThan(without)
  })

  it('applies pool edits to GRID teams: dropped champions leave, practice picks join', () => {
    const before = poolsOf(pack, c9).top!.map(e => e.champion)
    const edited = augment(pack, [], { [c9]: { top: { drop: ['Gwen'], name: 'Thanatos' } } })
    const after = poolsOf(edited, c9).top!.map(e => e.champion)
    expect(before).toContain('Gwen')
    expect(after).not.toContain('Gwen')
    const g5 = fromShowcase(pack, 5, 0)
    expect(boardFor(edited, g5, c9)[5][4].open).toBe(false)
    // Jax is a split pusher: practising him reopens the plan
    const practised = augment(pack, [], { [c9]: { top: { drop: ['Gwen'], add: ['Jax'] } } })
    expect(poolsOf(practised, c9).top!.map(e => e.champion)).toContain('Jax')
    expect(boardFor(practised, g5, c9)[5][4].open).toBe(true)
  })
})

describe('typed teams and edits', () => {
  it('makes unique ids for typed teams', () => {
    expect(customId('Rift Academy')).toBe('my:rift-academy')
    expect(customId('Rift Academy', ['my:rift-academy'])).toBe('my:rift-academy-2')
    const t = blankTeam('Rift Academy')
    expect(t.custom).toBe(true)
    expect(Object.keys(t.players)).toEqual([...ROLES])
  })

  it("credits a typed team's champions in the forecast's pools though they have no stage games", () => {
    const typed: LibraryTeam = { ...blankTeam('Rift Academy'), players: { mid: { name: 'Pip', games: 0, pool: [['Ahri', 0], ['Azir', 3]] } } }
    const merged = augment(pack, [typed])
    expect(merged.memory.players[`${typed.id}:mid`].pool).toEqual({ Ahri: 1, Azir: 3 })
    expect(merged.plans!.pools[typed.id].mid!.pool).toEqual([['Ahri', 0, 0], ['Azir', 3, 0]])
  })

  it('edits a pool without duplicates, a dropped add stays out', () => {
    const pool: [string, number, number][] = [['Ahri', 3, 0], ['Azir', 2, 1]]
    expect(editPool(pool, { add: ['Ahri', 'Syndra'], drop: ['Azir'] })).toEqual([['Ahri', 3, 0], ['Syndra', 0, 0]])
    expect(editPool(pool, { add: ['Syndra'], drop: ['Syndra'] })).toEqual(pool)
    expect(editPool(pool, undefined)).toEqual(pool)
  })

  it('lists the coach\'s own teams first, then the library with today\'s line-ups; the GRID teams only until it is there', () => {
    const typed: LibraryTeam = { ...blankTeam('Rift Academy'), players: {} }
    const options = teamOptions(pack, library, [typed])
    expect(options[0]).toMatchObject({ name: 'Rift Academy', custom: true })
    expect(options.slice(1).map(o => o.id)).toEqual(library.teams.map(t => t.id))
    expect(options.some(o => o.grid)).toBe(false)
    const early = teamOptions(pack, null, [typed])
    expect(early.slice(1).map(o => o.id)).toEqual(Object.keys(pack.scout))
    expect(early.slice(1).every(o => o.grid)).toBe(true)
  })
})
