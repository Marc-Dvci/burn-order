import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import calibration from '../../src/data/calibration-showcase.json'
import { calibrationOf } from '../../src/core/advice'
import { banTargets, laterGamesMax, optionFor, ourBansLeft, ourNext, picksLeft, proof, rolesLeft, takeTargets, wanted, wants, type Want } from '../../src/core/advice'
import { calibrate, leagueMeta } from '../../src/core/calibration'
import { explain, rankOf } from '../../src/core/explain'
import { forecast, openRoles } from '../../src/core/forecast'
import type { Pack } from '../../src/core/pack'
import { act, decision, fromShowcase, record, unavailable, undo } from '../../src/core/series'
import { blueWins, fate, NEXT_GAME_SETUPS, rng, simulate } from '../../src/core/simulate'

const pack = packJson as unknown as Pack
const start = fromShowcase(pack, 4, 0)
const outlook = simulate(pack, start, 120, 5)
const us = start.teams.find(t => pack.showcase!.names[t] === 'Cloud9 Kia')!
const them = start.teams.find(t => t !== us)!

describe('series simulation', () => {
  it('uses only earlier calibration rows and falls back to actual simulation shares on older dates', () => {
    expect(calibrationOf(pack)).toEqual(calibration)
    expect(calibration.fittedOn.before).toBe(pack.asOf)
    expect(calibrationOf({ ...pack, asOf: '2026-07-01' })?.fittedOn.series).toBe(40)
    const earlier = { ...pack, asOf: '2026-05-22' }
    expect(calibrationOf(earlier)).toBeNull()
    const archive = { source: { ...pack.source, provider: 'Leaguepedia' } }
    expect(calibrationOf({ ...archive, asOf: '2026-08-31' })).toBeNull()
    expect(calibrationOf({ ...archive, asOf: '2026-09-01' })?.fittedOn.series).toBe(200)
    for (const w of wants(earlier, start, outlook, us)) {
      expect(w.thisGame).toBe(outlook.thisGame[them][w.champion] ?? 0)
    }
  })
  it('is reproducible for a seed', () => {
    expect(simulate(pack, start, 40, 9)).toEqual(simulate(pack, start, 40, 9))
    const a = rng(1)
    const b = rng(1)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })

  it('gives shares between 0 and 1 and never a burned champion', () => {
    const gone = unavailable(start)
    for (const table of [outlook.thisGame, outlook.laterGames]) {
      for (const team of start.teams) {
        for (const [champion, share] of Object.entries(table[team])) {
          expect(share).toBeGreaterThan(0)
          expect(share).toBeLessThanOrEqual(1)
          expect(gone.get(champion)?.reason).not.toBe('burned')
        }
      }
    }
  })

  it('fills five picks per team in every simulated game', () => {
    for (const team of start.teams) {
      const total = Object.values(outlook.thisGame[team]).reduce((a, b) => a + b, 0)
      expect(total).toBeCloseTo(5, 6)
    }
  })

  it('reaches Game 5 only from a 2-1 lead when the game is lost', () => {
    expect(outlook.reach[5]).toBeGreaterThan(0.25)
    expect(outlook.reach[5]).toBeLessThan(0.75)
    expect(NEXT_GAME_SETUPS.reduce((s, x) => s + x.weight, 0)).toBe(247)
  })

  it('computes the series score exactly, so a ban never moves it', () => {
    const exact = fate(pack, start)
    expect(exact.seriesWins[us] + exact.seriesWins[them]).toBeCloseTo(1, 12)
    // from 2-1 the series ends in Game 4 or reaches Game 5: Game 5 is played exactly when Cloud9 lose Game 4
    const game = start.games.at(-1)!
    const red = start.teams.find(t => t !== game.blue)!
    const blueWin = blueWins(pack, game.blue, red)
    expect(exact.reach[5]).toBeCloseTo(game.blue === us ? 1 - blueWin : blueWin, 12)
    expect(outlook.reach[5]).toBeCloseTo(exact.reach[5], 12)
    const later = fromShowcase(pack, 4, 7)
    expect(simulate(pack, later, 40, 3).seriesWins).toEqual(simulate(pack, start, 40, 11).seriesWins)
    // a sampled count of the same quantity agrees with the exact one
    let reached = 0
    const random = rng(4)
    for (let i = 0; i < 20000; i++) if (random() >= blueWin === (game.blue === us)) reached++
    expect(Math.abs(reached / 20000 - exact.reach[5])).toBeLessThan(0.015)
    const fromStart = fate(pack, fromShowcase(pack, 1, 0))
    expect(fromStart.reach[4]! + 0).toBeGreaterThan(fromStart.reach[5]!)
    expect(fromStart.seriesWins[us] + fromStart.seriesWins[them]).toBeCloseTo(1, 12)
  })
})

