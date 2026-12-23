/** Use the per-series simulations saved by check:simulation to fit the earlier demo cutoff. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { compare, type Row, type Rows } from './calibrating'
import { features, fitLogistic } from '../../src/core/calibration'
import reference from '../../src/data/calibration.json'

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const serialize = (data: unknown) => JSON.stringify(data, (_, v) => typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v, 1) + '\n'
const files = ['.cache/eval/heldout.json', '.cache/eval/rows.json']

it.skipIf(!files.every(file => existsSync(file)))('fits only completed series from before the opening draft', () => {
  const cutoff: string = json('public/data/pack.json').asOf
  const held: { date: string; games: unknown[] }[] = json(files[0])
  const rows: Rows = json(files[1])
  const date = (row: Row) => held[row.series].date
  const fit = held.filter(s => s.date < cutoff)
  const check = held.filter(s => s.date >= cutoff)
  const sample = (series: typeof held) => ({
    from: series.map(s => s.date).sort()[0],
    series: series.length,
    games: series.reduce((n, s) => n + s.games.length, 0),
  })
  // Guard against reusing a stale cache or different series ordering.
  expect(rows.thisGame.every(r => r.fit === (date(r) < reference.fittedOn.before))).toBe(true)
  expect(new Set(rows.thisGame.map(r => r.series)).size).toBe(held.length)
  expect(fit.length).toBeGreaterThan(0)
  expect(check.some(s => s.date === cutoff)).toBe(true)
  const evaluate = (all: Row[], previous: number[]) => {
    const original = fitLogistic(all.filter(r => r.fit).map(r => ({ x: features(r), hit: r.hit })), [true, true, true, false])
    expect(JSON.parse(serialize(original))).toEqual(previous)
    const result = compare(all.filter(r => date(r) >= cutoff), all.filter(r => date(r) < cutoff))
    return { coef: result.coef.stacked.coef, pairs: result.pairs, logLoss: result.stacked.logLoss,
      topFive: result.topFive.stacked, meta: result.topFive.meta, gap: result.topFiveInterval }
  }
  const report = {
    fittedOn: { ...sample(fit), before: cutoff },
    check: sample(check),
    thisGame: evaluate(rows.thisGame, reference.thisGame.coef),
    restOfSeries: evaluate(rows.rest, reference.restOfSeries.coef),
    laterGames: evaluate(rows.later, reference.laterGames.coef),
  }
  writeFileSync('docs/showcase-check.json', serialize(report))
  const { fittedOn, thisGame, restOfSeries, laterGames } = report
  const evidence = ({ topFive, meta, gap }: typeof thisGame) => ({ topFive, meta, interval: gap.gap })
  writeFileSync('src/data/calibration-showcase.json', serialize({
    check: { series: report.check.series, thisGame: evidence(thisGame), restOfSeries: evidence(restOfSeries) },
    fittedOn, thisGame: { coef: thisGame.coef }, restOfSeries: { coef: restOfSeries.coef }, laterGames: { coef: laterGames.coef },
  }))
})
