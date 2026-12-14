import { depth, type BurnStep, type Greedy } from './burn'
import type { BanPlan } from './openers'
import { BAN_PHASE, type DryPlayer, type PlayerRow } from './players'

/** The answers a staff reads first: what to ban, what to play, and what the order is worth. */
export type Call = { headline: string; reason: string; champions: string[] }

const NUMBER = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const word = (n: number) => NUMBER[n] ?? String(n)
export const bansWord = (d: number) => (d >= 6 ? 'more than five bans' : `${word(d)} ban${d === 1 ? '' : 's'}`)
export const listed = (items: readonly string[]) => (items.length < 2 ? items[0] ?? '' : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)
const planOf = (short: string) => `the ${short.toLowerCase()} plan`

/** The player of a team whose pool is usually one ban phase from empty by a later game, and which game. */
export function runsDryFirst(rows: readonly PlayerRow[], typicalLeft: Record<number, Record<string, number>> | undefined, game: number) {
  const later = Object.keys(typicalLeft ?? {}).map(Number).filter(g => g > game).sort((a, b) => a - b)
  for (const g of later) {
    const thin = rows.filter(r => r.established).map(r => ({ row: r, left: typicalLeft![g][r.role] ?? 99 }))
      .filter(x => x.left <= BAN_PHASE).sort((a, b) => a.left - b.left)[0]
    if (thin) return { row: thin.row, game: g, left: thin.left }
  }
  return null
}

/** The thinnest established player in the last game the series can reach. */
function thinnestLater(rows: readonly PlayerRow[], typicalLeft: Record<number, Record<string, number>> | undefined, game: number) {
  const last = Math.max(0, ...Object.keys(typicalLeft ?? {}).map(Number))
  if (last <= game) return null
  return rows.filter(r => r.established && typicalLeft![last][r.role] !== undefined).map(row => ({ row, game: last, left: typicalLeft![last][row.role] }))
    .sort((a, b) => a.left - b.left)[0] ?? null
}

type Against = { other: string; game: number; rows: readonly PlayerRow[]; dry: DryPlayer | null; best: BanPlan | null; typicalLeft?: Record<number, Record<string, number>>; short: (plan: string) => string }

/** What to ban: the last proven champions of a player who has run dry, or the bans that take most from their plans. */
export function banCall({ other, game, rows, dry, best, typicalLeft, short }: Against): Call | null {
  if (dry) {
    const names = dry.champions.map(c => c.champion)
    const closesAll = !!best && best.champions.length === names.length && names.every(c => best.champions.includes(c)) && best.effects.every(e => e.after === 0)
    return {
      headline: `Ban ${listed(names)}.`,
      reason: `${names.length === 1 ? 'It is the last proven champion' : `They are the last ${word(names.length)} proven champions`} ${dry.name} has${closesAll ? `: no ${other} plan keeps a proven draft` : ''}.`,
      champions: names,
    }
  }
  const soon = runsDryFirst(rows, typicalLeft, game)
  const thin = soon ? null : thinnestLater(rows, typicalLeft, game)
  const runs = soon ? `${soon.row.name} runs dry first: ${soon.row.games[game - 1]?.left.length ?? soon.row.proven.length} proven champions today, usually ${word(soon.left)} by Game ${soon.game}.`
    : thin ? `Their thinnest player by Game ${thin.game} is usually ${thin.row.name}, with ${word(thin.left)} proven champions left.` : ''
  const hurt = best?.effects.filter(e => e.after < e.before).sort((a, b) => b.weight - a.weight) ?? []
  if (!best || !hurt.length) return soon ? { headline: runs.split(':')[0] + '.', reason: runs.slice(runs.indexOf(':') + 2).replace(/^./, c => c.toUpperCase()), champions: [] } : null
  const closed = hurt.filter(e => e.after === 0)
  const deepest = [...hurt].sort((a, b) => (b.before - b.after) - (a.before - a.after) || b.weight - a.weight)[0]
  const widest = [...best.effects].sort((a, b) => b.weight * b.drafts - a.weight * a.drafts || b.drafts - a.drafts)[0]
  const effect = closed.length
    ? `Closes ${listed(closed.slice(0, 3).map(e => planOf(short(e.plan))))}.`
    : deepest.after <= BAN_PHASE
      ? `Leaves ${planOf(short(deepest.plan))} ${bansWord(deepest.after)} from closing.`
      : `Takes ${Math.round(widest.drafts * 100)}% of the drafts of ${planOf(short(widest.plan))}.`
  return { headline: `Ban ${listed(best.champions)}.`, reason: [effect, runs].filter(Boolean).join(' '), champions: best.champions }
}

