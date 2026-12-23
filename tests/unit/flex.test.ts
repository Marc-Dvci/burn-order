import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { boardFor, inputsFor, cellFor, poolsOf, rolesFor } from '../../src/core/board'
import { Drafts } from '../../src/core/drafts'
import { augment } from '../../src/core/library'
import { fieldFor, initialIntent, solve } from '../../src/core/lineup'
import { ROLES, type Pack } from '../../src/core/pack'
import { partnersBefore, type Partners } from '../../src/core/partners'
import { PLANS } from '../../src/core/plans'
import { act, fromShowcase, unavailable, type SeriesState } from '../../src/core/series'
import { optionsFor, review } from '../../src/core/turns'

const pack = augment(JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack, [], {}, 2)
const us = '47351'
const start = fromShowcase(pack, 2, 7), pools = poolsOf(pack, us)
let data: Partners
beforeAll(async () => { data = partnersBefore(await Drafts.read(readFileSync('public/data/drafts.bin')), pack.asOf)! })
const flexed = [...new Set(ROLES.flatMap(r => pools[r]!.map(e => e.champion)))]
  .filter(c => ROLES.filter(r => pools[r]!.some(e => e.champion === c)).length > 1 && !unavailable(start).has(c))

/** What the Draft page says about a full plan with nothing else asked of the draft. */
const fives = (series: SeriesState, custom: string) => solve(fieldFor(pack, series, us, [], PLANS, { ...initialIntent(), through: 'open', style: 'open', custom }, data)).count

describe('a champion that can play two roles', () => {
  it('is one of three in Cloud9’s pools on the opening turn', () => expect(flexed).toHaveLength(3))

  it('never closes a plan on the Plan page that the Draft page can still field', () => {
    let rescued = 0
    for (const c of flexed) {
      const series = act(start, c), board = boardFor(pack, series, us, [], PLANS), natural = inputsFor(pack, series, us, 1)
      PLANS.forEach((plan, i) => {
        const cell = board[i][1], can = fives(series, plan.id) > 0
        expect(cell.open, `${c}, ${plan.id}`).toBe(can)
        if (cell.open && !cellFor(plan, 2, natural).open) rescued++
      })
    }
    // Read in its most natural role only, a flex pick would have closed plans that are open.
    expect(rescued).toBeGreaterThan(0)
  })

  it('is placed only where its player has it, after the natural reading', () => {
    for (const c of flexed) {
      const ways = rolesFor([c], pools, pack.priors)
      expect(ways.length).toBe(ROLES.filter(r => pools[r]!.some(e => e.champion === c)).length)
      for (const w of ways) for (const r of ROLES) if (w[r]) expect(pools[r]!.some(e => e.champion === w[r])).toBe(true)
    }
    expect(rolesFor([], pools, pack.priors)).toEqual([{}])
  })
})

describe('a matchup the coach rules out', () => {
  it('changes our pick as soon as a tested reply brings that enemy, and only then', () => {
    const intent = { ...initialIntent(), through: 'mid-jungle' as const }, field = fieldFor(pack, start, us, [], PLANS, intent, data), line = solve(field)
    const window = optionsFor(start, us, field, line, intent)[0]
    expect([window.picks, line.best.bot]).toEqual([['Pantheon', 'Taliyah'], 'Yunara'])
    const free = review(pack, start, field, line, window)
    const strict = review(pack, start, field, line, window, { bot: { own: 'Yunara', enemy: 'Ezreal' } })
    expect(strict.branches.map(b => b.actions)).toEqual(free.branches.map(b => b.actions))
    const withEzreal = strict.branches.filter(b => b.actions.includes('Ezreal'))
    expect(withEzreal.length).toBeGreaterThan(0)
    for (const b of withEzreal) expect(b.line.best.bot).not.toBe('Yunara')
    strict.branches.forEach((b, i) => { if (!b.actions.includes('Ezreal')) expect(b.line.best).toEqual(free.branches[i].line.best) })
  })
})
