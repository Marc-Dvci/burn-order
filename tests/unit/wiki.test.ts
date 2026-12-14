import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Pack } from '../../src/core/pack'
import { BACKOFF, cargo, championPool, distinct, draftOf, eventName, loadSeries, matchOf, NO_BAN, quote, schedule, teamsToday, wikiTeamId, type WikiRow } from '../../src/core/wiki'

/** Leaguepedia's answers to the importer's queries, recorded once by tests/eval/wiki.eval.ts. */
const responses = JSON.parse(readFileSync('tests/fixtures/wiki/responses.json', 'utf8')) as Record<string, unknown>
const replay = (async (url: string) => {
  const body = responses[String(url)]
  if (!body) throw new Error(`no recorded answer for ${url}`)
  return new Response(JSON.stringify(body))
}) as unknown as typeof fetch
const pack = JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack
const SHOWCASE = 'LCS/2026 Season/Spring Playoffs_Round 1_1'
const NOW = '2026-12-14 00:00:00'

async function showcase() {
  const matches = await schedule('Cloud9', '2026-05-01', { fetch: replay }, NOW)
  return { matches, loaded: await loadSeries(matches.find(m => m.id === SHOWCASE)!, { fetch: replay }) }
}

describe('reading a team from Leaguepedia', () => {
  it('lists the Bo3 and Bo5 matches of a team, newest first, and leaves out Bo1 games', async () => {
    const { matches } = await showcase()
    expect(matches.length).toBeGreaterThan(10)
    expect(matches.every(m => m.bestOf === 3 || m.bestOf === 5)).toBe(true)
    expect(matches.map(m => m.start)).toEqual([...matches.map(m => m.start)].sort().reverse())
    const final = matches.find(m => m.id === SHOWCASE)!
    expect(final).toMatchObject({ teams: ['Cloud9', 'FlyQuest'], score: [3, 2], bestOf: 5, state: 'played', event: 'LCS 2026 Spring Playoffs', round: 'Round 1' })
  })

  it('rebuilds the showcase series exactly as GRID recorded it: sides, first drafter, all 100 actions and the winners', async () => {
    const { loaded } = await showcase()
    const grid = pack.showcase!
    const gridName = (id: string) => (grid.names[id] === 'Cloud9 Kia' ? 'Cloud9' : grid.names[id])
    const wikiName = (id: string) => loaded.record.names[id]
    expect(loaded.record.games).toHaveLength(grid.games.length)
    for (const [i, g] of grid.games.entries()) {
      const w = loaded.record.games[i]
      expect(w.number).toBe(g.number)
      expect(wikiName(w.first)).toBe(gridName(g.first))
      expect(wikiName(w.winner)).toBe(gridName(g.winner))
      expect(Object.fromEntries(Object.entries(w.sides).map(([t, s]) => [wikiName(t), s]))).toEqual(Object.fromEntries(Object.entries(g.sides).map(([t, s]) => [gridName(t), s])))
      expect(w.draft.map(([t, k, c]) => [wikiName(t), k, c])).toEqual(g.draft.map(([t, k, c]) => [gridName(t), k, c]))
    }
    expect(loaded.record).toMatchObject({ bestOf: 5, date: '2026-05-23', patch: '26.10', source: 'Leaguepedia', matchId: SHOWCASE })
  })

  it('gives every player the stage games the data pipeline counted for the same day', async () => {
    const { loaded } = await showcase()
    const shipped = pack.plans!.pools
    let compared = 0
    for (const team of loaded.teams) {
      const gridTeam = pack.showcase!.teams.find(t => (pack.showcase!.names[t] === 'Cloud9 Kia' ? 'Cloud9' : pack.showcase!.names[t]) === team.name)!
      for (const [role, player] of Object.entries(team.players)) {
        const piped = new Map(shipped[gridTeam][role as keyof typeof shipped[string]]!.pool.filter(([, n]) => n > 0).map(([c, n]) => [c, n]))
        expect(player!.name.toLowerCase()).toBe(shipped[gridTeam][role as keyof typeof shipped[string]]!.name.toLowerCase())
        for (const [champion, n] of player!.pool) {
          expect([champion, piped.get(champion)]).toEqual([champion, n])
          compared++
        }
        if (player!.pool.length < 20) expect(player!.pool.length).toBe(piped.size)
      }
    }
    expect(compared).toBeGreaterThan(120)
    expect(loaded.teams[0].id).toBe(wikiTeamId('Cloud9', '2026-05-23'))
    expect(loaded.stageGames).toBe(888)
  })

  it('reads teams as they stand on a day: the latest line-up of each, and their pools', async () => {
    const { teams, stageGames } = await teamsToday(['FlyQuest', 'Cloud9'], '2026-12-10', { fetch: replay })
    expect(teams.map(t => t.name)).toEqual(['FlyQuest', 'Cloud9'])
    for (const team of teams) {
      expect(Object.keys(team.players)).toHaveLength(5)
      expect(team.asOf).toBe('2026-12-10')
      for (const player of Object.values(team.players)) expect(player!.pool.length).toBeGreaterThan(0)
    }
    expect(stageGames).toBeGreaterThan(500)
  })

  it('keeps two teams whose names make the same id apart', () => {
    const a = { id: 'wiki:team-a@2026-05-23', name: 'Team-A', league: 'L', region: '', games: 1, last: '', players: {} }
    const b = { ...a, name: 'Team A' }
    expect(distinct([a, b]).map(t => t.id)).toEqual(['wiki:team-a@2026-05-23', 'wiki:team-a@2026-05-23-2'])
  })

  it('refuses an answer it cannot read rather than keep it as no rows', async () => {
    const cache = new Map()
    const odd = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ warnings: {} })))
    await expect(cargo({ tables: 'T', fields: 'F', where: 'x', limit: 0 }, { cache, fetch: odd as unknown as typeof fetch, sleep: async () => {} })).rejects.toThrow('cannot read')
    expect(cache.size).toBe(0)
  })

  it('reads a match and its pools in two requests, and the second load of a series in none', async () => {
    const asked: string[] = []
    const counting = (async (url: string) => { asked.push(url); return replay(url) }) as unknown as typeof fetch
    const cache = new Map()
    const match = (await schedule('Cloud9', '2026-05-01', { fetch: replay }, NOW)).find(m => m.id === SHOWCASE)!
    await loadSeries(match, { fetch: counting, cache })
    expect(asked).toHaveLength(2)
    await loadSeries(match, { fetch: counting, cache })
    expect(asked).toHaveLength(2)
  })
})

