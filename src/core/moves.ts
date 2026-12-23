import { ourBansLeft, wants, type Proof } from './advice'
import { cellFor, habitShare, inputsFor, type Cell } from './board'
import { depth, firstOpenGame, type Order } from './burn'
import type { Constraint } from './constraints'
import { ROLES, type Kind, type Pack } from './pack'
import { carriers, PLANS, type Plan } from './plans'
import { act, nextTurn, otherTeam, type SeriesState } from './series'
import type { Outlook } from './simulate'
import { jobs, type Field, type Line } from './lineup'

/**
 * What to do at the slot being played. Bans are ordered by how much of the other team's game they touch:
 * the chance they pick the champion, joined with how far it thins each plan they run, less what it costs
 * the plan filed for our game. Picks are ordered by how safe they leave that plan from the bans the other team still has, then by the needs they
 * fill, then by whether a later filed plan hangs on the champion, then by our player's games on it.
 */

export type Change = { plan: string; before: number; after: number }
export type Move = {
  kind: Kind
  champion: string
  /** Chance the opponent picks it: later in this game for a ban, before the series ends for a pick. */
  theirs: number
  theirPlayer: Proof | null
  ourPlayer: Proof | null
  /** A ban: their plans it thins, most often run first. A pick: the plan filed for this game. */
  changes: Change[]
  /** A ban that also thins the plan we filed for this game. */
  costsUs: Change | null
  /** A pick: the needs of the plan it fills that our picks have not filled yet. */
  fills: string[]
  /** A pick a later filed plan hangs on: those games. */
  neededLater: number[]
  /** What the order of bans rests on, 0 to 1; not a probability of anything. */
  value: number
}

/** The best actions at a slot, and the plan they serve: the one filed for this game, or the deepest still open when that one is closed or missing. */
export type Moves = { kind: Kind; plan: Plan | null; filed: boolean; moves: Move[] }

export type MoveOptions = { outlook: Outlook | null; order: Order; constraints?: readonly Constraint[]; plans?: Plan[]; limit?: number }

/** A later plan hangs on a champion when at most this many champions could fill the requirement it fills. */
const FEW = 3

const without = (inputs: ReturnType<typeof inputsFor>, champion: string) => ({
  ...inputs, candidates: Object.fromEntries(ROLES.map(r => [r, (inputs.candidates[r] ?? []).filter(c => c !== champion)])),
})
/** The player who has the champion, with the stage games the boards count: the past year, in the role. */
function shown(pack: Pack, team: string, champion: string): Proof | null {
  let best: Proof | null = null
  for (const role of ROLES) {
    const entry = pack.plans?.pools[team]?.[role]
    const games = entry?.pool.find(([c]) => c === champion)?.[1] ?? 0
    if (entry && games > (best?.games ?? 0)) best = { player: entry.name, role, games, wins: null }
  }
  return best
}

const holds = (inputs: ReturnType<typeof inputsFor>, champion: string) => ROLES.some(r => inputs.candidates[r]?.includes(champion))

/** The filed games after this one that would miss the champion, with how few others could stand in. */
function laterNeeds(pack: Pack, series: SeriesState, us: string, order: Order, constraints: readonly Constraint[], plans: readonly Plan[]) {
  const out = new Map<string, number[]>()
  for (let game = series.games.length + 1; game <= series.bestOf; game++) {
    const plan = plans.find(p => p.id === order[game])
    if (!plan) continue
    const inputs = inputsFor(pack, series, us, game - 1, constraints)
    for (const req of plan.requires) {
      const who = [...new Set(carriers(req, inputs.candidates).map(c => c.champion))]
      if (who.length > FEW + req.count - 1) continue
      for (const c of who) out.set(c, [...new Set([...(out.get(c) ?? []), game])])
    }
  }
  return out
}

/** Show the series costs of the actual live five, with this turn's champions first. */
export function projectedPicks(pack: Pack, series: SeriesState, us: string, field: Field, line: Line, now: string[],
  { outlook, order, constraints = [], plans = PLANS }: MoveOptions): Moves {
  const needs = laterNeeds(pack, series, us, order, constraints, plans)
  const wanted = outlook ? wants(pack, series, outlook, us) : []
  const moves: Move[] = []
  for (const role of ROLES) {
    const champion = line.best[role]
    if (!champion || field.locks.includes(champion)) continue
    const stage = field.lists[role].find(o => o.c === champion)?.stage ?? 0
    const player = pack.plans?.pools[us]?.[role]?.name || role
    moves.push({ kind: 'pick', champion, theirs: wanted.find(w => w.champion === champion)?.restOfSeries ?? 0,
      theirPlayer: null, ourPlayer: { player, role, games: stage, wins: null },
      fills: [[now.includes(champion) ? 'Now' : 'Later', role, ...jobs(field, role, champion)].join(' · ')],
      neededLater: needs.get(champion) ?? [], changes: [], costsUs: null, value: 0 })
  }
  const priority = (m: Move) => now.includes(m.champion) ? now.indexOf(m.champion) : now.length
  return { kind: 'pick', plan: null, filed: false, moves: moves.sort((a, b) => priority(a) - priority(b)) }
}

