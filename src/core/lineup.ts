import { assignRoles, poolsOf } from './board'
import { buildOf } from './builds'
import { blank, fits, type CheckIn } from './checkin'
import { applyConstraints, type Constraint } from './constraints'
import { ROLES, type Pack, type Role } from './pack'
import { passes, PLANS, type Plan, type Requirement } from './plans'
import { PAIRS, type Matchup, type Pair, type PairId, type Partners } from './partners'
import { current, otherTeam, picksOf, unavailable, type SeriesState } from './series'

export const THROUGH = {
  bot: 'Bot carry', 'mid-jungle': 'Mid + jungle', topside: 'Top pressure', side: 'Scaling top',
  jungle: 'Jungle carry', dual: 'Two carries', open: 'Any lane',
}
export const STYLE = {
  protect: 'Front to back', engage: 'Hard engage', pick: 'Catch', poke: 'Poke & siege',
  split: 'Split push', early: 'Early skirmish', open: 'Any style',
}
export type Five<T = string> = Partial<Record<Role, T>>
export type Intent = {
  through: keyof typeof THROUGH
  style: keyof typeof STYLE
  custom: string
  ap: boolean
  checks: Five<CheckIn>
  pins: Five
  avoidInto: Five<{ own: string; enemy: string }>
  hold: Role | ''
  fallback: keyof typeof STYLE | ''
  instruction: string
}
export const initialIntent = (): Intent => ({
  through: 'bot', style: 'protect', custom: '', ap: false, checks: {}, pins: {}, avoidInto: {}, hold: '', fallback: 'engage', instruction: '',
})
export function gamePlan(i: Intent, plans: Plan[]) {
  const builtIn = (id: string) => PLANS.find(p => p.id === id)?.requires ?? []
  const damage = (roles: Role[], count: number, label: string): Requirement => ({
    id: 'carry', label, roles, count, evidence: 'soloq', test: { trait: 'damage', min: 65 },
  })
  const axis = i.through === 'bot' ? [{ ...damage(['bot'], 1, 'High damage marksman'), test: { all: [{ tag: ['marksman'] }, { trait: 'damage', min: 65 }] } }]
    : i.through === 'jungle' ? [damage(['jungle'], 1, 'Jungle damage')]
    : i.through === 'dual' ? [damage(['top', 'jungle', 'mid', 'bot'], 2, 'Two high damage threats')]
    : i.through === 'side' ? [damage(['top'], 1, 'Top damage without a lane requirement')]
    : builtIn(i.through)
  const custom = plans.find(p => p.id === i.custom)
  const pattern = custom?.requires ?? (i.style === 'protect' ? builtIn('protect').slice(1) : builtIn(i.style))
  const requires: Requirement[] = [...axis, ...pattern]
  if (i.ap) requires.push({ id: 'build-ap', label: 'At least one AP build', count: 1, roles: [...ROLES], test: { tag: [] }, evidence: 'soloq' })
  // Both jobs individually, plus at least two distinct providers of their union.
  if ((custom?.id ?? i.style) === 'split') requires.push({ id: 'distinct', label: 'Separate side lane and waveclear', roles: [...ROLES], count: 2, test: { tag: [] }, evidence: 'tag' })
  return { name: THROUGH[i.through] + ' · ' + (custom?.name ?? STYLE[i.style]), requires }
}

