import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { Drafts, isFearless, playerKey } from '../../src/core/drafts'
import { allOpenings, closed, openingsOf, type Opening } from '../../src/core/openings'

const bytes = readFileSync('public/data/drafts.bin')
const python = JSON.parse(readFileSync('tests/fixtures/openings.json', 'utf8')) as unknown[][]
const study = JSON.parse(readFileSync('docs/dry-pools.json', 'utf8')) as {
  byGame: Record<string, { thin: number }>; games3to5: { teamGames: number; allBanned: number; orderKnown: number; openAtPick: number }
}
const row = (o: Opening) => [o.match, o.game, o.team, o.role, playerKey(o.player), o.champions, o.taken, o.open, o.picked, o.otherWon]
const sorted = (rows: unknown[]) => rows.map(r => JSON.stringify(r)).sort()

let drafts: Drafts
let all: Opening[]
beforeAll(async () => { drafts = await Drafts.read(bytes); all = allOpenings(drafts) })

describe('openings from every pro draft', () => {
  it('matches every field of the Python study on all 1,623 openings in 942 series', () => {
    expect(all).toHaveLength(1623)
    expect(new Set(all.map(o => o.match)).size).toBe(942)
    expect(sorted(all.map(row))).toEqual(sorted(python))
  })

  it('reproduces the study counts and the share closed in games three to five', () => {
    for (let game = 2; game <= 5; game++) expect(all.filter(o => o.game === game)).toHaveLength(study.byGame[String(game)].thin)
    const late = all.filter(o => o.game >= 3 && o.game <= 5)
    expect(late).toHaveLength(study.games3to5.teamGames)
    expect(Math.round(1000 * late.filter(o => o.champions.every(c => o.taken.includes(c))).length / late.length) / 1000).toBe(study.games3to5.allBanned)
    const known = late.filter(o => o.open)
    expect(known).toHaveLength(study.games3to5.orderKnown)
    expect(Math.round(1000 * known.filter(o => !closed(o)).length / known.length) / 1000).toBe(study.games3to5.openAtPick)
    expect(closed({ ...all[0], champions: ['Ahri'], open: [] })).toBe(true)
    expect(closed({ ...all[0], champions: ['Ahri', 'Vi'], open: ['Vi'] })).toBe(false)
    expect(closed({ ...all[0], open: null })).toBeNull()
  })

  it('finds the same own and faced openings for ten teams, in newest series order', () => {
    const teams = ['Cloud9', 'T1', 'FlyQuest', 'Gen.G', 'Bilibili Gaming', 'Movistar KOI', 'Team Liquid', 'G2 Esports', 'Top Esports', 'Fnatic']
    for (const team of teams) {
      expect(drafts.gamesOf(team).length).toBeGreaterThan(0)
      const found = openingsOf(drafts, team)
      expect(sorted(found.own)).toEqual(sorted(all.filter(o => o.team === team)))
      expect(sorted(found.faced)).toEqual(sorted(all.filter(o => o.other === team)))
      for (const list of [found.own, found.faced]) for (let i = 1; i < list.length; i++) {
        expect(list[i - 1].day >= list[i].day).toBe(true)
        if (list[i - 1].match === list[i].match) expect(list[i - 1].game).toBeLessThan(list[i].game)
      }
      const matches = new Set(drafts.gamesOf(team).map(g => drafts.match(g)))
      expect(found.series).toBe([...matches].filter(m => {
        const games = drafts.gamesOfMatch(m)
        return drafts.dayOf(games[0]) >= '2025-07-01' && isFearless(drafts, games)
      }).length)
    }
  })

  it('puts every opening in exactly one opposite team list', () => {
    for (const team of new Set(all.map(o => o.team))) {
      expect(sorted(openingsOf(drafts, team).own)).toEqual(sorted(all.filter(o => o.team === team)))
    }
    for (const team of new Set(all.map(o => o.other))) {
      expect(sorted(openingsOf(drafts, team).faced)).toEqual(sorted(all.filter(o => o.other === team)))
    }
  })

  it('respects a later cutoff and handles an unknown team', () => {
    expect(sorted(allOpenings(drafts, '2026-01-01'))).toEqual(sorted(all.filter(o => o.day >= '2026-01-01')))
    expect(sorted(openingsOf(drafts, 'T1', '2026-01-01').own)).toEqual(sorted(all.filter(o => o.day >= '2026-01-01' && o.team === 'T1')))
    expect(openingsOf(drafts, 'nobody')).toEqual({ own: [], faced: [], series: 0 })
  })

  it('reads all openings in under three seconds', () => {
    const start = performance.now()
    expect(allOpenings(drafts)).toHaveLength(1623)
    expect(performance.now() - start).toBeLessThan(3000)
  })

  it('reads the busiest team in under 100 milliseconds', () => {
    const team = drafts.teams.reduce((a, b) => drafts.gamesOf(a).length >= drafts.gamesOf(b).length ? a : b)
    const start = performance.now()
    const found = openingsOf(drafts, team)
    expect(performance.now() - start).toBeLessThan(100)
    expect(found.series).toBeGreaterThan(0)
  })
})
