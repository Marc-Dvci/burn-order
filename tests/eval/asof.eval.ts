/**
 * Held-out check of the simulation for any team in any league, and the calibration the app applies to it.
 *
 * Reads only what the repository ships: `public/data/drafts.bin` and the pack. Each series is replayed with what was
 * known the morning it began (src/core/asof.ts). Series of July and August 2026 fit the calibration; series from
 * September on only check it. The forecast's weights were fitted on series before July (pipeline/asof.py).
 * Writes `docs/simulation-check-asof.json` and `src/data/calibration-asof.json`:
 *   npx vitest run --config vitest.eval.config.ts tests/eval/asof.eval.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { loadPlayed, playedSeries } from '../../src/core/archive'
import { basisFor } from '../../src/core/asof'
import { leagueMeta, teamHabit } from '../../src/core/calibration'
import { Drafts, isFearless, regionOf } from '../../src/core/drafts'
import { augment, PROVEN } from '../../src/core/library'
import type { Pack } from '../../src/core/pack'
import { fromShowcase, replay, unavailable, type SeriesState } from '../../src/core/series'
import { rng, simulate } from '../../src/core/simulate'
import { compare, type Row, type Rows } from './calibrating'

const FIT = { from: '2026-07-01', before: '2026-09-01', series: 200 }
const CHECK = { from: '2026-09-01', series: 400 }
const SLOTS = [0, 6, 12, 16]
/** The same number of finishes the app simulates. */
const ROLLOUTS = 400

const round = (_k: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)

/** Every Fearless series the file holds whole, from a day on, shuffled with a fixed seed. */
function draw(drafts: Drafts) {
  const matches = [...new Set(drafts.teams.flatMap(t => playedSeries(drafts, t)).filter(m => m.start >= FIT.from && isFearless(drafts, drafts.gamesOfMatch(m.id))).map(m => `${m.start}|${m.id}`))].sort()
  const random = rng(20261214)
  const mixed = matches.map(m => ({ day: m.slice(0, 10), id: m.slice(m.indexOf('|') + 1), r: random() })).sort((a, b) => a.r - b.r)
  return [
    ...mixed.filter(m => m.day < FIT.before).slice(0, FIT.series).map(m => ({ ...m, fit: true })),
    ...mixed.filter(m => m.day >= CHECK.from).slice(0, CHECK.series).map(m => ({ ...m, fit: false })),
  ]
}

it('held-out check of the simulation for series of every league', async () => {
  const drafts = await Drafts.read(readFileSync('public/data/drafts.bin'))
  const base = JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack
  const rows: Rows = { thisGame: [], rest: [], later: [] }
  const held = draw(drafts)
  const games = { fit: 0, check: 0 }
  const leagues = new Set<string>()
  let group = 0
  for (const [series, { id, day, fit }] of held.entries()) {
    const { record, teams } = loadPlayed(drafts, id)!
    const pack = { ...augment(base, teams, {}, PROVEN, basisFor(drafts, day, teams)), showcase: record }
    leagues.add(regionOf(drafts.page(drafts.gamesOfMatch(id)[0])))
    games[fit ? 'fit' : 'check'] += record.games.length
    for (const game of record.games) {
      let state: SeriesState = fromShowcase(pack, game.number, 0)
      const laterPicks = 5 * (record.bestOf - game.number)
      for (const [slot, [, , champion]] of game.draft.entries()) {
        if (SLOTS.includes(slot)) {
          const outlook = simulate(pack, state, ROLLOUTS, 1000 * game.number + slot)
          const gone = unavailable(state)
          const legal = pack.champions.filter(c => !gone.has(c))
          const meta = leagueMeta(pack, legal)
          for (const team of record.teams) {
            group++
            const habit = teamHabit(pack, team, legal)
            const left = game.draft.slice(slot).filter(a => a[0] === team && a[1] === 'pick').map(a => a[2])
            const later = new Set(record.games.slice(game.number).flatMap(g => g.draft.filter(a => a[0] === team && a[1] === 'pick').map(a => a[2])))
            const row = (c: string, sim: number, picks: number, hit: boolean): Row => ({ sim, meta: meta(c, picks), team: habit(c, picks), hit: Number(hit), game: game.number, slot, fit, group, series })
            for (const c of legal) {
              const now = outlook.thisGame[team][c] ?? 0
              const then = outlook.laterGames[team][c] ?? 0
              rows.thisGame.push(row(c, now, left.length, left.includes(c)))
              rows.rest.push(row(c, Math.min(1, now + then), left.length + laterPicks, left.includes(c) || later.has(c)))
              if (laterPicks) rows.later.push(row(c, then, laterPicks, later.has(c)))
            }
          }
        }
        state = replay(state, champion)
      }
    }
    if (series % 25 === 24) process.stderr.write(`${series + 1} of ${held.length} series\n`)
  }
  const scored = (all: Row[]) => compare(all.filter(r => !r.fit), all.filter(r => r.fit))
  const result = { thisGame: scored(rows.thisGame), restOfSeries: scored(rows.rest), laterGames: scored(rows.later) }
  const fittedOn = { from: FIT.from, before: FIT.before, series: held.filter(h => h.fit).length, games: games.fit }
  writeFileSync('docs/simulation-check-asof.json', JSON.stringify({
    source: 'public/data/drafts.bin', rollouts: ROLLOUTS, slots: SLOTS, leagues: leagues.size, fit: fittedOn,
    check: { from: CHECK.from, to: held.filter(h => !h.fit).map(h => h.day).sort().at(-1), series: held.filter(h => !h.fit).length, games: games.check }, ...result,
  }, round, 1) + '\n')
  writeFileSync('src/data/calibration-asof.json', JSON.stringify({
    fittedOn, thisGame: result.thisGame.coef.stacked, restOfSeries: result.restOfSeries.coef.stacked, laterGames: result.laterGames.coef.stacked,
  }, round, 1) + '\n')
})