describe('the Cargo client', () => {
  const page = (n: number, from = 0) => ({ cargoquery: Array.from({ length: n }, (_, i) => ({ title: { GameId: String(from + i) } })) })
  const answer = (body: unknown) => new Response(JSON.stringify(body))
  const query = { tables: 'ScoreboardPlayers', fields: 'GameId', where: 'Link="x"' }

  it('reads page after page until a short page', async () => {
    const get = vi.fn().mockResolvedValueOnce(answer(page(500))).mockResolvedValueOnce(answer(page(3, 500)))
    const rows = await cargo(query, { cache: new Map(), fetch: get as unknown as typeof fetch })
    expect(rows).toHaveLength(503)
    expect(String(get.mock.calls[1][0])).toContain('offset=500')
  })

  it('waits and tries again when Leaguepedia asks for a pause', async () => {
    const waits: number[] = []
    const get = vi.fn().mockResolvedValueOnce(answer({ error: { code: 'ratelimited' } })).mockResolvedValueOnce(answer(page(2)))
    const rows = await cargo(query, { cache: new Map(), fetch: get as unknown as typeof fetch, onWait: s => waits.push(s), sleep: async () => {} })
    expect(rows).toHaveLength(2)
    expect(waits).toEqual([BACKOFF[0]])
  })

  it('gives up with a plain message after repeated failures', async () => {
    const get = vi.fn().mockRejectedValue(new TypeError('offline'))
    await expect(cargo(query, { cache: new Map(), fetch: get as unknown as typeof fetch, sleep: async () => {} })).rejects.toThrow('Leaguepedia could not be reached.')
    expect(get).toHaveBeenCalledTimes(3)
    const busy = vi.fn().mockImplementation(async () => answer({ error: { code: 'ratelimited' } }))
    await expect(cargo(query, { cache: new Map(), fetch: busy as unknown as typeof fetch, sleep: async () => {} })).rejects.toThrow('busy')
  })

  it('stops at once when the reader is closed', async () => {
    const stop = new AbortController()
    stop.abort()
    const get = vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    await expect(cargo(query, { cache: new Map(), fetch: get as unknown as typeof fetch, signal: stop.signal })).rejects.toThrow('aborted')
    expect(get).toHaveBeenCalledTimes(1)
  })
})

