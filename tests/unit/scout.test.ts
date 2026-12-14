import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import packJson from '../../public/data/pack.json'
import type { Pack } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { comfortCurve, fearlessShift, percent, poolsInSeries, repeatedBans, repeatedPicks, share } from '../../src/core/scout'
import { fromShowcase, unavailable } from '../../src/core/series'

const pack = packJson as unknown as Pack
const fly = Object.keys(pack.scout).find(t => pack.scout[t].name === 'FlyQuest')!

describe('scouting selectors', () => {
  it('turns counts into shares', () => {
    expect(share(3, 12)).toEqual({ hits: 3, total: 12, rate: 0.25 })
    expect(share(0, 0).rate).toBe(0)
    expect(percent(0.256)).toBe('26%')
  })

  it('lists repeated bans and picks out of the games played', () => {
    const bans = repeatedBans(pack.scout[fly])
    expect(bans[0].n).toBeGreaterThanOrEqual(bans[1].n)
    expect(bans[0].games).toBe(pack.scout[fly].record.games)
    const picks = repeatedPicks(pack.scout[fly], 3)
    expect(picks).toHaveLength(3)
  })

  it('reads the league comfort curve falling from Game 1 to Game 5', () => {
    const curve = comfortCurve(pack.league.comfortByGame)
    expect(curve[0].rate).toBeGreaterThan(curve[4].rate)
    expect(curve.map(c => c.game)).toEqual([1, 2, 3, 4, 5])
  })

  it('separates Game 1 favourites from later picks', () => {
    const shift = fearlessShift(pack.scout[fly])
    for (const r of shift.early) expect(r.g1.rate).toBeGreaterThan(r.g3.rate)
    for (const r of shift.late) expect(r.g3.rate).toBeGreaterThan(r.g1.rate)
  })

  it('shows no shift rows and explains an absent Games 3 to 5 cohort', async () => {
    vi.stubGlobal('document', { baseURI: 'http://localhost/' })
    try {
      const { ScoutView } = await import('../../src/components/ScoutView')
      const original = pack.scout[fly]
      const picks = {
        Early: { n: 3, wins: 1, g1: 3, g3: 0, first: 0, role: 'top' as const },
        Late: { n: 2, wins: 1, g1: 0, g3: 2, first: 0, role: 'mid' as const },
      }
      for (const numbers of [{ g1: 3, g3: 0 }, { g1: 3 }]) {
        const scout = { ...original, numbers, picks }
        const shift = fearlessShift(scout)
        expect.soft(shift).toMatchObject({ g1Games: 3, g3Games: 0, early: [], late: [] })
        const viewPack = { ...pack, scout: { ...pack.scout, [fly]: scout } }
        const html = renderToStaticMarkup(createElement(ScoutView, { pack: viewPack, team: fly, us: fly, them: 'x', plans: PLANS, drafts: null, library: null, teams: [], onTeam: () => {}, onOpening: () => {} }))
        const section = html.split('aria-labelledby="late-title"')[1].split('</section>')[0]
        expect.soft(section).toContain('>No Games 3 to 5 in the data yet.</p>')
        expect.soft(section).not.toContain('No champion moves by two games or more.')
        expect.soft(section).not.toContain('G3+ 0/0')
      }

      const populated = fearlessShift({ ...original, numbers: { g1: 3, g3: 2 }, picks })
      expect(populated.early.map(row => row.champion)).toEqual(['Early'])
      expect(populated.late.map(row => row.champion)).toEqual(['Late'])
      const populatedPack = { ...pack, scout: { ...pack.scout, [fly]: { ...original, numbers: { g1: 3, g3: 2 }, picks } } }
      const populatedHtml = renderToStaticMarkup(createElement(ScoutView, { pack: populatedPack, team: fly, us: fly, them: 'x', plans: PLANS, drafts: null, library: null, teams: [], onTeam: () => {}, onOpening: () => {} }))
      expect(populatedHtml).toContain('G1 3/3 · G3+ 0/2')
      expect(populatedHtml).toContain('G3+ 2/2 · G1 0/3')
      const noMoves = { ...original, numbers: { g1: 3, g3: 2 }, picks: {} }
      const viewPack = { ...pack, scout: { ...pack.scout, [fly]: noMoves } }
      const html = renderToStaticMarkup(createElement(ScoutView, { pack: viewPack, team: fly, us: fly, them: 'x', plans: PLANS, drafts: null, library: null, teams: [], onTeam: () => {}, onOpening: () => {} }))
      expect(html).toContain('No champion moves by two games or more.')
      expect(html).not.toContain('No Games 3 to 5 in the data yet.')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('prefers roster players for the ledger and falls back to the most-played scouting row', () => {
    const scout = {
      ...pack.scout[fly],
      players: {
        oldTop: { role: 'top' as const, games: 20, pool: [['Old', 20, 10] as [string, number, number]] },
        starter: { role: 'top' as const, games: 3, pool: [['Burned', 2, 1], ['Available', 2, 1], ['Once', 1, 0]] as [string, number, number][] },
        jungleFirst: { role: 'jungle' as const, games: 8, pool: [] },
        jungleTie: { role: 'jungle' as const, games: 8, pool: [] },
        midOld: { role: 'mid' as const, games: 2, pool: [] },
        midMost: { role: 'mid' as const, games: 9, pool: [] },
      },
    }
    const testPack = {
      ...pack,
      scout: { ...pack.scout, [fly]: scout },
      memory: { ...pack.memory, rosters: { ...pack.memory.rosters, [fly]: { top: 'starter', jungle: 'missing' } } },
    }
    const gone = new Map([['Burned', { reason: 'burned' as const, game: 1 }]])
    const rows = poolsInSeries(testPack, fly, gone, 1)
    expect(rows.map(row => [row.role, row.id])).toEqual([['top', 'starter'], ['jungle', 'jungleFirst'], ['mid', 'midMost']])
    expect(rows[0]).toMatchObject({ name: 'starter', games: 3, pool: [{ champion: 'Burned', status: { reason: 'burned', game: 1 } }], proven: 2, left: 1 })
    expect(poolsInSeries(testPack, 'missing team', gone)).toEqual([])
    const noRoster = { ...testPack, memory: { ...testPack.memory, rosters: {} } }
    expect(poolsInSeries(noRoster, fly, gone)[0].id).toBe('oldTop')
    const changedRole = { ...scout, players: { ...scout.players, starter: { ...scout.players.starter, role: 'mid' as const } } }
    const changedRolePack = { ...testPack, scout: { ...testPack.scout, [fly]: changedRole } }
    expect(poolsInSeries(changedRolePack, fly, gone).map(row => [row.role, row.id])).toEqual([['top', 'starter'], ['jungle', 'jungleFirst'], ['mid', 'midMost']])
  })

  it('counts as available only champions nobody has banned or picked in this game', () => {
    const series = fromShowcase(pack, 4, 6)
    const gone = unavailable(series)
    const before = poolsInSeries(pack, fly, unavailable(fromShowcase(pack, 4, 0)), 99)
    const after = poolsInSeries(pack, fly, gone, 99)
    const banned = [...gone.entries()].filter(([, u]) => u.reason === 'banned').map(([c]) => c)
    for (const [i, row] of after.entries()) {
      const lost = before[i].pool.filter(p => p.games >= 2 && !p.status && banned.includes(p.champion)).length
      expect(row.left).toBe(before[i].left - lost)
    }
  })

  it('marks what the series has burned in each pool', () => {
    const series = fromShowcase(pack, 4, 0)
    const pools = poolsInSeries(pack, fly, unavailable(series))
    expect(pools.map(p => p.role)).toEqual(['top', 'jungle', 'mid', 'bot', 'support'])
    for (const row of pools) {
      expect(row.left).toBeLessThanOrEqual(row.proven)
      for (const entry of row.pool) if (entry.status) expect(entry.status.reason).toBe('burned')
    }
  })
})