describe('advice from the simulation', () => {
  it('ranks ban targets by the opponent picking them this game', () => {
    const bans = banTargets(pack, start, outlook, us)
    expect(bans).toHaveLength(5)
    for (let i = 1; i < bans.length; i++) expect(bans[i - 1].thisGame).toBeGreaterThanOrEqual(bans[i].thisGame)
    const legal = pack.champions.filter(c => !unavailable(start).has(c))
    const c = bans[0].champion
    const n = picksLeft(start, them)
    const inputs = { sim: outlook.thisGame[them][c] ?? 0, meta: leagueMeta(pack, legal)(c, n) }
    expect(bans[0].thisGame).toBeCloseTo(calibrate(inputs, calibration.thisGame), 12)
  })

  it('offers only champions one of our players has played at least twice', () => {
    for (const t of takeTargets(pack, start, outlook, us)) {
      expect(t.ours!.games).toBeGreaterThanOrEqual(2)
      const raw = Math.min(1, (outlook.thisGame[them][t.champion] ?? 0) + (outlook.laterGames[them][t.champion] ?? 0))
      const legal = pack.champions.filter(c => !unavailable(start).has(c))
      const picks = picksLeft(start, them) + 5 * laterGamesMax(start)
      const inputs = { sim: raw, meta: leagueMeta(pack, legal)(t.champion, picks) }
      expect(t.restOfSeries).toBeCloseTo(Math.max(t.thisGame, calibrate(inputs, calibration.restOfSeries)), 12)
    }
  })

  it('counts five picks each at the first ban of Game 4 of 5, and one game after it at most', () => {
    expect(picksLeft(start, us)).toBe(5)
    expect(picksLeft(start, them)).toBe(5)
    expect(laterGamesMax(start)).toBe(1)
    expect(ourNext(start, us)).toBe('ban')
    expect(ourBansLeft(start, us)).toEqual([1, 3, 5, 14, 16])
  })

  it('sorts what they want by this game at a ban and by the series at a pick', () => {
    const atBan = wanted(pack, start, outlook, us)
    expect(atBan.next).toBe('ban')
    for (let i = 1; i < atBan.rows.length; i++) expect(atBan.rows[i - 1].thisGame).toBeGreaterThanOrEqual(atBan.rows[i].thisGame)
    const atPick = fromShowcase(pack, 4, 9)
    const result = wanted(pack, atPick, simulate(pack, atPick, 120, 5), us)
    expect(result.next).toBe('pick')
    for (let i = 1; i < result.rows.length; i++) expect(result.rows[i - 1].restOfSeries).toBeGreaterThanOrEqual(result.rows[i].restOfSeries)
  })

  it.each([
    [true, 'pick', [14, 16], [7, 10], 'take', 'Take it'],
    [true, 'ban', [1, 3], [7, 10], 'ban or take', 'Ban now or take at slot 7'],
    [true, 'ban', [14, 16], [], 'ban', 'Ban it'],
    [false, 'ban', [1, 3], [7, 10], 'ban', 'Ban it'],
    [false, 'pick', [14, 16], [7], 'ban', 'Ban it at slot 14'],
    [false, 'pick', [], [18], 'expect', 'Expect it'],
    [true, null, [], [], 'expect', 'Expect it'],
  ] as const)('offers one option: takeable %s, next %s, bans %j, picks %j gives %s', (takeable, next, bans, picks, kind, label) => {
    const want = { takeable } as Want
    expect(optionFor(want, next, { bans, picks })).toEqual({ kind, label })
  })

  it('has no next action, pick or ban left once the game has a winner', () => {
    let done = fromShowcase(pack, 4, 0)
    const real = pack.showcase!.games.find(g => g.number === 4)!.draft
    for (const [, , champion] of real) done = act(done, champion)
    done = record(done, us)
    expect(ourNext(done, us)).toBeNull()
    expect(picksLeft(done, them)).toBe(0)
    expect(ourBansLeft(done, us)).toEqual([])
  })

  it('never lists a champion that is banned, picked or burned', () => {
    const atPick = fromShowcase(pack, 4, 9)
    const gone = unavailable(atPick)
    for (const w of wanted(pack, atPick, simulate(pack, atPick, 120, 5), us, 40).rows) expect(gone.has(w.champion)).toBe(false)
  })

  it('finds the player behind a champion and the roles a team still needs', () => {
    const scoutPool = Object.values(pack.scout[them].players)[0].pool[0]
    expect(proof(pack, them, scoutPool[0])!.games).toBeGreaterThanOrEqual(scoutPool[1])
    expect(proof(pack, them, 'Not A Champion')).toBeNull()
    expect(rolesLeft(pack, start, us)).toEqual(['top', 'jungle', 'mid', 'bot', 'support'])
  })

  it('credits the rostered player instead of a former player and falls back only without their scouting row', () => {
    const team = '47435'
    expect(proof(pack, team, 'Xin Zhao', ['jungle'])).toEqual({ player: 'Daglas', role: 'jungle', games: 2, wins: expect.any(Number) })
    const rostered = pack.memory.rosters[team].jungle!
    const { [rostered]: _missing, ...players } = pack.scout[team].players
    const missingRow = { ...pack, scout: { ...pack.scout, [team]: { ...pack.scout[team], players } } }
    expect(proof(missingRow, team, 'Xin Zhao', ['jungle'])?.player).toBe('Sheo')
    const missingRoster = { ...pack, memory: { ...pack.memory, rosters: { ...pack.memory.rosters, [team]: {} } } }
    expect(proof(missingRoster, team, 'Xin Zhao', ['jungle'])?.player).toBe('Sheo')
    const withoutChampion = { ...pack, scout: { ...pack.scout, [team]: { ...pack.scout[team], players: { ...pack.scout[team].players, [rostered]: { ...pack.scout[team].players[rostered], pool: [] } } } } }
    expect(proof(withoutChampion, team, 'Xin Zhao', ['jungle'])).toBeNull()
  })

  it('gives impossible current and later picks exactly zero chance', () => {
    const noOpponentPicks = fromShowcase(pack, 4, 19)
    const coach = '340'
    const opponent = noOpponentPicks.teams.find(t => t !== coach)!
    const champion = pack.champions.find(c => !unavailable(noOpponentPicks).has(c))!
    const samples = { ...outlook, thisGame: { [opponent]: { [champion]: 0.5 } }, laterGames: { [opponent]: { [champion]: 0.2 }, [coach]: { [champion]: 0.2 } } }
    expect(picksLeft(noOpponentPicks, opponent)).toBe(0)
    const row = wants(pack, noOpponentPicks, samples, coach).find(w => w.champion === champion)!
    expect(row.thisGame).toBe(0)
    expect(row.ourLater).toBeGreaterThan(0)

    const finalGame = fromShowcase(pack, 5, 0)
    const finalChampion = pack.champions.find(c => !unavailable(finalGame).has(c))!
    const finalSamples = { ...outlook, thisGame: { [them]: { [finalChampion]: 0.5 } }, laterGames: { [them]: {}, [us]: { [finalChampion]: 0.5 } } }
    const finalRow = wants(pack, finalGame, finalSamples, us).find(w => w.champion === finalChampion)!
    expect(finalRow.thisGame).toBeGreaterThan(0)
    expect(finalRow.ourLater).toBe(0)

    const zeroSamples = { ...outlook, thisGame: { [them]: { [champion]: 0 } }, laterGames: { [them]: {}, [us]: {} } }
    const possible = wants(pack, start, zeroSamples, us).find(w => w.champion === champion)!
    expect(possible.thisGame).toBeGreaterThan(0)
    expect(possible.ourLater).toBeGreaterThan(0)
  })

  it('keeps the series chance at least the current-game chance and equal in the final game', () => {
    for (const game of [4, 5]) {
      const state = fromShowcase(pack, game, 0)
      const champion = pack.champions.find(c => !unavailable(state).has(c))!
      for (const share of [0, 0.1, 0.3, 0.5, 0.9, 1]) {
        const samples = { ...outlook, thisGame: { [them]: { [champion]: share } }, laterGames: { [them]: {}, [us]: {} } }
        const row = wants(pack, state, samples, us).find(w => w.champion === champion)!
        expect(row.restOfSeries).toBeGreaterThanOrEqual(row.thisGame)
        if (game === 5) expect(row.restOfSeries).toBe(row.thisGame)
      }
    }
  })

  it('fills missing flexible-draft roles with the most likely open roles', () => {
    let state = fromShowcase(pack, 1, 0)
    for (const champion of ['Ahri', 'Akali', 'Alistar', 'Anivia', 'Annie', 'Aphelios', 'Ashe', 'Aatrox', 'Ambessa', 'Aurelion Sol', 'Aurora', 'Amumu', 'Azir', 'Bard', 'Blitzcrank', 'Brand', 'Diana', 'Braum', 'Caitlyn']) state = act(state, champion)
    const probabilities = openRoles(['Aatrox', 'Ambessa', 'Amumu', 'Diana'], pack.priors)
    expect(probabilities.every(p => p < 0.5)).toBe(true)
    expect(picksLeft(state, '340')).toBe(1)
    expect(rolesLeft(pack, state, '340')).toEqual(['mid'])

    const earlier = undo(undo(undo(state)))
    const flex = { jungle: 1 / 3, mid: 1 / 3, bot: 1 / 3 }
    const example = { ...pack, priors: { ...pack.priors, Aatrox: { top: 1 }, Ambessa: flex, Amumu: flex } }
    expect(picksLeft(earlier, '340')).toBe(2)
    expect(rolesLeft(example, earlier, '340')).toEqual(['support', 'jungle'])
  })
})

