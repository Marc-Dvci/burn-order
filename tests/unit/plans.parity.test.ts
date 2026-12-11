import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/plans-parity.json'
import type { Role } from '../../src/core/pack'
import { analyse, bansToClose, PLANS, type Candidates, type Comfort } from '../../src/core/plans'

type Case = (typeof fixture.cases)[number]
const planOf = (c: Case) => PLANS.find(p => p.id === c.plan)!

describe('plan engine parity with the Python twin', () => {
  it.each(fixture.cases.map((c, i) => [i, c] as const))('case %i: same open, draft count, best draft and bans to close', (_i, c) => {
    const answer = analyse(planOf(c), c.candidates as unknown as Candidates, undefined, c.comfort as unknown as Comfort)
    expect(answer.open).toBe(c.open)
    expect(answer.drafts).toBe(c.drafts)
    if (c.open) {
      expect(answer.best).toEqual(c.best as unknown as Partial<Record<Role, string>>)
      expect(answer.comfort).toBeCloseTo(c.score as number, 9)
    }
    const closing = bansToClose(planOf(c), c.candidates as unknown as Candidates, undefined, c.locked)
    expect(closing.bans).toBe(c.bans)
    expect(closing.champions).toEqual(c.closing)
  })

  it('covers open and closed plans, flex champions and every bans-to-close value', () => {
    const bans = new Set(fixture.cases.map(c => c.bans))
    expect(fixture.cases.some(c => !c.open)).toBe(true)
    expect(fixture.cases.some(c => c.locked.length)).toBe(true)
    for (const k of [0, 1, 2, 3, null]) expect(bans.has(k)).toBe(true)
  })
})
