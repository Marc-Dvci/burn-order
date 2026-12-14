import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { basisFor } from '../../src/core/asof'
import { loadPlayed, playedSeries } from '../../src/core/archive'
import { Drafts, isFearless, playerKey } from '../../src/core/drafts'
import { forecast } from '../../src/core/forecast'
import { augment, libraryFrom, twinOf, type LibraryTeam } from '../../src/core/library'
import { ROLES, type Kind, type Pack } from '../../src/core/pack'
import { decision, fromShowcase, record, replay as played, open, type SeriesState } from '../../src/core/series'
import { loadSeries, NO_BAN, schedule } from '../../src/core/wiki'

const bytes = readFileSync('public/data/drafts.bin')
const pack = JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack
const python = JSON.parse(readFileSync('tests/fixtures/library.json', 'utf8')) as { asOf: string; teams: (LibraryTeam & { games: number })[]; leagues: unknown[] }
const parity = JSON.parse(readFileSync('tests/fixtures/asof-parity.json', 'utf8')) as {
  match: string; day: string; elo: Record<string, number>; decisions: [Kind, number, [string, number][]][]
}[]
const responses = JSON.parse(readFileSync('tests/fixtures/wiki/responses.json', 'utf8')) as Record<string, unknown>
const replay = (async (url: string) => new Response(JSON.stringify(responses[String(url)]))) as unknown as typeof fetch
const SHOWCASE = 'LCS/2026 Season/Spring Playoffs_Round 1_1'

let drafts: Drafts
beforeAll(async () => { drafts = await Drafts.read(bytes) })

describe('the draft file', () => {
  it('holds every pro draft since January 2025, oldest first', () => {
    expect(drafts.size).toBeGreaterThan(26_000)
    expect(drafts.dayOf(0)).toBe('2025-01-11')
    expect(drafts.asOf).toBe('2026-12-10')
    const { day } = drafts.columns
    expect(day.every((d, i) => i === 0 || d >= day[i - 1])).toBe(true)
    expect(drafts.before(drafts.asOf)).toBe(drafts.size)
    expect(drafts.before('2025-01-11')).toBe(0)
    expect(drafts.dayOf(drafts.before('2026-05-23'))).toBe('2026-05-23')
  })

  it('reads a game as Leaguepedia lists it', () => {
    const [g] = drafts.gamesOfMatch(SHOWCASE)
    const game = drafts.game(g)
    expect(game).toMatchObject({ match: SHOWCASE, number: 1, day: '2026-05-23', patch: '26.10', ordered: true })
    expect([game.blue.team, game.red.team].sort()).toEqual(['Cloud9', 'FlyQuest'])
    for (const side of [game.blue, game.red]) expect([...side.picks].sort()).toEqual(Object.values(side.champions).sort())
    expect(drafts.gamesOfPlayer(playerKey('Vulcan (Philippe Laflamme)')).length).toBeGreaterThan(50)
  })

  it('refuses a file that is cut', async () => {
    await expect(Drafts.read(bytes.subarray(0, bytes.length >> 1))).rejects.toThrow()
    expect(() => new Drafts(new Uint8Array([2, 0, 0, 0, 123, 125]))).toThrow()
  })

  it('tells hard Fearless series from the others', () => {
    expect(isFearless(drafts, drafts.gamesOfMatch(SHOWCASE))).toBe(true)
    expect(isFearless(drafts, drafts.gamesOfMatch(SHOWCASE).slice(1))).toBe(false)
  })
})

describe('the league library, counted in the browser', () => {
  it('is the one the Python pipeline builds: every team, line-up, pool and count', () => {
    const built = libraryFrom(drafts)
    expect(built.asOf).toBe(python.asOf)
    expect(built.teams.length).toBe(python.teams.length)
    expect(built.teams).toEqual(python.teams)
    expect(built.leagues).toEqual(python.leagues)
  })

  it('finds the Leaguepedia team behind each GRID team, title sponsors aside', () => {
    const twins = Object.fromEntries(Object.values(pack.scout).map(s => [s.name, twinOf(s.name, drafts.teams)]))
    expect(twins).toMatchObject({ 'Cloud9 Kia': 'Cloud9', 'Team Liquid Alienware': 'Team Liquid', LYON: 'LYON (2024 American Team)', 'Karmine Corp Blue': 'Karmine Corp Blue', FlyQuest: 'FlyQuest' })
    expect(Object.values(twins).every(Boolean)).toBe(true)
    expect(twinOf('A team nobody has heard of', drafts.teams)).toBeNull()
  })
})

