import { inputsFor } from './board'
import { burnShares, countBurns, type BurnCounts } from './burn'
import type { Constraint } from './constraints'
import { augment, PROVEN } from './library'
import { bestBans, rankBans } from './openers'
import { ROLES, type Pack } from './pack'
import { bansToClose, PLANS, type Plan } from './plans'
import { BAN_PHASE } from './players'
import { fromShowcase, type SeriesState } from './series'
import { combine, play, shares, type Outlook, type Tally } from './simulate'

/**
 * The outlook of a series, worked out in batches so several workers can share it. Every batch has its
 * own seed, so the answer is the same whether one worker plays them all or four play one each.
 */

export const BATCHES = 4
export const FINISHES = 400
export const SEED = 11

/** One batch: what its finishes counted, and what both teams had picked before each later game. */
export type Batch = { tally: Tally; burns: BurnCounts }

/** Counts per team, later game and row: how many finishes started that game at 0, 1, 2 ... */
export type Counted = Record<string, Record<number, Record<string, number[]>>>
/** `plans`: bans to close each plan, 0 to 6 (more than five). `players`: champions each role can still count on, 0 to 20 (twenty or more). */
export type DepthCounts = { plans: Counted; players: Counted }
const MOST = 20

export function playBatch(pack: Pack, series: SeriesState, batch: number, finishes = FINISHES / BATCHES, seed = SEED) {
  const starts: SeriesState[] = []
  const tally = play(pack, series, finishes, seed + 1000 * batch, s => { starts.push(s) })
  return { batch: { tally, burns: countBurns(starts, series) } satisfies Batch, starts }
}

/** Where every plan and player stands when each simulated later game starts. */
export function countDepths(pack: Pack, starts: readonly SeriesState[], constraints: Record<string, readonly Constraint[]> = {}, plans: readonly Plan[] = PLANS): DepthCounts {
  const out: DepthCounts = { plans: {}, players: {} }
  const count = (into: Counted, team: string, game: number, row: string, size: number, value: number) => {
    const counts = (((into[team] ??= {})[game] ??= {})[row] ??= new Array<number>(size).fill(0))
    counts[value]++
  }
  for (const s of starts) {
    const game = s.games.length
    for (const team of s.teams) {
      const inputs = inputsFor(pack, s, team, game - 1, constraints[team] ?? [])
      for (const plan of plans) count(out.plans, team, game, plan.id, 7, bansToClose(plan, inputs.candidates).bans ?? 6)
      for (const role of ROLES) count(out.players, team, game, role, MOST + 1, Math.min(MOST, inputs.candidates[role]?.length ?? 0))
    }
  }
  return out
}

function add(parts: readonly Counted[]): Counted {
  const out: Counted = {}
  for (const part of parts) for (const team of Object.keys(part)) for (const game of Object.keys(part[team]).map(Number)) {
    const row = ((out[team] ??= {})[game] ??= {})
    for (const [id, counts] of Object.entries(part[team][game])) row[id] = counts.map((n, d) => n + (row[id]?.[d] ?? 0))
  }
  return out
}

/** The middle finish: half of them are at least this high. */
export function median(counts: readonly number[]) {
  const total = counts.reduce((a, b) => a + b, 0)
  let seen = 0
  for (let d = counts.length - 1; d >= 0; d--) {
    seen += counts[d]
    if (seen * 2 >= total) return d
  }
  return 0
}

const each = (counted: Counted, read: (counts: number[]) => number): Record<string, Record<number, Record<string, number>>> =>
  Object.fromEntries(Object.entries(counted).map(([team, games]) => [team, Object.fromEntries(Object.entries(games).map(([game, rows]) =>
    [game, Object.fromEntries(Object.entries(rows).map(([id, counts]) => [id, read(counts)]))]))]))

/** The outlook from every batch, with where plans and players stand once those are in. */
export function assemble(batches: readonly Batch[], depths: readonly DepthCounts[] = []): Outlook {
  const outlook: Outlook = { ...shares(combine(batches.map(b => b.tally))), burnsBefore: burnShares(batches.map(b => b.burns)) }
  if (depths.length < batches.length) return outlook
  const plans = add(depths.map(d => d.plans))
  const total = (counts: number[]) => counts.reduce((a, b) => a + b, 0)
  return {
    ...outlook,
    plansDeep: each(plans, counts => total(counts.slice(3)) / total(counts)),
    typical: each(plans, median),
    typicalLeft: each(add(depths.map(d => d.players)), median),
  }
}

/** Every batch in one go, for tests, evaluations and the shipped showcase answers. */
export function outlookOf(pack: Pack, series: SeriesState, constraints: Record<string, readonly Constraint[]> = {}, plans: readonly Plan[] = PLANS): Outlook {
  const parts = Array.from({ length: BATCHES }, (_, i) => playBatch(pack, series, i))
  return assemble(parts.map(p => p.batch), parts.map(p => countDepths(pack, p.starts, constraints, plans)))
}

/** The bans that hurt a team most: the best set for one ban phase, and the ten that hurt most alone. */
export type BanAnswer = { best: string[]; ranked: string[] }

/** The showcase series' outlooks and ban answers before each of its games, shipped with the data so the first screen does not wait. */
export type Shipped = { key: string; outlook: Outlook; bans: Record<string, BanAnswer> }[]

export const shippedKey = (series: SeriesState) => JSON.stringify(series)

export function shipShowcase(base: Pack): Shipped {
  const pack = augment(base, [], {}, PROVEN)
  return (pack.showcase?.games ?? []).map(g => {
    const series = fromShowcase(pack, g.number, 0)
    const bans = Object.fromEntries(series.teams.map(team => [team, { best: bestBans(pack, series, team, BAN_PHASE)?.champions ?? [], ranked: rankBans(pack, series, team) }]))
    return { key: shippedKey(series), outlook: rounded(outlookOf(pack, series)), bans }
  })
}

/** Four decimals are more than 400 finishes can tell apart, and keep the file small. */
function rounded(value: Outlook): Outlook {
  return JSON.parse(JSON.stringify(value, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v))) as Outlook
}