export const JOB: Record<string, string> = {
  'roaming-mid': 'Roam', 'early-jungler': 'Fight early', 'carry-top': 'Pressure', 'damage-top': 'Damage',
  'peel-support': 'Peel', frontline: 'Frontline', engagers: 'Engage', 'roaming-support': 'Roam',
  'catch-tool': 'Catch', finisher: 'Follow up', 'side-laner': 'Side lane', 'hold-four': 'Hold mid',
  pokers: 'Poke', 'early-spikes': 'Early spike', carry: 'Carry', 'build-ap': 'AP',
}
export type Option = {
  c: string; stage: number; score: number; met: boolean; tasks: number[]; matchup: Matchup | null
}
export type Field = {
  plan: ReturnType<typeof gamePlan>
  lists: Record<Role, Option[]>
  pools: Record<Role, string[]>
  locks: string[]
  enemy: Five
  pairs: Record<PairId, Pair[]>
}
export function fieldFor(pack: Pack, series: SeriesState, us: string, constraints: Constraint[], plans: Plan[], intent: Intent, data: Partners | null): Field {
  const plan = gamePlan(intent, plans)
  const them = otherTeam(series, us)
  const enemy = assignRoles(picksOf(current(series), them), poolsOf(pack, them), pack.priors)
  const pools = poolsOf(pack, us)
  const gone = unavailable(series)
  const locks = picksOf(current(series), us)
  const lists = {} as Field['lists'], available = {} as Field['pools']
  for (const role of ROLES) {
    const row = pools[role] ?? []
    const stage = new Map(row.map(e => [e.champion, e.stage]))
    const check = intent.checks[role] ?? blank()
    const rule = intent.avoidInto[role]
    const pool = applyConstraints(row, role, series.games.length, constraints)
      .filter(c => !gone.has(c) || locks.includes(c))
    available[role] = pool
    const high = Math.max(0, ...pool.map(c => stage.get(c) ?? 0))
    lists[role] = pool.filter(c => c !== check.veto && !(rule && rule.own === c && rule.enemy === enemy[role]) &&
      (!check.melee || passes({ tag: ['melee'] }, c, role)) &&
      (!intent.pins[role] || intent.pins[role] === c)).map(c => {
      const n = stage.get(c) ?? 0
      const matchup = enemy[role] ? data?.matchup(role, c, enemy[role]) ?? null : null
      const liked = fits(check.wish, role, c, n, high, enemy[role])
      const favorite = check.stars.includes(c)
      const met = liked && (!check.stars.length || favorite) && check.avoid !== c
      const matches = (req: Requirement) => req.roles.includes(role) && passes(req.test, c, role)
      const tasks = plan.requires.map(req => Number(req.id === 'build-ap' ? buildOf(c, role) === 'ap'
        : req.id === 'distinct' ? plan.requires.some(q => ['side-laner', 'hold-four'].includes(q.id) && matches(q)) : matches(req)))
      // A fulfilled check-in outranks comfort and partner bonuses. A veto already removed the option.
      const score = (met ? 256 : 0) + (favorite ? 10 : 0) + (liked ? 8 : 0) - (check.avoid === c ? 18 : 0)
        + Math.min(5, Math.log1p(n)) + (matchup?.bonus ?? 0)
      return { c, stage: n, score, met, tasks, matchup }
    })
  }
  const pairs: Field['pairs'] = { bottom: [], river: [] }
  if (data) for (const id of ['bottom', 'river'] as const) {
    const [a, b] = PAIRS[id]
    for (const x of lists[a]) for (const y of lists[b]) {
      const pair = data.pair(id, x.c, y.c)
      if (pair) pairs[id].push(pair)
    }
    pairs[id].sort((a, b) => b.bonus - a.bonus || b.games - a.games)
  }
  return { plan, lists, pools: available, locks, enemy, pairs }
}

export type Line = { count: number; score: number; best: Five; missed: Role[] }
type Group = { n: number; score: number; best: string[]; used: string[]; locks: number; jobs: number[] }
const empty = (): Line => ({ count: 0, score: -Infinity, best: {}, missed: [] })

// Factor the search into top, jungle + mid, bot + support. Within each group, interchangeable
// partial drafts have identical capped job counts, outstanding flex conflicts and lock coverage.
// Keep their exact multiplicity but only the best scoring witness. Pair terms stay inside a group.
export function solve(field: Field, taken: readonly string[] = [], fixed: Five = {}, reference: Five = {}, locks = field.locks): Line {
  const { lists, plan, pairs } = field
  const rows = ROLES.map(r => lists[r].filter(o => !taken.includes(o.c) && (!fixed[r] || fixed[r] === o.c)))
  if (rows.some(row => !row.length) || locks.some(c => !rows.some(row => row.some(o => o.c === c)))) return empty()
  const need = plan.requires.map(q => q.count)
  const add = (a: number[], b: number[]) => need.map((n, k) => Math.min(n, a[k] + b[k]))
  const all = (1 << locks.length) - 1
  const bit = (c: string) => locks.includes(c) ? 1 << locks.indexOf(c) : 0
  const price = (o: Option, r: number) => o.score + (reference[ROLES[r]] === o.c ? 0.65 : 0)
  const retain = (map: Map<string, Group>, g: Group) => {
    const key = g.jobs.join(',') + '/' + g.locks + '/' + g.used.join(',')
    const prev = map.get(key)
    if (!prev) map.set(key, g)
    else {
      prev.n += g.n
      if (g.score > prev.score) { prev.score = g.score; prev.best = g.best }
    }
  }
  const tail = new Set(rows.slice(3).flat().map(x => x.c))
  const front = new Set(rows.slice(0, 3).flat().map(x => x.c))
  function duo(i: number, evidence: Pair[], other: Set<string>) {
    const map = new Map<string, Group>()
    const bonus = new Map(evidence.map(p => [p.a + '|' + p.b, p.bonus]))
    for (const x of rows[i]) for (const y of rows[i + 1]) {
      if (x.c === y.c) continue
      const best = [x.c, y.c]
      retain(map, { n: 1, score: price(x, i) + price(y, i + 1) + (bonus.get(x.c + '|' + y.c) ?? 0),
        jobs: add(x.tasks, y.tasks), best, used: best.filter(c => other.has(c)).sort(), locks: bit(x.c) | bit(y.c) })
    }
    return [...map.values()]
  }
  const river = duo(1, pairs.river, new Set([...tail, ...rows[0].map(x => x.c)]))
  const bottom = duo(3, pairs.bottom, front)
  const first = new Map<string, Group>()
  for (const top of rows[0]) for (const g of river) {
    if (g.used.includes(top.c)) continue
    const best = [top.c, ...g.best]
    retain(first, { n: g.n, score: price(top, 0) + g.score, jobs: add(top.tasks, g.jobs),
      best, used: best.filter(c => tail.has(c)).sort(), locks: bit(top.c) | g.locks })
  }
  const result = empty()
  for (const x of first.values()) for (const y of bottom) {
    if ((x.locks | y.locks) !== all || x.used.some(c => y.used.includes(c)) ||
      need.some((n, k) => x.jobs[k] + y.jobs[k] < n)) continue
    result.count += x.n * y.n
    if (x.score + y.score > result.score) {
      result.score = x.score + y.score
      const best = [...x.best, ...y.best]
      result.best = Object.fromEntries(ROLES.map((r, i) => [r, best[i]]))
    }
  }
  if (result.count) result.missed = ROLES.filter(r => !lists[r].find(o => o.c === result.best[r])!.met)
  return result
}

