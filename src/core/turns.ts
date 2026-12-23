import { assignRoles, poolsOf } from './board'
import { modelOf } from './forecast'
import { solve, type Field, type Five, type Intent, type Line } from './lineup'
import { ROLES, type Pack, type Role } from './pack'
import { act, current, decision, nextTurn, otherTeam, picksOf, turnOf, unavailable, type SeriesState } from './series'

export type Window = { roles: Role[]; picks: string[]; priority: number }
export type Branch = { actions: string[]; stress: boolean; line: Line; changed: Role[] }
export type Review = { window: Window; branches: Branch[]; lost: number; misses: number; changes: number; refuge?: number }

export function optionsFor(series: SeriesState, us: string, field: Field, base: Line, intent: Intent) {
  const turn = nextTurn(series)
  if (turn?.team !== us || turn.kind !== 'pick' || !base.count) return []
  const game = current(series)
  const next = turnOf(series, game, game.actions.length + 1)
  const two = next?.kind === 'pick' && next.team === us
  const free = ROLES.filter(r => !field.locks.includes(base.best[r]!))
  const options: Window[] = []
  for (const [k, a] of free.entries()) {
    for (const roles of two ? free.slice(k + 1).map(b => [a, b]) : [[a]]) {
      const priority = roles.reduce((s, r) => {
        const h = intent.checks[r]
        const wait = h?.late || (h?.wish === 'face' && !field.enemy[r])
        const suitable = field.lists[r].filter(o => o.met && !field.locks.includes(o.c)).length
        const score = Math.log1p(field.lists[r].find(o => o.c === base.best[r])!.stage)
        const keyRole = (intent.through === 'mid-jungle' && (r === 'mid' || r === 'jungle')) ||
          ((intent.through === 'topside' || intent.through === 'side') && r === 'top') || r === intent.through
        return s + 3 / Math.max(1, suitable) + score / 3 + (keyRole ? 2 : 0) + (h?.wish === 'carry' ? 1 : 0)
          - (wait ? 6 : 0) - (intent.hold === r ? 20 : 0)
      }, 0)
      const duo = roles.length === 2 && ((a === 'bot' && roles[1] === 'support') || (a === 'jungle' && roles[1] === 'mid'))
      const link = duo && field.pairs[a === 'bot' ? 'bottom' : 'river'].find(p => p.a === base.best[a] && p.b === base.best[roles[1]])
      options.push({ roles, picks: roles.map(r => base.best[r]!), priority: priority + (link ? link.bonus : 0) })
    }
  }
  return options.sort((a, b) => b.priority - a.priority)
}

export function forecastWindow(pack: Pack, series: SeriesState) {
  const state = decision(series)
  if (!state) return []
  const model = modelOf(pack)
  const { candidates, p } = model.probabilities(state)
  const gone = unavailable(series)
  return candidates.map((id, i) => ({ c: model.champions[id], p: p[i] }))
    .filter(x => !gone.has(x.c)).sort((a, b) => b.p - a.p)
}

// Ban value combines the opponent's demonstrated use with the cost to our five.
export function safeBans(pack: Pack, series: SeriesState, us: string, field: Field, base: Line) {
  const them = otherTeam(series, us)
  const foe = poolsOf(pack, them)
  const gone = unavailable(series)
  const targets = new Map<string, { pressure: number; role: Role; left: number }>()
  for (const role of ROLES) {
    if (field.enemy[role]) continue
    const list = (foe[role] ?? []).filter(o => !gone.has(o.champion))
    for (const o of list) {
      const pressure = (1 + Math.log1p(o.stage)) / Math.sqrt(list.length)
      if ((targets.get(o.champion)?.pressure ?? 0) < pressure) targets.set(o.champion, { pressure, role, left: list.length })
    }
  }
  const five = Object.values(base.best)
  return forecastWindow(pack, series).flatMap(({ c, p }) => {
    const target = targets.get(c)
    const after = five.includes(c) ? solve(field, [c]) : base
    if (!after.count) return []
    return [{ c, target, score: (target?.pressure ?? 0) + p * 3 - Math.max(0, base.score - after.score) }]
  }).sort((a, b) => b.score - a.score)
}

function rankedReplies(pack: Pack, series: SeriesState) {
  const turn = nextTurn(series)
  const forecast = forecastWindow(pack, series)
  if (!turn || turn.kind === 'ban') return forecast
  const pool = poolsOf(pack, turn.team)
  const taken = picksOf(current(series), turn.team)
  const canPlay = (picks: string[], used = 0, i = 0): boolean =>
    i === picks.length || ROLES.some((r, k) => !(used & (1 << k)) && pool[r]?.some(o => o.champion === picks[i]) && canPlay(picks, used | (1 << k), i + 1))
  const compatible = forecast.filter(x => canPlay([...taken, x.c]))
  return compatible.length ? compatible : forecast
}