describe('a series read from the file', () => {
  it('is the one Leaguepedia answers live: drafts, sides, winners, line-ups and pools', async () => {
    const live = await loadSeries((await schedule('Cloud9', '2026-05-01', { fetch: replay }, '2026-12-14 00:00:00')).find(m => m.id === SHOWCASE)!, { fetch: replay })
    const file = loadPlayed(drafts, SHOWCASE)!
    // the two sources list the teams in their own order; everything else is the same
    const sorted = <T extends { id: string }>(teams: readonly T[]) => [...teams].sort((a, b) => a.id.localeCompare(b.id))
    expect(sorted(file.teams)).toEqual(sorted(live.teams))
    expect({ ...file.record, teams: [...file.record.teams].sort() }).toEqual({ ...live.record, teams: [...live.record.teams].sort() })
    expect(file.stageGames).toBe(live.stageGames)
  })

  it('lists a team\'s series newest first, with the score and the format', () => {
    const list = playedSeries(drafts, 'Cloud9')
    expect(list.map(m => m.start)).toEqual([...list.map(m => m.start)].sort().reverse())
    const showcase = list.find(m => m.id === SHOWCASE)!
    expect(showcase.score[showcase.teams.indexOf('Cloud9')]).toBe(3)
    expect(showcase).toMatchObject({ bestOf: 5, round: 'Round 1', event: 'LCS 2026 Spring Playoffs', state: 'played' })
    expect(list.every(m => Math.max(...m.score) === Math.ceil(m.bestOf / 2))).toBe(true)
    expect(new Set(drafts.teams.flatMap(t => playedSeries(drafts, t)).map(m => m.id)).size).toBe(6866)
    expect(playedSeries(drafts, 'nobody')).toEqual([])
    expect(loadPlayed(drafts, 'nothing')).toBeNull()
  })
})

describe('the forecast as of a day', () => {
  const replayed = (match: string) => {
    const loaded = loadPlayed(drafts, match)!
    const basis = basisFor(drafts, loaded.record.date, loaded.teams)
    const merged = { ...augment(pack, loaded.teams, {}, 2, basis), showcase: loaded.record }
    return { loaded, basis, merged }
  }

  it('is the one the Python pipeline computes: every decision of four series from four leagues', () => {
    expect(parity.length).toBe(4)
    for (const series of parity) {
      const { loaded, basis, merged } = replayed(series.match)
      const named = Object.fromEntries(loaded.teams.map(t => [t.wiki ?? t.name, basis.strength.elo[t.id]]))
      for (const [team, elo] of Object.entries(series.elo)) expect(named[team]).toBeCloseTo(elo, 6)
      let at = 0
      for (const g of loaded.record.games) {
        let state: SeriesState = fromShowcase(merged, g.number, 0)
        for (const [, kind, champion] of g.draft) {
          if (champion !== NO_BAN) {
            const [k, number, top] = series.decisions[at++]
            expect([k, number]).toEqual([kind, g.number])
            const ours = new Map(forecast(merged, decision(state)!).map(c => [c.champion, c.p]))
            for (const [c, p] of top) expect(ours.get(c)).toBeCloseTo(p, 8)
          }
          state = played(state, champion)
        }
      }
      expect(at).toBe(series.decisions.length)
    }
  })

  it('reads nothing played on the day or after it', () => {
    const { basis } = replayed(SHOWCASE)
    expect(basis.day).toBe('2026-05-23')
    expect(basis.games).toBe(drafts.before('2026-05-23'))
    const c9 = basis.scout['wiki:cloud9@2026-05-23']
    const { day } = drafts.columns
    const year = drafts.gamesOf('Cloud9').filter(g => g < basis.games && day[g] >= drafts.dayNumber('2026-05-23') - 365)
    expect(c9.record.games).toBe(year.length)
    expect(c9.record.wins).toBe(year.filter(g => drafts.blueWon(g) === (drafts.sideOf(g, 'Cloud9') === 'blue')).length)
  })

  it('gives a team its own report and plan habits, whatever its league', () => {
    const { basis, merged } = replayed(parity.find(p => p.match.startsWith('LFL'))!.match)
    for (const id of Object.keys(basis.teams)) {
      const scout = merged.scout[id]
      expect(Object.values(scout.picks).reduce((n, p) => n + p.n, 0)).toBeGreaterThan(0)
      expect(scout.record.blue[0] + scout.record.red[0]).toBe(scout.record.games)
      expect(Object.values(scout.players).reduce((n, p) => n + p.games, 0)).toBe(5 * scout.record.games)
      for (const role of ROLES) expect(scout.players[`${id}:${role}`]).toBeDefined()
      expect(merged.plans!.habits[id].early!.n + (merged.plans!.habits[id].late?.n ?? 0)).toBe(scout.record.games)
    }
    expect(open(record(fromShowcase(merged, 1, 20), merged.showcase!.teams[0]), merged.showcase!.teams[0], merged.showcase!.teams[1]).games.length).toBe(2)
  })
})