describe('forecast explanations', () => {
  const state = decision(start)!
  const choices = forecast(pack, state)

  it('explains the top choices with short phrases', () => {
    for (const choice of choices.slice(0, 5)) {
      const phrases = explain(pack, state, choice, choices)
      expect(phrases.length).toBeLessThanOrEqual(3)
      for (const p of phrases) expect(p.length).toBeLessThan(60)
    }
  })

  it('names a ban repeated from earlier games of the series', () => {
    const repeated = choices.find(c => (state.seriesBans[c.champion] ?? 0) > 0)!
    expect(explain(pack, state, repeated, choices, 10).some(p => p.includes('earlier this series'))).toBe(true)
  })

  it('attributes late-pool bans to the opponent and picks to our player', () => {
    const example = {
      ...pack,
      memory: {
        ...pack.memory,
        rosters: { ours: { top: 'ourPlayer' }, theirs: { top: 'theirPlayer' } },
        players: {
          ourPlayer: { name: 'Our Player', games: 5, pool: { Example: 5 } },
          theirPlayer: { name: 'Their Player', games: 3, pool: { Example: 3 } },
        },
      },
    }
    const choice = { champion: 'Example', p: 0.2, reasons: [{ feature: 'late_pool', value: 1, contribution: 1 }] }
    const situation = { ...state, team: 'ours', enemy: 'theirs' }
    expect(explain(example, { ...situation, kind: 'ban' }, choice, [choice])).toEqual(['keeps it from Their Player'])
    expect(explain(example, { ...situation, kind: 'pick' }, choice, [choice])).toEqual(["Our Player's pool"])
    expect(explain(example, { ...situation, kind: 'ban', enemy: 'unknown' }, choice, [choice])).toEqual([])
  })

  it('formats repeated-ban counts without extra spaces', () => {
    const choice = { champion: 'Example', p: 0.2, reasons: [{ feature: 'reban', value: 1, contribution: 1 }] }
    expect(explain(pack, state, choice, [choice])).toEqual(['banned earlier this series'])
    const repeated = { ...choice, reasons: [{ ...choice.reasons[0], value: 2 }] }
    expect(explain(pack, state, repeated, [repeated])).toEqual(['banned 2× earlier this series'])
  })

  it('ranks the chosen champion the same way the forecast orders it', () => {
    expect(rankOf(pack, state, choices[0].champion)!.rank).toBe(1)
    expect(rankOf(pack, state, choices[3].champion)!.rank).toBe(4)
    expect(rankOf(pack, { ...state, unavailable: new Set([choices[0].champion]) }, choices[0].champion)).toBeNull()
  })

  it('opens roles in proportion to a flex pick', () => {
    expect(openRoles([], pack.priors)).toEqual([1, 1, 1, 1, 1])
    const open = openRoles(['Lee Sin'], pack.priors)
    expect(open[1]).toBeLessThan(0.2)
  })
})