/** What the recommended bans leave to the other team: the champions it is likeliest to pick in this game all the same. */
export function priceOf(bans: readonly string[], wanted: readonly { champion: string; thisGame: number }[], limit = 2): { champion: string; p: number }[] {
  if (!bans.length) return []
  const gone = new Set(bans)
  return [...wanted].filter(w => !gone.has(w.champion) && w.thisGame >= 0.1).sort((a, b) => b.thisGame - a.thisGame).slice(0, limit).map(w => ({ champion: w.champion, p: w.thisGame }))
}

/** The weakest filed game: fewest bans to close, then fewest drafts left. */
export function weakest(steps: readonly BurnStep[]): BurnStep | null {
  return steps.filter(s => s.plan && s.cell).reduce<BurnStep | null>((a, b) => (!a || depth(b.cell) < depth(a.cell)
    || (depth(b.cell) === depth(a.cell) && (b.cell?.drafts ?? 0) < (a.cell?.drafts ?? 0)) ? b : a), null)
}

/** What to play: this game's plan, the one to keep, how safe the order is, and what playing the deepest plan first would leave. */
export function planCall(steps: readonly BurnStep[], other: string, greedy: readonly Greedy[] = [], risk: { name: string; game: number; left: number } | null = null): Call {
  const filed = steps.filter(s => s.plan && s.cell)
  if (!steps.length) return { headline: 'The series is played.', reason: 'Open a new series to plan the next one.', champions: [] }
  if (!filed.length) return { headline: 'No plan filed yet.', reason: 'File a plan for each game, or let Burn Order suggest the order.', champions: [] }
  const [first] = filed
  const last = filed[filed.length - 1]
  const open = steps.filter(s => !s.plan).map(s => s.game)
  const weak = weakest(filed)!
  const floor = depth(weak.cell)
  const headline = first.game === steps[0].game ? `Play ${planOf(first.plan!.short)}.` : `Keep ${planOf(first.plan!.short)} for Game ${first.game}.`
  const keep = last !== first ? `Keep ${planOf(last.plan!.short)} for Game ${last.game}. ` : ''
  const state = floor >= 6
    ? `${other} needs more than five bans to close ${filed.length === 1 ? 'it' : filed.length === 2 ? 'either one' : 'any of them'}.`
    : floor === 0
      ? `Game ${weak.game} has no proven draft left for ${planOf(weak.plan!.short)}.`
      : filed.length === 1
        ? `${other} closes it with ${bansWord(floor)}.`
        : `The weakest game is Game ${weak.game}: ${bansWord(floor)} close${floor === 1 ? 's' : ''} it.`
  const thin = greedy.length > 1 && !open.length ? greedy.reduce((a, b) => (b.depth < a.depth ? b : a)) : null
  const gain = thin && thin.depth < floor
    ? ` Spending your deepest plan first would leave Game ${thin.game} ${thin.depth === 0 ? 'with no proven draft' : `${bansWord(thin.depth)} from closing`}.`
    : ''
  const missing = open.length ? ` Game${open.length === 1 ? '' : 's'} ${listed(open.map(String))} ${open.length === 1 ? 'has' : 'have'} no plan yet.` : ''
  const ours = risk ? ` ${risk.name} runs dry first on your side: usually ${word(risk.left)} proven champions left by Game ${risk.game}.` : ''
  return { headline, reason: keep + state + gain + missing + ours, champions: Object.values(first.cell?.best ?? {}).filter(Boolean) as string[] }
}
