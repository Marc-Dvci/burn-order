/**
 * Does the suggested burn order beat what a staff would do without it? On the shipped pack only, so anyone can
 * run it: every ordered pair of the 20 GRID teams with pools, a best-of-5 from Game 1, the other team's likely
 * burns from 120 simulated finishes of the series. Four orders per matchup, each played forward by `burnOrder`
 * (own earlier drafts burned, drafts steered, the same likely burns):
 *
 * Pools are the players' proven champions, as the app counts them.
 *
 *   suggested     what the app files for a new matchup (each plan once)
 *   best now      each game files the plan that is deepest at that game given the orders before it
 *                 ("play our best plan"), each plan once
 *   one plan      the plan deepest in Game 1, filed for all five games
 *   random        a random order of five different plans (seeded), averaged over five draws
 *
 * Writes docs/burn-check.json. Run: npm run check:burn
 */
import { writeFileSync } from 'node:fs'
import { it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { burnOrder, burnsFrom, depth, likelyBurns, scoreOf, suggestAny, type Order } from '../../src/core/burn'
import { augment, PROVEN } from '../../src/core/library'
import type { Pack } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { rng, simulate } from '../../src/core/simulate'
import type { SeriesState } from '../../src/core/series'

const pack = augment(packJson as unknown as Pack, [], {}, PROVEN)
type Row = { floor: number; total: number; thin: number; weakestDrafts: number }

function rowOf(order: Order, series: SeriesState, team: string, theirBurns: Record<number, string[]>): Row {
  const steps = burnOrder(pack, series, team, order, [], PLANS, { theirBurns })
  const s = scoreOf(steps)
  const weakest = steps.reduce((a, b) => (depth(b.cell) < depth(a.cell) || (depth(b.cell) === depth(a.cell) && (b.cell?.drafts ?? 0) < (a.cell?.drafts ?? 0)) ? b : a))
  return { floor: s.floor, total: s.total, thin: steps.filter(x => depth(x.cell) <= 2).length, weakestDrafts: weakest.cell?.drafts ?? 0 }
}

it('compares the suggested burn order with orders a staff would file without it', async () => {
  const teams = Object.keys(pack.plans!.pools).filter(t => Object.keys(pack.plans!.pools[t]).length === 5)
  const rows: Record<'suggested' | 'bestNow' | 'onePlan' | 'random', Row[]> = { suggested: [], bestNow: [], onePlan: [], random: [] }
  const random = rng(17)
  let matchups = 0
  const limit = Number(process.env.BURN_LIMIT ?? Infinity)
  for (const us of teams) {
    for (const them of teams) {
      if (us === them || matchups >= limit) continue
      const series: SeriesState = { bestOf: 5, teams: [us, them], games: [{ blue: them, first: us, actions: [], winner: null }] }
      const starts: SeriesState[] = []
      simulate(pack, series, 120, 11, s => { starts.push(s) })
      const theirBurns = likelyBurns(burnsFrom(starts, series)[them])
      const order = await suggestAny(pack, series, us, [], PLANS, { theirBurns, distinct: true })
      matchups++
      rows.suggested.push(rowOf(order, series, us, theirBurns))
      // best now: game by game, the deepest plan not used yet, given the games filed before it
      const best: Order = {}
      for (let g = 1; g <= 5; g++) {
        let pick = ''
        let key = [-1, -1]
        for (const plan of PLANS) {
          if (Object.values(best).includes(plan.id)) continue
          const step = burnOrder(pack, series, us, { ...best, [g]: plan.id }, [], PLANS, { theirBurns })[g - 1]
          const k = [depth(step.cell), step.cell?.drafts ?? 0]
          if (k[0] > key[0] || (k[0] === key[0] && k[1] > key[1])) { key = k; pick = plan.id }
        }
        best[g] = pick
      }
      rows.bestNow.push(rowOf(best, series, us, theirBurns))
      const first = PLANS.map(p => ({ p, s: burnOrder(pack, series, us, { 1: p.id }, [], PLANS, { theirBurns })[0] }))
        .sort((a, b) => depth(b.s.cell) - depth(a.s.cell) || (b.s.cell?.drafts ?? 0) - (a.s.cell?.drafts ?? 0))[0].p.id
      rows.onePlan.push(rowOf({ 1: first, 2: first, 3: first, 4: first, 5: first }, series, us, theirBurns))
      const draws: Row[] = []
      for (let d = 0; d < 5; d++) {
        const ids = PLANS.map(p => p.id).sort(() => random() - 0.5).slice(0, 5)
        draws.push(rowOf(Object.fromEntries(ids.map((id, i) => [i + 1, id])), series, us, theirBurns))
      }
      rows.random.push({
        floor: draws.reduce((a, r) => a + r.floor, 0) / 5, total: draws.reduce((a, r) => a + r.total, 0) / 5,
        thin: draws.reduce((a, r) => a + r.thin, 0) / 5, weakestDrafts: draws.reduce((a, r) => a + r.weakestDrafts, 0) / 5,
      })
    }
  }
  const mean = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
  const summary = Object.fromEntries(Object.entries(rows).map(([k, rs]) => [k, {
    meanWeakestGameBans: mean(rs.map(r => r.floor)),
    meanTotalBans: mean(rs.map(r => r.total)),
    meanGamesClosableInOneBanPhase: mean(rs.map(r => r.thin)),
    medianWeakestGameDrafts: median(rs.map(r => r.weakestDrafts)),
  }]))
  const vs = (other: 'bestNow' | 'onePlan') => ({
    weakestGameDeeper: rows.suggested.filter((r, i) => r.floor > rows[other][i].floor).length,
    same: rows.suggested.filter((r, i) => r.floor === rows[other][i].floor).length,
    weakestGameShallower: rows.suggested.filter((r, i) => r.floor < rows[other][i].floor).length,
    fewerClosableGames: rows.suggested.filter((r, i) => r.thin < rows[other][i].thin).length,
    moreClosableGames: rows.suggested.filter((r, i) => r.thin > rows[other][i].thin).length,
  })
  const out = {
    pack: pack.asOf, matchups, bestOf: 5, rollouts: 120,
    note: 'Bans to close counted as in the app: more than five as 6, closed as 0. Each plan once, except "one plan".',
    summary, suggestedAgainstBestNow: vs('bestNow'), suggestedAgainstOnePlan: vs('onePlan'),
  }
  if (Number.isFinite(limit)) return console.log(JSON.stringify({ matchups, summary }, null, 1))
  writeFileSync('docs/burn-check.json', JSON.stringify(out, null, 1) + '\n')
  console.log(JSON.stringify(out, null, 1))
})
