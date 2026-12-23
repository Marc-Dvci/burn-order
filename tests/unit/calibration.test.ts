import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { calibrate, features, fitLogistic, leagueMeta, leagueRate, logit, teamHabit } from '../../src/core/calibration'
import type { Pack } from '../../src/core/pack'
import { rng } from '../../src/core/simulate'

const pack = packJson as unknown as Pack

describe('stacked calibration', () => {
  it('returns the simulated share unchanged with coefficients 0, 1, 0, 0', () => {
    for (const p of [0.01, 0.2, 0.5, 0.9]) expect(calibrate({ sim: p, meta: 0.3, team: 0.1 }, { coef: [0, 1, 0, 0] })).toBeCloseTo(p, 10)
  })

  it('reads a zero share as half of one rollout in 400, not as minus infinity', () => {
    expect(logit(0)).toBeCloseTo(Math.log((1 / 800) / (1 - 1 / 800)), 12)
    expect(Number.isFinite(calibrate({ sim: 0, meta: 0, team: 0 }, { coef: [0, 1, 1, 1] }))).toBe(true)
  })

  it('recovers known coefficients and probabilities from 30,000 draws', () => {
    const random = rng(4)
    const truth = { coef: [-0.6, 0.55, 0.35, 0.2] }
    const rows = Array.from({ length: 30000 }, () => {
      const inputs = { sim: 0.002 + 0.5 * random() ** 2, meta: 0.002 + 0.3 * random(), team: 0.001 + 0.4 * random() }
      return { x: features(inputs), hit: random() < calibrate(inputs, truth) ? 1 : 0 }
    })
    const coef = fitLogistic(rows, [true, true, true, true])
    coef.forEach((c, i) => expect(Math.abs(c - truth.coef[i])).toBeLessThan(0.15))
    for (const [sim, meta, team] of [[0.01, 0.02, 0.01], [0.1, 0.1, 0.2], [0.3, 0.05, 0.3], [0.45, 0.25, 0.05]]) {
      expect(Math.abs(calibrate({ sim, meta, team }, { coef }) - calibrate({ sim, meta, team }, truth))).toBeLessThan(0.01)
    }
  })

  it('keeps an unused feature at zero', () => {
    const random = rng(9)
    const rows = Array.from({ length: 2000 }, () => {
      const sim = 0.01 + 0.4 * random()
      return { x: features({ sim, meta: 0.05, team: 0.02 }), hit: random() < sim ? 1 : 0 }
    })
    const coef = fitLogistic(rows, [true, false, true, false])
    expect(coef[1]).toBe(0)
    expect(coef[3]).toBe(0)
  })

  it('keeps the order of simulated shares when their coefficient is positive', () => {
    const calibration = { coef: [-1, 0.6, 0.3, 0.2] }
    expect(calibrate({ sim: 0.3, meta: 0.1, team: 0.1 }, calibration)).toBeGreaterThan(calibrate({ sim: 0.1, meta: 0.1, team: 0.1 }, calibration))
  })
})

describe('league meta prior', () => {
  const legal = pack.champions.slice(0, 60)
  const meta = leagueMeta(pack, legal)

  it('spreads exactly the picks a team has left over the legal champions', () => {
    const total = legal.reduce((s, c) => s + meta(c, 1), 0)
    expect(total).toBeCloseTo(1, 10)
  })

  it('grows with the picks left and never exceeds one', () => {
    const top = [...legal].sort((a, b) => leagueRate(pack, b) - leagueRate(pack, a))[0]
    expect(meta(top, 3)).toBeGreaterThan(meta(top, 1))
    expect(meta(top, 500)).toBe(1)
    expect(meta(top, 0)).toBe(0)
  })

  it('gives a champion the league never picked a zero prior', () => {
    expect(leagueRate(pack, 'Not A Champion')).toBe(0)
  })

  it('spreads a team habit over the legal champions and gives its unpicked champions zero', () => {
    const team = Object.keys(pack.memory.teams)[0]
    const habit = teamHabit(pack, team, legal)
    expect(legal.reduce((s, c) => s + habit(c, 1), 0)).toBeCloseTo(1, 10)
    expect(habit('Not A Champion', 5)).toBe(0)
  })
})

describe('the shipped calibration', () => {
  it('keeps the showcase on the evaluation side of its own date split', async () => {
    const { default: fit } = await import('../../src/data/calibration-showcase.json')
    const { default: report } = await import('../../docs/showcase-check.json')
    const { default: pack } = await import('../../public/data/pack.json')
    expect(fit.fittedOn).toEqual(report.fittedOn)
    expect(fit.check.series).toBe(report.check.series)
    for (const name of ['thisGame', 'restOfSeries'] as const) {
      const row = report[name]
      expect(fit.check[name]).toEqual({ topFive: row.topFive, meta: row.meta, interval: row.gap.gap })
    }
    expect(report.check.from).toBe(pack.asOf)
    expect(report.fittedOn.before <= report.check.from).toBe(true)
    for (const name of ['thisGame', 'restOfSeries', 'laterGames'] as const) {
      expect(fit[name].coef).toEqual(report[name].coef)
    }
  })
  it('is the fit the held-out check reports, fitted on the series before the check set', async () => {
    const { default: shipped } = await import('../../src/data/calibration.json')
    const { default: check } = await import('../../docs/simulation-check.json')
    expect(shipped.thisGame.coef).toEqual(check.thisGame.coef.stacked.coef)
    expect(shipped.restOfSeries.coef).toEqual(check.restOfSeries.coef.stacked.coef)
    expect(shipped.laterGames.coef).toEqual(check.laterGames.coef.stacked.coef)
    expect(shipped.fittedOn).toEqual(check.fit)
    expect(shipped.fittedOn.before <= check.check.from).toBe(true)
  })
})
