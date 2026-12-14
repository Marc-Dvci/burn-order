import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { LibraryTeam } from '../../src/core/library'
import { ROLES, type Kind } from '../../src/core/pack'
import { asShared, decodeShared, emptyPrep, emptyStore, encodeShared, keepLoaded, RECORDS_KEPT, type Shared, type Store } from '../../src/core/prep'
import { ORDER } from '../../src/core/series'
import { POOL_CAP } from '../../src/core/library'
import { cargo, championPool, draftOf, LIVE_HOURS, matchOf, NO_BAN, type StageRow, type WikiRecord, type WikiRow } from '../../src/core/wiki'

const seed = 20261214
const runs = { seed, numRuns: 200 }
const champion = fc.string({ unit: fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'), minLength: 1, maxLength: 12 }).map(s => `C${s}`)
const ban = fc.oneof(champion, fc.constantFrom('', 'None', 'Loss of Ban'), fc.constant(null))

describe('Leaguepedia importer properties', () => {
  it('puts each drafter’s numbered picks and bans in tournament order', () => {
    const side = fc.record({ bans: fc.array(ban, { minLength: 5, maxLength: 5 }), picks: fc.array(champion, { minLength: 5, maxLength: 5 }) })
    fc.assert(fc.property(side, side, (first, second) => {
      const row: WikiRow = { Team1: 'first', Team2: 'second' }
      for (const [i, values] of [first, second].entries()) {
        values.bans.forEach((value, n) => { if (value !== null) row[`Team${i + 1}Ban${n + 1}`] = value })
        values.picks.forEach((value, n) => { row[`Team${i + 1}Pick${n + 1}`] = `${i}-${value}` })
      }
      const ids = { first: 'id-first', second: 'id-second' }
      const draft = draftOf(row, ids)
      const count = { F: { ban: 0, pick: 0 }, S: { ban: 0, pick: 0 } }
      expect(draft).toHaveLength(20)
      for (const [i, [kind, who]] of ORDER.entries()) {
        const n = ++count[who][kind]
        const raw = row[`Team${who === 'F' ? 1 : 2}${kind === 'ban' ? 'Ban' : 'Pick'}${n}`]
        const expected = kind === 'ban' && (!raw || raw === 'None' || raw === 'Loss of Ban') ? NO_BAN : raw
        expect(draft[i]).toEqual([who === 'F' ? ids.first : ids.second, kind, expected])
        if (kind === 'pick') expect(draft[i][2]).not.toBe(NO_BAN)
      }
    }), runs)
  })

  it('sums only the player’s role, falling back to all roles, independently of row order', () => {
    const row = fc.record({
      link: fc.constantFrom('P', 'Q', 'R'), role: fc.constantFrom(...ROLES),
      champion: fc.integer({ min: 0, max: 39 }).map(n => `C${n}`), games: fc.integer({ min: 1, max: 20 }),
    })
    const rankedRows = fc.array(fc.tuple(row, fc.nat()), { maxLength: 100 })
    fc.assert(fc.property(rankedRows, fc.constantFrom('P', 'Q', 'R'), fc.constantFrom(...ROLES), (ranked, link, role) => {
      const rows: StageRow[] = ranked.map(([r]) => r)
      const mine = rows.filter(r => r.link === link)
      const inRole = mine.filter(r => r.role === role)
      const eligible = inRole.length ? inRole : mine
      const names = [...new Set(eligible.map(r => r.champion))]
      const expected: [string, number][] = names.map(name => [name, eligible.filter(r => r.champion === name).reduce((sum, r) => sum + r.games, 0)])
      expected.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      const shuffled = ranked.map(([r, key], index) => ({ r, key, index })).sort((a, b) => a.key - b.key || a.index - b.index).map(x => x.r)
      const pool = championPool(rows, link, role)
      expect(pool).toEqual(expected.slice(0, POOL_CAP))
      expect(pool.length).toBeLessThanOrEqual(POOL_CAP)
      expect(championPool(shuffled, link, role)).toEqual(pool)
    }), runs)
  })

  it('classifies scores and starts, including the live-window boundaries', () => {
    const now = '2026-12-14 12:00:00'
    const instant = Date.parse('2026-12-14T12:00:00Z')
    const offset = fc.oneof(fc.integer({ min: -172800, max: 172800 }), fc.constantFrom(-LIVE_HOURS * 3600 - 1, -LIVE_HOURS * 3600, -1, 0, 1))
    fc.assert(fc.property(fc.constantFrom(1, 2, 3, 4, 5, 7), fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), fc.boolean(), fc.option(offset, { nil: null }), (bestOf, a, b, winner, seconds) => {
      const start = seconds === null ? '' : new Date(instant + seconds * 1000).toISOString().replace('T', ' ').slice(0, 19)
      const row: WikiRow = { MatchId: 'm', Team1: 'A', Team2: 'B', BestOf: String(bestOf), Team1Score: String(a), Team2Score: String(b), Winner: winner ? '1' : '', 'DateTime UTC': start }
      let expected: 'played' | 'live' | 'coming' | null
      if (bestOf !== 3 && bestOf !== 5) expected = null
      else if (winner || Math.max(a, b) >= Math.ceil(bestOf / 2)) expected = 'played'
      else if (a === 0 && b === 0 && seconds !== null && seconds < -LIVE_HOURS * 3600) expected = null
      else if (a > 0 || b > 0 || (seconds !== null && seconds <= 0)) expected = 'live'
      else expected = 'coming'
      expect(matchOf(row, now)?.state ?? null).toBe(expected)
    }), runs)
  })

  it('reads every page in order, retrying each rate-limited page and reporting each wait', async () => {
    const sizes = fc.oneof(fc.integer({ min: 0, max: 1700 }), fc.constantFrom(0, 1, 499, 500, 501, 1700))
    const limits = fc.oneof(fc.integer({ min: 1, max: 500 }), fc.constantFrom(1, 2, 499, 500))
    await fc.assert(fc.asyncProperty(sizes, limits, fc.nat(), async (size, limit, pattern) => {
      const rows = Array.from({ length: size }, (_, i) => ({ GameId: String(i) }))
      const attempts = new Map<number, number>()
      const waits: number[] = []
      let refusals = 0
      const get = (async (input: string | URL | Request) => {
        const url = new URL(String(input))
        expect(Number(url.searchParams.get('limit'))).toBe(limit)
        const offset = Number(url.searchParams.get('offset'))
        expect(offset % limit).toBe(0)
        const attempt = attempts.get(offset) ?? 0
        attempts.set(offset, attempt + 1)
        const refused = (pattern + offset / limit) % 3
        if (attempt < refused) {
          refusals++
          return { ok: true, json: async () => ({ error: { code: 'ratelimited' } }) } as Response
        }
        return { ok: true, json: async () => ({ cargoquery: rows.slice(offset, offset + limit).map(title => ({ title })) }) } as Response
      }) as typeof fetch
      const actual = await cargo({ tables: 'T', fields: 'GameId', where: '1', limit }, { fetch: get, cache: new Map(), sleep: async () => {}, onWait: n => waits.push(n) })
      expect(actual).toEqual(rows)
      expect(waits).toHaveLength(refusals)
      expect([...attempts.keys()]).toEqual(Array.from({ length: Math.floor(size / limit) + 1 }, (_, i) => i * limit))
    }), { seed, numRuns: 100 })
  })
})

const team = (id: string, custom = false): LibraryTeam => ({
  id, name: id, league: 'L', region: '', games: 0, last: '', players: {},
  ...(custom ? { custom: true as const } : { source: 'Leaguepedia' as const }),
})

function record(id: string, teams: [string, string], champions: string[] = Array.from({ length: 20 }, (_, i) => `C${i}`)): WikiRecord {
  return {
    seriesId: id, matchId: id, source: 'Leaguepedia', event: 'Event', stage: 'Final', date: '2026-12-14', patch: '26.1', bestOf: 5,
    teams, names: { [teams[0]]: teams[0], [teams[1]]: teams[1] },
    games: [{ number: 1, sides: { [teams[0]]: 'blue', [teams[1]]: 'red' }, first: teams[0], winner: teams[1], players: {},
      draft: ORDER.map(([kind, who], i) => [teams[who === 'F' ? 0 : 1], kind, champions[i]] as [string, Kind, string]) }],
  }
}

describe('loaded Leaguepedia records', () => {
  it('retains the newest records and only referenced, recently loaded, or typed teams', () => {
    const operation = fc.record({ id: fc.integer({ min: 0, max: 24 }), withRecord: fc.boolean() })
    fc.assert(fc.property(fc.array(operation, { maxLength: 35 }), operations => {
      const typed = team('my:typed', true)
      const recentTeam = 'wiki:recent'
      let store: Store = { ...emptyStore(), teams: [typed, team(recentTeam)], recent: [{ us: recentTeam, them: 'external', bestOf: 5, at: 1 }] }
      const newest: string[] = []
      const all = [...Array.from({ length: RECORDS_KEPT + 2 }, (_, id) => ({ id, withRecord: true })), ...operations]
      for (const op of all) {
        const ids: [string, string] = [`wiki:a${op.id}`, `wiki:b${op.id}`]
        const id = `wiki:match${op.id}`
        if (op.withRecord) {
          const previous = newest.indexOf(id)
          if (previous !== -1) newest.splice(previous, 1)
          newest.push(id)
          if (newest.length > RECORDS_KEPT) newest.shift()
        }
        store = keepLoaded(store, ids.map(x => team(x)), op.withRecord ? record(id, ids) : undefined)
        expect(Object.keys(store.records)).toEqual(newest)
        expect(Object.keys(store.records).length).toBeLessThanOrEqual(RECORDS_KEPT)
        const used = new Set([...Object.values(store.records).flatMap(r => r.teams), recentTeam, ...ids])
        expect(store.teams).toContainEqual(typed)
        expect(store.teams.map(t => t.id)).toContain(recentTeam)
        for (const rec of Object.values(store.records)) for (const id of rec.teams) expect(store.teams.map(t => t.id)).toContain(id)
        for (const t of store.teams) if (t.source === 'Leaguepedia') expect(used.has(t.id)).toBe(true)
      }
    }), runs)
  })

  it('round-trips records and drops one with a foreign team, invalid kind, or incomplete draft', async () => {
    const champions = fc.array(champion, { minLength: 20, maxLength: 20 })
    await fc.assert(fc.asyncProperty(champions, fc.integer({ min: 0, max: 19 }), fc.string({ maxLength: 30 }), async (names, index, notes) => {
      const teams: [string, string] = ['wiki:a', 'wiki:b']
      const rec = record('wiki:match', teams, names)
      const shared: Shared = {
        v: 1, us: teams[0], them: teams[1],
        series: { bestOf: 5, teams, games: [{ blue: teams[0], first: teams[0], actions: [], winner: null }], replay: true, record: rec.seriesId },
        prep: { ...emptyPrep(), notes }, teams: teams.map(id => team(id)), record: rec,
      }
      const decoded = await decodeShared(await encodeShared(shared))
      expect(decoded?.record).toEqual(rec)
      expect(decoded?.prep).toEqual(shared.prep)
      const draft = rec.games[0].draft
      const foreign = draft.map((action, i) => i === index ? ['wiki:foreign', action[1], action[2]] : action)
      const wrongKind = draft.map((action, i) => i === index ? [action[0], 'steal', action[2]] : action)
      const baseline = asShared({ ...shared, record: undefined })
      for (const damaged of [foreign, wrongKind, draft.slice(0, 19)]) {
        const read = asShared({ ...shared, record: { ...rec, games: [{ ...rec.games[0], draft: damaged }] } })
        expect(read).not.toBeNull()
        expect(read?.record).toBeUndefined()
        expect(read).toEqual(baseline)
      }
    }), { seed, numRuns: 100 })
  })
})