describe('reading the rows', () => {
  it('quotes names with quotes and backslashes', () => {
    expect(quote('Team "Q"')).toBe('"Team \\"Q\\""')
    expect(quote('a\\b')).toBe('"a\\\\b"')
  })

  it('names events the way people say them', () => {
    expect(eventName('LCS/2026 Season/Spring Playoffs')).toBe('LCS 2026 Spring Playoffs')
    expect(eventName('2026 Season World Championship/Play-In')).toBe('2026 World Championship Play-In')
  })

  it('tells played, live and coming matches apart', () => {
    const row = (extra: WikiRow): WikiRow => ({ MatchId: 'm', OverviewPage: 'X/1', Team1: 'A', Team2: 'B', BestOf: '5', Team1Score: '', Team2Score: '', Winner: '', 'DateTime UTC': '2027-01-20 18:00:00', ...extra })
    expect(matchOf(row({ Team1Score: '3', Team2Score: '1', Winner: '1' }), NOW)?.state).toBe('played')
    expect(matchOf(row({ Team1Score: '1', Team2Score: '1' }), NOW)?.state).toBe('live')
    expect(matchOf(row({}), NOW)?.state).toBe('coming')
    expect(matchOf(row({ 'DateTime UTC': '2026-12-13 20:00:00' }), NOW)?.state).toBe('live')
    expect(matchOf(row({ 'DateTime UTC': '2026-11-02 20:00:00' }), NOW)).toBeNull()
    expect(matchOf(row({ 'DateTime UTC': '2026-11-02 20:00:00', Team1Score: '1', Team2Score: '0' }), NOW)?.state).toBe('live')
    expect(matchOf(row({ BestOf: '1' }), NOW)).toBeNull()
  })

  it('lays a draft out in tournament order, first drafter first, and keeps a missing ban in its slot', () => {
    const row: WikiRow = { Team1: 'A', Team2: 'B' }
    for (const t of ['Team1', 'Team2']) for (let n = 1; n <= 5; n++) { row[`${t}Ban${n}`] = `${t}b${n}`; row[`${t}Pick${n}`] = `${t}p${n}` }
    row.Team2Ban3 = 'None'
    const draft = draftOf(row, { A: 'a', B: 'b' })
    expect(draft.slice(0, 6).map(a => a[2])).toEqual(['Team1b1', 'Team2b1', 'Team1b2', 'Team2b2', 'Team1b3', NO_BAN])
    expect(draft.slice(6, 12).map(a => `${a[0]}:${a[2]}`)).toEqual(['a:Team1p1', 'b:Team2p1', 'b:Team2p2', 'a:Team1p2', 'a:Team1p3', 'b:Team2p3'])
    expect(draft.slice(16).map(a => `${a[0]}:${a[2]}`)).toEqual(['b:Team2p4', 'a:Team1p4', 'a:Team1p5', 'b:Team2p5'])
  })

  it('builds a pool from the role, or from every role for a player new to it, most played first', () => {
    const rows = [
      { link: 'P', role: 'mid' as const, champion: 'Azir', games: 2 },
      { link: 'P', role: 'mid' as const, champion: 'Ahri', games: 1 },
      { link: 'P', role: 'top' as const, champion: 'Gnar', games: 1 },
      { link: 'P', role: 'top' as const, champion: 'Azir', games: 2 },
      { link: 'Q', role: 'mid' as const, champion: 'Zoe', games: 5 },
    ]
    expect(championPool(rows, 'P', 'mid')).toEqual([['Azir', 2], ['Ahri', 1]])
    expect(championPool(rows, 'P', 'support')).toEqual([['Azir', 4], ['Ahri', 1], ['Gnar', 1]])
    const many = Array.from({ length: 25 }, (_, i) => ({ link: 'R', role: 'bot' as const, champion: `C${String(i).padStart(2, '0')}`, games: 30 - i }))
    expect(championPool(many, 'R', 'bot')).toHaveLength(20)
  })
})