export function jobs(field: Field, role: Role, c: string) {
  const o = field.lists[role].find(x => x.c === c)
  return field.plan.requires.flatMap((q, idx) => q.id !== 'distinct' && o?.tasks[idx] ? [JOB[q.id] ?? q.label] : [])
}

/** Turn the jobs of the selected five into a call the staff can use in game. */
export function fightCall(field: Field, line: Line) {
  if (!line.count) return ''
  const assigned = (id: string) => {
    const index = field.plan.requires.findIndex(q => q.id === id)
    if (index < 0) return []
    return ROLES.flatMap(r => {
      const pick = line.best[r]!
      return field.lists[r].find(o => o.c === pick)?.tasks[index] ? [pick] : []
    })
  }
  const side = assigned('side-laner')
  const hold = assigned('hold-four')
  for (const champion of side) {
    const other = hold.find(c => c !== champion)
    if (other) return 'Send ' + champion + ' to the side lane. Keep ' + other + ' with the four to hold mid.'
  }
  const catchers = assigned('catch-tool')
  const follow = assigned('finisher')
  if (catchers.length && follow.length) return 'Look for a catch with ' + catchers[0] + '. Follow up with ' + follow.join(' or ') + '.'
  const poke = assigned('pokers')
  if (poke.length) return 'Use ' + poke.join(' and ') + ' to poke before committing to the fight.'
  const engage = assigned('engagers')
  if (engage.length) return 'Start with ' + engage[0] + '. Hold ' + engage.slice(1).join(' or ') + ' for the follow-up.'
  const spikes = assigned('early-spikes')
  if (spikes.length) return 'Group ' + spikes.join(', ') + ' for early river fights.'
  const peel = assigned('peel-support')
  const front = assigned('frontline')
  if (peel.length && front.length) return 'Hold the front with ' + front.join(' and ') + '. Keep ' + peel[0] + ' near ' + line.best.bot + ' for peel.'
  if (assigned('roaming-mid').length) return 'Move ' + line.best.mid + ' and ' + line.best.jungle + ' into river after pushing mid.'
  if (assigned('carry-top').length) return 'Cover ' + line.best.top + ' as the top wave pushes out.'
  return ''
}

export function diagnosis(field: Field) {
  const empty = ROLES.filter(r => !field.lists[r].length)
  if (empty.length) return 'No eligible pick for ' + empty.join(', ') + '. Review pins, player limits and pool depth.'
  const missing = field.locks.filter(c => !ROLES.some(r => field.lists[r].some(o => o.c === c)))
  if (missing.length) return missing.join(' + ') + ' locked outside the eligible pool. Review the roster or a conflicting limit.'
  const failed = field.plan.requires.filter((q, k) => q.roles.filter(r => field.lists[r].some(o => o.tasks[k])).length < q.count)
  if (failed.length) return 'Missing job · ' + failed.map(q => q.label).join(' · ')
  // Deletion filter leaves an irreducible set of conflicting jobs, holding every limit fixed.
  let needed = field.plan.requires.map(q => q.count)
  for (let k = 0; k < needed.length; k++) {
    const trial = needed.map((n, i) => k === i ? 0 : n)
    if (!solve({ ...field, plan: { ...field.plan, requires: field.plan.requires.map((q, i) => ({ ...q, count: trial[i] })) } }).count) needed = trial
  }
  const jobs = field.plan.requires.filter((_, k) => needed[k]).map(q => q.label)
  return jobs.length ? 'Your locks and limits rule out “' + jobs.join('” with “') + '”.'
    : 'No five distinct champions cover your locks and limits. Check pins and player pools.'
}
