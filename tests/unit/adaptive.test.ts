import { readFileSync } from 'node:fs'
import { beforeAll, expect, it, vi } from 'vitest'
import { augment } from '../../src/core/library'
import { Drafts } from '../../src/core/drafts'
import { ROLES, type Pack, type Role } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { act, current, fromShowcase, nextTurn, otherTeam, picksOf, unavailable } from '../../src/core/series'
import { partnersBefore, type Partners } from '../../src/core/partners'
import { diagnosis, fieldFor, fightCall, initialIntent, jobs, solve, type Field, type Intent } from '../../src/core/lineup'
import { compare, forecastWindow, optionsFor, review, safeBans } from '../../src/core/turns'
import { blank, fits, interpret, WISH, type Wish } from '../../src/core/checkin'
import { encode, readInvite, readReply, token } from '../../src/core/invite'
import type { Want } from '../../src/core/advice'
import { liveOption } from '../../src/core/liveAdvice'
import { inputsFor } from '../../src/core/board'

const pack = augment(JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack, [], {}, 2)
const us = '47351'
let data: Partners
let drafts: Drafts
const start = fromShowcase(pack, 2, 7)
beforeAll(async () => {
  drafts = await Drafts.read(readFileSync('public/data/drafts.bin'))
  data = partnersBefore(drafts, pack.asOf)!
})
const field = (changes: Partial<Intent> = {}, series = start) => fieldFor(pack, series, us, [], PLANS, { ...initialIntent(), ...changes }, data)

it('counts duo picks by actual role with no same-day games, and shrinks toward independence', () => {
  expect(data).toBe(partnersBefore(drafts, pack.asOf))
  expect(partnersBefore(null, pack.asOf)).toBeNull()
  expect(partnersBefore(drafts, '2025-01-11')!.total).toBe(0)
  expect(data.pair('bottom', 'Yunara', 'Lulu')).toMatchObject({ games: 715, left: 2547 })
  expect(data.pair('bottom', 'Kalista', 'Renata Glasc')).toMatchObject({ games: 210, left: 351 })
  expect(data.pair('bottom', 'Kalista', 'Renata Glasc')!.lift).toBeGreaterThan(1)
  expect(data.pair('bottom', '?', '?')).toBeNull()
  expect(data.matchup('bot', 'Yunara', '?')).toBeNull()
  const b = drafts.before(pack.asOf)
  let n = 0
  for (let g = 0; g < b; g++) {
    if (drafts.columns.day[g] < drafts.dayNumber(pack.asOf) - 365) continue
    for (const team of ['blue', 'red'] as const) {
      const row = drafts.byRole(g, team)
      if (drafts.champions[row[3]] === 'Kalista' && drafts.champions[row[4]] === 'Renata Glasc') n++
    }
  }
  expect(n).toBe(210)
})

// Deliberately different implementation. No grouping, memoization or bit masks.
function exhaustive(f: Field) {
  let count = 0, high = -Infinity
  const names: string[] = []
  const counts = f.plan.requires.map(() => 0)
  const pairScore = new Map([...f.pairs.bottom, ...f.pairs.river].map(p => [p.a + '|' + p.b, p.bonus]))
  const walk = (i: number, score: number) => {
    if (i === 5) {
      if (counts.some((n, k) => n < f.plan.requires[k].count) || f.locks.some(c => !names.includes(c))) return
      count++
      high = Math.max(high, score + (pairScore.get(names[1] + '|' + names[2]) ?? 0) + (pairScore.get(names[3] + '|' + names[4]) ?? 0))
      return
    }
    for (const x of f.lists[ROLES[i]]) {
      if (names.includes(x.c)) continue
      names.push(x.c)
      x.tasks.forEach((v, k) => { counts[k] += v })
      walk(i + 1, score + x.score)
      names.pop()
      x.tasks.forEach((v, k) => { counts[k] -= v })
    }
  }
  walk(0, 0)
  return { count, high }
}

