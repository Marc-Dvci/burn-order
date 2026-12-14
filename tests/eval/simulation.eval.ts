/**
 * Held-out check of the browser model and the series simulation, and the calibration the app applies.
 *
 * Needs the local evaluation cache (never committed):
 *   python pipeline/heldout.py
 *   python pipeline/pack.py --as-of 2026-MM-01 --out .cache/eval/pack-2026-MM-01.json   (one per month, May to October)
 *
 * Each series is replayed with the latest monthly pack built before it started. Series that started in May or June
 * fit the calibration; series from July on only check it. Writes `docs/simulation-check.json` and
 * `src/data/calibration.json`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { leagueMeta, leagueRate, teamHabit } from '../../src/core/calibration'
import { modelOf } from '../../src/core/forecast'
import type { Pack } from '../../src/core/pack'
import { act, decision, type SeriesState } from '../../src/core/series'
import { simulate } from '../../src/core/simulate'
import { compare, interval, summary, type Row, type Rows } from './calibrating'

type Held = {
  seriesId: string; date: string; bestOf: 3 | 5; teams: [string, string]
  games: { blue: string; first: string; winner: string; draft: [string, 'pick' | 'ban', string][] }[]
}
const HELD = '.cache/eval/heldout.json'
const FIT_BEFORE = '2026-07-01'
const SLOTS = [0, 6, 12, 16]
/** The same number of finishes the app simulates. */
const ROLLOUTS = 400
const packs = existsSync('.cache/eval')
  ? readdirSync('.cache/eval').filter(f => /^pack-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
    .map(f => JSON.parse(readFileSync(`.cache/eval/${f}`, 'utf8')) as Pack)
  : []
/** The latest pack built strictly before the series started: the model never sees the series. */
const packFor = (date: string) => packs.filter(p => p.asOf <= date).at(-1)!

const round = (_k: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)

function collect(held: Held[], ranks: Rank[], found: Found): Rows {
  const thisGame: Row[] = []
  const rest: Row[] = []
  const laterRows: Row[] = []
  let group = 0
  for (const [series, s] of held.entries()) {
    const pack = packFor(s.date)
    const model = modelOf(pack)
    const fit = s.date < FIT_BEFORE
    for (let g = 0; g < s.games.length; g++) {
      const now = s.games[g]
      const earlier = s.games.slice(0, g).map(x => ({
        blue: x.blue, first: x.first, winner: x.winner,
        actions: x.draft.map(([team, kind, champion]) => ({ team, kind, champion })),
      }))
      let state: SeriesState = { bestOf: s.bestOf, teams: s.teams, games: [...earlier, { blue: now.blue, first: now.first, actions: [], winner: null }] }
      const laterPicks = 5 * (s.bestOf - (g + 1))
      for (let slot = 0; slot < now.draft.length; slot++) {
        if (SLOTS.includes(slot)) {
          const outlook = simulate(pack, state, ROLLOUTS, 1000 * g + slot)
          const gone = new Set([
            ...s.games.slice(0, g).flatMap(x => x.draft.filter(a => a[1] === 'pick').map(a => a[2])),
            ...now.draft.slice(0, slot).map(a => a[2]),
          ])
          const legal = pack.champions.filter(c => !gone.has(c))
          const meta = leagueMeta(pack, legal)
          for (const team of s.teams) {
            group++
            const habit = teamHabit(pack, team, legal)
            const picksLeft = now.draft.slice(slot).filter(a => a[0] === team && a[1] === 'pick').map(a => a[2])
            const later = new Set(s.games.slice(g + 1).flatMap(x => x.draft.filter(a => a[0] === team && a[1] === 'pick').map(a => a[2])))
            const topBy = (score: (c: string) => number) => new Set([...legal].sort((x, y) => score(y) - score(x)).slice(0, 5))
            const simNow = topBy(c => outlook.thisGame[team][c] ?? 0)
            const simRest = topBy(c => (outlook.thisGame[team][c] ?? 0) + (outlook.laterGames[team][c] ?? 0))
            const top = topBy(c => leagueRate(pack, c))
            for (const c of picksLeft) {
              found.thisGame.picks++
              found.thisGame.model += simNow.has(c) ? 1 : 0
              found.thisGame.league += top.has(c) ? 1 : 0
            }
            if (picksLeft.length) {
              found.nextPick.picks++
              found.nextPick.model += simNow.has(picksLeft[0]) ? 1 : 0
              found.nextPick.league += top.has(picksLeft[0]) ? 1 : 0
            }
            for (const c of new Set([...picksLeft, ...later])) {
              found.restOfSeries.picks++
              found.restOfSeries.model += simRest.has(c) ? 1 : 0
              found.restOfSeries.league += top.has(c) ? 1 : 0
            }
            for (const c of legal) {
              const a = outlook.thisGame[team][c] ?? 0
              thisGame.push({ sim: a, meta: meta(c, picksLeft.length), team: habit(c, picksLeft.length), hit: picksLeft.includes(c) ? 1 : 0, game: g + 1, slot, fit, group, series })
              rest.push({
                sim: Math.min(1, a + (outlook.laterGames[team][c] ?? 0)), meta: meta(c, picksLeft.length + laterPicks), team: habit(c, picksLeft.length + laterPicks),
                hit: picksLeft.includes(c) || later.has(c) ? 1 : 0, game: g + 1, slot, fit, group, series,
              })
              if (laterPicks) {
                laterRows.push({
                  sim: outlook.laterGames[team][c] ?? 0, meta: meta(c, laterPicks), team: habit(c, laterPicks),
                  hit: later.has(c) ? 1 : 0, game: g + 1, slot, fit, group, series,
                })
              }
            }
          }
        }
        const d = decision(state)!
        const [, kind, champion] = now.draft[slot]
        const { candidates, p } = model.probabilities(d)
        const k = candidates.indexOf(model.index.get(champion) ?? -1)
        const score = (i: number) => pack.memory.league[kind]?.[pack.champions[i]] ?? 0
        if (k >= 0) {
          ranks.push({ kind, game: g + 1, series, p: p[k], rank: 1 + p.filter(x => x > p[k]).length, league: 1 + candidates.filter(i => score(i) > score(candidates[k])).length })
        }
        state = act(state, champion)
      }
    }
  }
  return { thisGame, rest, later: laterRows }
}

type Rank = { kind: 'pick' | 'ban'; rank: number; league: number; p: number; game: number; series: number }
type Found = Record<'thisGame' | 'restOfSeries' | 'nextPick', { model: number; league: number; picks: number }>

it.skipIf(!packs.length || !existsSync(HELD))('held-out check of the forecast and the simulation', () => {
  const held = JSON.parse(readFileSync(HELD, 'utf8')) as Held[]
  const ranks: Rank[] = []
  const found: Found = { thisGame: { model: 0, league: 0, picks: 0 }, restOfSeries: { model: 0, league: 0, picks: 0 }, nextPick: { model: 0, league: 0, picks: 0 } }
  const rows = collect(held, ranks, found)
  const hitsBySeries = (subset: Rank[], key: 'rank' | 'league') => {
    const out = new Map<number, { found: number; total: number }>()
    for (const r of subset) {
      const t = out.get(r.series) ?? { found: 0, total: 0 }
      t.found += r[key] <= 5 ? 1 : 0
      t.total += 1
      out.set(r.series, t)
    }
    return out
  }
  const topk = (subset: Rank[]) => ({
    decisions: subset.length,
    top5Interval: interval(hitsBySeries(subset, 'rank'), hitsBySeries(subset, 'league')),
    logLoss: subset.reduce((s, r) => s - Math.log(Math.max(r.p, 1e-12)), 0) / subset.length,
    model: Object.fromEntries([1, 3, 5].map(k => [`top${k}`, subset.filter(r => r.rank <= k).length / subset.length])),
    league: Object.fromEntries([1, 3, 5].map(k => [`top${k}`, subset.filter(r => r.league <= k).length / subset.length])),
  })
  const fitSeries = held.filter(s => s.date < FIT_BEFORE)
  const checkSeries = held.filter(s => s.date >= FIT_BEFORE)
  const thisGame = compare(rows.thisGame.filter(r => !r.fit), rows.thisGame.filter(r => r.fit))
  const restOfSeries = compare(rows.rest.filter(r => !r.fit), rows.rest.filter(r => r.fit))
  const laterGames = compare(rows.later.filter(r => !r.fit), rows.later.filter(r => r.fit))
  const fromGame1 = rows.rest.filter(r => !r.fit && r.game === 1 && r.slot === 0)
  const report = {
    packs: packs.map(p => p.asOf), rollouts: ROLLOUTS, slots: SLOTS,
    fit: { from: held.map(s => s.date).sort()[0], before: FIT_BEFORE, series: fitSeries.length, games: fitSeries.reduce((s, h) => s + h.games.length, 0) },
    check: { from: FIT_BEFORE, series: checkSeries.length, games: checkSeries.reduce((s, h) => s + h.games.length, 0) },
    thisGame,
    restOfSeries,
    laterGames,
    restOfSeriesFromGame1: {
      pairs: fromGame1.length,
      meta: summary(fromGame1, restOfSeries.coef.meta),
      sheet: summary(fromGame1, restOfSeries.coef.sheet),
      simulation: summary(fromGame1, restOfSeries.coef.simulation),
      stacked: summary(fromGame1, restOfSeries.coef.stacked),
    },
    topFiveShare: {
      note: 'Share of the real remaining picks of a team found in the five champions ranked highest at that slot',
      thisGame: { model: found.thisGame.model / found.thisGame.picks, league: found.thisGame.league / found.thisGame.picks, picks: found.thisGame.picks },
      restOfSeries: { model: found.restOfSeries.model / found.restOfSeries.picks, league: found.restOfSeries.league / found.restOfSeries.picks, picks: found.restOfSeries.picks },
      nextPick: { model: found.nextPick.model / found.nextPick.picks, league: found.nextPick.league / found.nextPick.picks, picks: found.nextPick.picks },
    },
    decisions: {
      pick: topk(ranks.filter(r => r.kind === 'pick')), ban: topk(ranks.filter(r => r.kind === 'ban')),
      pickG3plus: topk(ranks.filter(r => r.kind === 'pick' && r.game >= 3)), banG3plus: topk(ranks.filter(r => r.kind === 'ban' && r.game >= 3)),
    },
  }
  writeFileSync('.cache/eval/rows.json', JSON.stringify(rows))
  writeFileSync('docs/simulation-check.json', JSON.stringify(report, round, 1) + '\n')
  writeFileSync('src/data/calibration.json', JSON.stringify({
    fittedOn: report.fit,
    thisGame: thisGame.coef.stacked,
    restOfSeries: restOfSeries.coef.stacked,
    laterGames: laterGames.coef.stacked,
  }, round, 1) + '\n')
  const brief = (c: ReturnType<typeof compare>) => ({ ll: { meta: c.meta.logLoss, sheet: c.sheet.logLoss, simulation: c.simulation.logLoss, stacked: c.stacked.logLoss }, top: c.topFive, coef: c.coef.stacked.coef })
  console.log(JSON.stringify({ top: report.topFiveShare, thisGame: brief(thisGame), rest: brief(restOfSeries), later: brief(laterGames), fit: report.fit, check: report.check }))
})