/** Our best actions at this slot, or null when the turn is not ours. */
export function bestMoves(pack: Pack, series: SeriesState, us: string, { outlook, order, constraints = [], plans = PLANS, limit = 6 }: MoveOptions): Moves | null {
  const turn = nextTurn(series)
  if (!turn || turn.team !== us || firstOpenGame(series) !== series.games.length || !outlook) return null
  const them = otherTeam(series, us)
  const index = series.games.length - 1
  const game = index + 1
  const ours = inputsFor(pack, series, us, index, constraints)
  const asked = plans.find(p => p.id === order[game])
  const askedNow = asked ? depth(cellFor(asked, game, ours)) : 0
  const open = askedNow ? null : plans.map(plan => ({ plan, cell: cellFor(plan, game, ours) })).filter(x => x.cell.open)
    .sort((a, b) => depth(b.cell) - depth(a.cell) || b.cell.drafts - a.cell.drafts)[0]
  const filed = askedNow ? asked : open?.plan
  const filedNow = askedNow || depth(open?.cell ?? null)
  const answer = { kind: turn.kind, plan: filed ?? null, filed: askedNow > 0 }
  const wanted = wants(pack, series, outlook, us)

  if (turn.kind === 'ban') {
    const theirs = inputsFor(pack, series, them, index)
    const share = habitShare(pack, them, game)
    const boards = plans.map(plan => ({ plan, cell: cellFor(plan, game, theirs), weight: share[plan.id] ?? 0 })).filter(b => b.cell.open)
    const pool = new Set(wanted.sort((a, b) => b.thisGame - a.thisGame).slice(0, 14).map(w => w.champion))
    for (const b of boards) if (b.cell.bans !== null) for (const c of b.cell.closing) pool.add(c)
    const moves = [...pool].map((champion): Move => {
      const want = wanted.find(w => w.champion === champion)
      const touched = holds(theirs, champion) ? without(theirs, champion) : null
      const changes = touched
        ? boards.map(b => ({ plan: b.plan.id, before: depth(b.cell), after: depth(cellFor(b.plan, game, touched)), weight: b.weight })).filter(c => c.after < c.before)
        : []
      const mine = filed && holds(ours, champion) ? depth(cellFor(filed, game, without(ours, champion))) : filedNow
      const spared = changes.reduce((left, c) => left * (1 - c.weight * (c.before - c.after) / c.before), 1)
      const theirChance = want?.thisGame ?? 0
      const keep = filed && filedNow ? mine / filedNow : 1
      return {
        kind: 'ban', champion, theirs: theirChance, theirPlayer: shown(pack, them, champion), ourPlayer: shown(pack, us, champion),
        changes: changes.sort((a, b) => b.weight - a.weight).map(({ plan, before, after }) => ({ plan, before, after })),
        costsUs: filed && mine < filedNow ? { plan: filed.id, before: filedNow, after: mine } : null, fills: [], neededLater: [],
        value: (1 - (1 - theirChance) * spared) * keep,
      }
    })
    return { ...answer, moves: moves.filter(m => m.costsUs?.after !== 0).sort((a, b) => b.value - a.value || a.champion.localeCompare(b.champion)).slice(0, limit) }
  }

  const needs = laterNeeds(pack, series, us, order, constraints, plans)
  const pool = [...new Set(ROLES.flatMap(r => [...(ours.candidates[r] ?? [])]))].filter(c => !ours.locked.includes(c))
  const unmet = (filed?.requires ?? []).map(req => ({ label: req.label, who: new Set(carriers(req, ours.candidates).map(c => c.champion)), count: req.count }))
    .filter(req => ours.locked.filter(c => req.who.has(c)).length < req.count)
  const moves = pool.map((champion): Move => {
    const want = wanted.find(w => w.champion === champion)
    const after: Cell | null = filed ? cellFor(filed, game, inputsFor(pack, act(series, champion), us, index, constraints)) : null
    return {
      kind: 'pick', champion, theirs: want?.restOfSeries ?? 0, theirPlayer: shown(pack, them, champion), ourPlayer: shown(pack, us, champion),
      changes: filed ? [{ plan: filed.id, before: filedNow, after: depth(after) }] : [], costsUs: null,
      fills: unmet.filter(req => req.who.has(champion)).map(req => req.label), neededLater: needs.get(champion) ?? [], value: want?.restOfSeries ?? 0,
    }
  })
  const games = (m: Move) => m.ourPlayer?.games ?? 0
  // bans they no longer have cannot close anything: a plan one deeper than what they have left is safe
  const reachable = ourBansLeft(series, them).length + 1
  const safe = (m: Move) => Math.min(reachable, m.changes[0]?.after ?? 0)
  return {
    ...answer, moves: moves.sort((a, b) =>
      safe(b) - safe(a)
      || b.fills.length - a.fills.length
      || a.neededLater.length - b.neededLater.length
      || games(b) - games(a) || b.value - a.value
      || a.champion.localeCompare(b.champion)).slice(0, limit),
  }
}