it('agrees with enumeration across templates, AP, arbitrary flex locks and role wishes', () => {
  for (const through of ['jungle', 'mid-jungle', 'side', 'topside', 'bot', 'dual', 'open'] as const) {
    for (const style of ['split', 'protect', 'pick', 'engage', 'poke', 'early', 'open'] as const) {
      const f = field({ through, style, ap: style === 'open', checks: { top: { ...blank(), wish: 'tank' } } })
      for (const r of ROLES) f.lists[r] = f.lists[r].slice(0, 5)
      f.lists.mid.push(...f.lists.jungle.slice(0, 1))
      f.lists.support.push(...f.lists.top.slice(0, 2))
      if (through === 'side' || style === 'open') f.locks.push(f.lists.top[1].c)
      const ref = exhaustive(f)
      const result = solve(f)
      expect(result.count).toBe(ref.count)
      expect(result.score).toBeCloseTo(ref.high, 7)
    }
  }
})

it('preserves legal locks through pivots, separates limits and preferences and diagnoses conflicts', () => {
  const f = field()
  const base = solve(f)
  expect(base).toMatchObject({ count: 27979, best: { bot: 'Yunara', support: 'Lulu' } })
  expect(jobs(f, 'bot', 'Yunara')).toContain('Carry')
  const tank = field({ checks: { top: { ...blank(), wish: 'tank' } } })
  expect(solve(tank).count).toBe(base.count)
  expect(solve(tank).best.top).not.toBe(base.best.top)
  const veto = field({ checks: { top: { ...blank(), melee: true, veto: base.best.top! } } })
  expect(solve(veto).count).toBeLessThan(base.count)
  expect(solve(veto).best.top).not.toBe(base.best.top)
  expect(solve(f, [], { bot: 'Kalista', support: 'Renata Glasc' }).count).toBeGreaterThan(0)
  expect(solve(f, ['Yunara']).best.bot).not.toBe('Yunara')
  const locked = ['Yunara', 'Lulu'].reduce(act, start)
  const pivot = field({ through: 'mid-jungle' }, locked)
  expect(solve(pivot).best).toMatchObject({ bot: 'Yunara', support: 'Lulu' })
  const conflict = field({ checks: { bot: { ...blank(), veto: 'Yunara' } } }, locked)
  expect(solve(conflict).count).toBe(0)
  expect(diagnosis(conflict)).toContain('Yunara')
  expect(diagnosis(field({ pins: { mid: 'unavailable' } }))).toContain('mid')
  expect(diagnosis(field({ pins: { support: 'Bard' }, style: 'pick', through: 'jungle' }))).toBeTruthy()
  const copy = field({ style: 'open', through: 'open' })
  copy.lists.bot = copy.lists.support = [copy.lists.bot[0]]
  expect(diagnosis(copy)).toContain('distinct')
  expect(inputsFor(pack, locked, us, 0, [{ kind: 'only', champions: ['X'], role: 'top', text: '' }])).toEqual(inputsFor(pack, locked, us, 0))
})

it('makes reply sequences legal and rechecks every proposed window after each turn', () => {
  const intent = initialIntent(), f = field(), line = solve(f)
  const options = optionsFor(start, us, f, line, intent)
  expect(options).toHaveLength(10)
  expect(options[0].picks).toEqual(['Yunara', 'Lulu'])
  expect(optionsFor(start, us, f, line, { ...intent, hold: 'bot' })[0].roles).not.toContain('bot')
  const test = compare(pack, { field: f, series: start, intent, options, line, us, selected: false })
  expect(test.count).toBeGreaterThanOrEqual(10)
  for (const branch of test.primary.branches) {
    const after = [...options[0].picks, ...branch.actions].reduce(act, start)
    expect(current(after).actions.length).toBe(11)
    expect(nextTurn(after)?.team).toBe(us)
    const field2 = field({}, after)
    const base = solve(field2)
    if (base.count) {
      const w = optionsFor(after, us, field2, base, intent)[0]
      expect(w.picks.length).toBe(1)
      expect(review(pack, after, field2, base, w).refuge).toBeGreaterThan(0)
    }
  }
})

it('conditions a staff matchup limit on the projected opposing role', () => {
  const f = field()
  expect(f.enemy.jungle).toBe('Jarvan IV')
  const own = solve(f).best.jungle!
  const avoidInto = { jungle: { own, enemy: 'Jarvan IV' } }
  const next = field({ avoidInto })
  expect(next.lists.jungle.some(x => x.c === own)).toBe(false)
  expect(solve(next).best.jungle).not.toBe(own)
  const earlier = field({ avoidInto }, fromShowcase(pack, 2, 6))
  expect(earlier.lists.jungle.some(x => x.c === own)).toBe(true)
})

