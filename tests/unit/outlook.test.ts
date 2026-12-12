import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import shippedJson from '../../public/data/showcase-outlooks.json'
import { burnsFrom } from '../../src/core/burn'
import { modelOf } from '../../src/core/forecast'
import { augment, PROVEN } from '../../src/core/library'
import { assemble, BATCHES, countDepths, FINISHES, median, outlookOf, playBatch, SEED, shipShowcase, shippedKey, type Shipped } from '../../src/core/outlook'
import type { Pack } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { decision, fromShowcase, type SeriesState } from '../../src/core/series'
import { combine, play, rng, shares, simulate } from '../../src/core/simulate'

const base = packJson as unknown as Pack
const pack = augment(base, [], {}, PROVEN)
const shipped = shippedJson as unknown as Shipped

describe('the series outlook in batches', () => {
  const game4 = fromShowcase(pack, 4, 0)

  it('is the same whichever worker plays which batch', () => {
    const parts = Array.from({ length: BATCHES }, (_, i) => playBatch(pack, game4, i, 20))
    const depths = parts.map(p => countDepths(pack, p.starts))
    const forwards = assemble(parts.map(p => p.batch), depths)
    const backwards = assemble([...parts].reverse().map(p => p.batch), [...depths].reverse())
    expect(backwards).toEqual(forwards)
  })

  it('adds batches up to the finishes they played, with shares of all of them', () => {
    const parts = [play(pack, game4, 30, SEED), play(pack, game4, 50, SEED + 1)]
    const all = combine(parts)
    expect(all.rollouts).toBe(80)
    const won = Object.values(shares(all).seriesWins).reduce((a, b) => a + b, 0)
    expect(won).toBeCloseTo(1, 12)
    expect(shares(parts[0])).toEqual(simulate(pack, game4, 30, SEED))
  })

  it('reads later games as the middle finish', () => {
    expect(median([0, 0, 5])).toBe(2)
    expect(median([3, 1, 3])).toBe(1)
    expect(median([4, 0, 3])).toBe(0)
    const starts: SeriesState[] = []
    play(pack, game4, 40, 2, s => { starts.push(s) })
    const counted = countDepths(pack, starts)
    for (const team of game4.teams) {
      for (const plan of PLANS) expect(counted.plans[team][5][plan.id].reduce((a, b) => a + b, 0)).toBe(starts.length)
      expect(Object.keys(counted.players[team][5])).toEqual(['top', 'jungle', 'mid', 'bot', 'support'])
    }
    expect(burnsFrom(starts, game4)).toEqual(assemble([playBatch(pack, game4, 0, 40, 2).batch]).burnsBefore)
  })

  it('leaves the depths out until every batch has counted them', () => {
    const part = playBatch(pack, game4, 0, 10)
    expect(assemble([part.batch]).typical).toBeUndefined()
    expect(assemble([part.batch], [countDepths(pack, part.starts)]).typical).toBeDefined()
  })
})

describe('the outlooks shipped with the showcase', () => {
  it('cover every game of the recorded series at its first slot', () => {
    expect(shipped.map(s => s.key)).toEqual([1, 2, 3, 4, 5].map(n => shippedKey(fromShowcase(base, n, 0))))
    for (const s of shipped) expect(s.outlook.rollouts).toBe(FINISHES)
  })

  it('are what the app works out itself from the shipped data', () => {
    const only = { ...base, showcase: { ...base.showcase!, games: base.showcase!.games.slice(0, 4) } }
    const fresh = shipShowcase(only)
    expect(fresh[2]).toEqual(shipped[2])
    expect(fresh[3]).toEqual(shipped[3])
  }, 120_000) // two full outlooks: about 6 s here, 25 s on a CI runner with coverage
})

describe('the fast path of the simulation', () => {
  it('draws from exactly the probabilities of the forecast, at every slot of the showcase', () => {
    const model = modelOf(pack)
    const out = new Float64Array(model.champions.length)
    for (const game of [1, 3, 5]) for (let slot = 0; slot < 20; slot += 3) {
      const state = decision(fromShowcase(pack, game, slot))!
      const slow = model.probabilities(state)
      const blocked = new Uint8Array(model.champions.length)
      for (const c of state.unavailable) { const i = model.index.get(c); if (i !== undefined) blocked[i] = 1 }
      const side = (picks: readonly string[]) => {
        let taken = new Float64Array(32)
        taken[0] = 1
        for (const c of picks) taken = model.assign(taken, c) as Float64Array<ArrayBuffer>
        return { picks: picks.map(c => model.index.get(c)!), open: model.openFrom(taken) }
      }
      const bans = Float64Array.from(model.champions, c => state.seriesBans[c] ?? 0)
      model.chances(state, blocked, side(state.ownPicks), side(state.enemyPicks), bans, out)
      slow.candidates.forEach((i, k) => expect(out[i]).toBeCloseTo(slow.p[k], 12))
      expect(blocked.reduce((sum, b, i) => sum + (b ? out[i] : 0), 0)).toBe(0)
    }
  })

  it('is seeded: one seed, one answer', () => {
    const a = rng(4)
    const b = rng(4)
    expect(Array.from({ length: 5 }, a)).toEqual(Array.from({ length: 5 }, b))
    expect(outlookOf(pack, fromShowcase(pack, 5, 18))).toEqual(outlookOf(pack, fromShowcase(pack, 5, 18)))
  })
})

it('ships the portrait sheet with a cell for every champion of the pack', () => {
  const sheet = JSON.parse(readFileSync('src/data/portraits.json', 'utf8')) as { columns: number; rows: number; cells: Record<string, number> }
  const cells = Object.values(sheet.cells)
  expect(new Set(cells).size).toBe(cells.length)
  expect(Math.max(...cells)).toBeLessThan(sheet.columns * sheet.rows)
  expect(pack.champions.filter(c => sheet.cells[c] === undefined)).toEqual([])
})