// Compare likely legal reply sequences against one deliberate denial. Only model a second
// action when the opponent actually owns both slots in the same phase.
export function review(pack: Pack, series: SeriesState, field: Field, line: Line, window: Window, avoid: Intent['avoidInto'] = {}): Review {
  const after = window.picks.reduce(act, series)
  const turn = nextTurn(after)
  const locks = [...field.locks, ...window.picks]
  const out: Review = { window, branches: [], lost: 0, misses: 0, changes: 0 }
  if (!turn) return out
  const names = Object.values(line.best).filter(c => !locks.includes(c))
  // A matchup the coach rules out only shows once the reply names the enemy in that role.
  const facing = (actions: string[]) => {
    if (turn.kind === 'ban' || !ROLES.some(r => avoid[r])) return field
    const enemy = assignRoles([...picksOf(current(series), turn.team), ...actions], poolsOf(pack, turn.team), pack.priors)
    const lists = { ...field.lists }
    for (const r of ROLES) if (avoid[r] && avoid[r].enemy === enemy[r]) lists[r] = lists[r].filter(o => o.c !== avoid[r]!.own)
    return { ...field, lists }
  }
  const respond = (actions: string[], stress: boolean) => {
    const result = solve(facing(actions), actions, {}, line.best, locks)
    const changed = ROLES.filter(r => line.best[r] !== result.best[r])
    out.branches.push({ actions, stress, line: result, changed })
    if (!stress) {
      out.lost += Number(!result.count)
      out.misses += result.missed.length
      if (result.count) out.changes += changed.length
    }
    return result
  }
  // Last pick before bans. A closing set must hit this witness, then its replacement.
  if (turn.kind === 'ban') {
    out.refuge = 3
    for (const c of names) {
      const one = solve(field, [c], {}, line.best, locks)
      if (!one.count) { out.refuge = 1; respond([c], true); break }
      if (out.refuge === 3 && Object.values(one.best).some(x => !locks.includes(x) && !solve(field, [c, x], {}, line.best, locks).count)) out.refuge = 2
    }
    if (!out.branches.length && names.length) respond([names[0]], true)
    return out
  }
  const game = current(after)
  const next = turnOf(after, game, game.actions.length + 1)
  const two = next?.team === turn.team && next.kind === turn.kind
  const leads = rankedReplies(pack, after)
  const scenarios = new Map<string, { actions: string[]; p: number }>()
  for (const x of leads.slice(0, two ? 4 : 6)) {
    if (!two) { scenarios.set(x.c, { actions: [x.c], p: x.p }); continue }
    for (const y of rankedReplies(pack, act(after, x.c)).slice(0, 4)) {
      const key = [x.c, y.c].sort().join('|')
      const row = scenarios.get(key) ?? { actions: [x.c, y.c], p: 0 }
      row.p += x.p * y.p
      scenarios.set(key, row)
    }
  }
  for (const row of [...scenarios.values()].sort((a, b) => b.p - a.p).slice(0, 6)) respond(row.actions, false)
  const threat = leads.find(x => names.includes(x.c) && !out.branches.some(b => b.actions.includes(x.c)))
  if (threat) {
    const y = two ? rankedReplies(pack, act(after, threat.c))[0] : null
    respond(y ? [threat.c, y.c] : [threat.c], true)
  }
  return out
}

export type Query = { series: SeriesState; field: Field; line: Line; options: Window[]; intent: Intent; us: string; selected: boolean }
export function compare(pack: Pack, q: Query) {
  const { field, line, series, options, intent, us } = q
  const checks = options.map(w => review(pack, series, field, line, w, intent.avoidInto))
  // Also examine other full fives that meet at least as many requests, without loosening a limit.
  if (!q.selected) for (const r of options[0].roles) {
    const next = solve(field, [line.best[r]!], {}, line.best)
    if (!next.count || next.missed.length > line.missed.length) continue
    const w = optionsFor(series, us, field, next, intent)[0]
    if (w && !checks.some(row => row.window.picks.join() === w.picks.join())) checks.push(review(pack, series, field, next, w, intent.avoidInto))
  }
  const ordered = [...checks].sort((a, b) => (b.refuge ?? 0) - (a.refuge ?? 0) || a.lost - b.lost || a.misses - b.misses ||
    a.changes - b.changes || b.window.priority - a.window.priority)
  return { primary: checks[0], strongest: ordered[0], count: checks.length }
}