it('can play to completion from a fresh draft without a single unlawful action', () => {
  let s = fromShowcase(pack, 1, 0)
  const intent: Intent = { ...initialIntent(), through: 'open', style: 'open' }
  while (nextTurn(s)) {
    const f = field(intent, s)
    const base = solve(f)
    const turn = nextTurn(s)!
    if (!base.count) throw new Error(diagnosis(f))
    expect(picksOf(current(s), us).every(c => Object.values(base.best).includes(c))).toBe(true)
    if (turn.team === otherTeam(s, us)) s = act(s, forecastWindow(pack, s)[0].c)
    else if (turn.kind === 'ban') {
      const bans = safeBans(pack, s, us, f, base)
      expect(bans.every(b => solve(f, [b.c]).count > 0)).toBe(true)
      s = act(s, bans[0].c)
    } else {
      const w = optionsFor(s, us, f, base, intent)[0]
      expect(w.picks.every(c => !unavailable(s).has(c))).toBe(true)
      expect(w.picks.every(c => Object.values(base.best).includes(c))).toBe(true)
      review(pack, s, f, base, w)
      s = w.picks.reduce(act, s)
    }
  }
  expect(current(s).actions.length).toBe(20)
  expect(forecastWindow(pack, s)).toEqual([])
})

it('parses only explicit local preferences and never treats fatigue as a ban', () => {
  const parse = (s: string) => interpret(s, ['Gwen', 'Aurora', 'Gnar'])
  expect(parse('I don’t feel like playing ranged champions').patch).toEqual({ wish: 'melee' })
  expect(parse('no ranged').patch).toEqual({ melee: true })
  expect(parse('I feel tired').patch).toEqual({})
  expect(parse('tank matchup').hint).toContain('face')
  expect(parse('face a tank').patch.wish).toBe('face')
  expect(parse('I’m sharp, I can carry').patch.wish).toBe('carry')
  expect(parse('tank and pick late').patch).toEqual({ wish: 'tank', late: true })
  expect(parse('avoid Gnar, no Gwen, Aurora').patch).toMatchObject({ avoid: 'Gnar', veto: 'Gwen', stars: ['Aurora'] })
  expect(parse("I don't want to play Gnar, I can carry on Gwen").patch).toEqual({ avoid: 'Gnar', wish: 'carry', stars: ['Gwen'] })
  expect(parse("I don't like melee champs today").patch).toEqual({ wish: 'ranged' })
  expect(parse("I'm tired, no ranged, I'd like a tank").patch).toEqual({ melee: true, wish: 'tank' })
  expect(parse("I don't want to pick late").patch.late).toBe(false)
  expect(parse('No Gnar or Aurora')).toEqual({ patch: {}, hint: expect.stringContaining('No exclusion applied') })
  expect(parse("I can't play Gwen, don't give me Gnar").patch).toEqual({ veto: 'Gwen', avoid: 'Gnar' })
  expect(parse('I want a tank, not Gnar').patch).toEqual({ wish: 'tank', avoid: 'Gnar' })
  expect(parse("I'd prefer Gwen over Gnar").patch).toEqual({ stars: ['Gwen'], avoid: 'Gnar' })
  for (const [phrase, wish] of [['weak side', 'weak'], ['engage', 'engage'], ['comfort', 'comfort'], ['ranged', 'ranged']]) expect(parse(phrase).patch.wish).toBe(wish)
  expect(parse('xyz').hint).toBeTruthy()
  for (const wish of Object.keys(WISH)) expect(typeof fits(wish as Wish, 'top' as Role, 'Gwen', 5, 6, 'Gnar')).toBe('boolean')
})