describe('explanations across the whole showcase series', () => {
  const phrases = new Set<string>()
  for (let game = 1; game <= pack.showcase!.games.length; game++) {
    for (let slot = 0; slot < 20; slot++) {
      const series = fromShowcase(pack, game, slot)
      const state = decision(series)
      if (!state) continue
      const choices = forecast(pack, state)
      for (const choice of choices.slice(0, 12)) for (const p of explain(pack, state, choice, choices, 10)) phrases.add(p.replace(/[0-9]+/g, 'N'))
    }
  }
  it.each([
    ['meta', /in N% of recent drafts/], ['team habit', / habit$/], ['player pool', /'s pool$/], ['role', /^fills /],
    ['synergy', /^pairs with [^']+$/], ['answer', /^answers [^']+$/], ['repeated ban', /earlier this series/],
    ['ban on their player', /^takes .+'s pick$/],
  ])('uses the %s phrase somewhere in the series', (_name, pattern) => {
    expect([...phrases].some(p => pattern.test(p))).toBe(true)
  })
})

describe('the showcase series, replayed with the shipped pack', () => {
  it('puts 13, 11, 10, 12 and 9 of each game\'s 20 real actions in the forecast\'s top five: 55 of 100', () => {
    const hits = pack.showcase!.games.map(g => {
      let state = fromShowcase(pack, g.number, 0)
      let n = 0
      for (const [, , champion] of g.draft) {
        const rank = rankOf(pack, decision(state)!, champion)
        if (rank && rank.rank <= 5) n++
        state = act(state, champion)
      }
      return n
    })
    expect(hits).toEqual([13, 11, 10, 12, 9])
    expect(hits.reduce((a, b) => a + b, 0)).toBe(55)
  })
})