it('validates expiring role-specific links and drops extraneous text', () => {
  vi.useFakeTimers({ now: 10000 })
  const invite = { token: 'a'.repeat(40), game: 2, role: 'top' as const, pool: ['Gnar'], name: 'Éric', live: false, expires: 20000 }
  expect(readInvite(encode(invite))).toEqual(invite)
  expect(readInvite('abc')).toBeNull()
  expect(readInvite(encode({ ...invite, expires: 0 }))).toBeNull()
  const reply = (patch: object) => encode({ token: invite.token, version: 1, check: { ...blank(), ...patch } })
  expect(readReply(reply({ raw: 'private' }), invite)?.check).toEqual(blank())
  expect(readReply(reply({ veto: 'absent' }), invite)).toBeNull()
  expect(readReply(reply({ stars: ['Gwen'] }), invite)).toBeNull()
  expect(readReply(reply({ wish: 'constructor' }), invite)).toBeNull()
  expect(readReply(reply({}), { ...invite, token: 'b'.repeat(40) })).toBeNull()
  expect(token()).toMatch(/^[a-f0-9]{40}$/)
  expect(readReply('a'.repeat(12001), invite)).toBeNull()
  vi.useRealTimers()
})

it('keeps opponent demand visible without advising a banned action, a vetoed pick or a broken five', () => {
  const wants: Want = { champion: 'Yunara', takeable: true, theirs: null, ours: { player: 'Zven', role: 'bot', games: 12, wins: null },
    thisGame: 0.1, restOfSeries: 0.2, ourLater: 0.1 }
  const slots = { bans: [1], picks: [7] }
  const project = (f: Field) => ({ field: f, line: solve(f) })
  const pin = project(field({ pins: { bot: 'Yunara' } }))
  expect(liveOption(wants, 'pick', slots, pin).label).toBe('In the five')
  expect(liveOption(wants, 'pick', slots, { ...pin, options: [{ picks: ['Yunara'] }] }).label).toBe('Next pick')
  expect(liveOption(wants, 'ban', slots, pin)).toEqual({ kind: 'take', label: 'Save for slot 7' })
  const veto = project(field({ checks: { bot: { ...blank(), veto: 'Yunara' } } }))
  expect(liveOption(wants, 'pick', { bans: [], picks: [7] }, veto).kind).toBe('expect')
  expect(liveOption(wants, 'ban', slots, veto).kind).toBe('ban')
  expect(liveOption(wants, 'ban', slots, { ...veto, skipped: ['Yunara'] }).kind).toBe('watch')
  expect(liveOption(wants, 'pick', slots, project(field({ pins: { top: 'Yunara' } }))).label).toBe('Resolve plan first')
  expect(liveOption(wants, null, { bans: [], picks: [] }, pin).label).toBe('No action left')
  expect(interpret('I can carry', ['', 'Gwen']).patch.stars).toBeUndefined()
})

it('uses separate champions to hold mid and push a side lane for both Split push controls', () => {
  const pools = structuredClone(pack.plans!.pools[us])
  const five = { top: 'Renekton', jungle: 'Vi', mid: 'Gwen', bot: 'Yunara', support: 'Nautilus' }
  for (const r of ROLES) pools[r]!.pool = [[five[r], 5, 0]]
  const edited = { ...pack, plans: { ...pack.plans!, pools: { ...pack.plans!.pools, [us]: pools } } }
  const split = (custom: string) => fieldFor(edited, start, us, [], PLANS,
    { ...initialIntent(), through: 'open', style: custom ? 'open' : 'split', custom }, data)
  for (const custom of ['', 'split']) {
    const f = split(custom)
    expect(jobs(f, 'mid', 'Gwen')).toEqual(['Side lane', 'Hold mid'])
    expect(solve(f).count).toBe(0)
  }
  pools.support!.pool.push(['Lulu', 4, 0])
  for (const custom of ['', 'split']) {
    const f = split(custom)
    const line = solve(f)
    expect(line).toMatchObject({ count: 1, best: { mid: 'Gwen', support: 'Lulu' } })
    expect(fightCall(f, line)).toBe('Send Gwen to the side lane. Keep Lulu with the four to hold mid.')
  }
})

it('calls the selected fight pattern using champions in the projected lineup', () => {
  for (const style of ['engage', 'protect', 'split', 'early', 'poke', 'pick'] as const) {
    const f = field({ through: 'open', style })
    const line = solve(f)
    const call = fightCall(f, line)
    expect(line.count).toBeGreaterThan(0)
    expect(call).not.toContain('undefined')
    expect(Object.values(line.best).some(c => call.includes(c))).toBe(true)
  }
  const closed = field({ pins: { mid: 'unavailable' } })
  expect(fightCall(closed, solve(closed))).toBe('')
})
