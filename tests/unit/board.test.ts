import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { assignRoles, bansAgainst, boardFor, inputsFor, poolsOf, story, tier } from '../../src/core/board'
import { parse } from '../../src/core/constraints'
import { ROLES, type Pack } from '../../src/core/pack'
import { isOpen, PLANS } from '../../src/core/plans'
import { act, burned, fromShowcase } from '../../src/core/series'

const pack = packJson as unknown as Pack
const show = pack.showcase!
const c9 = show.teams.find(t => show.names[t] === 'Cloud9 Kia')!
const fly = show.teams.find(t => show.names[t] === 'FlyQuest')!
const row = (id: string) => PLANS.findIndex(p => p.id === id)

describe('plan board on Cloud9 Kia vs FlyQuest, 23 May 2026', () => {
  const game5 = fromShowcase(pack, 5, 0)
  const ours = boardFor(pack, game5, c9)
  const theirs = boardFor(pack, game5, fly)

  it('never offers a champion that Fearless has burned', () => {
    for (let i = 0; i < 5; i++) {
      const gone = burned(game5, Math.min(i, 4))
      for (const team of [c9, fly]) {
        const { candidates } = inputsFor(pack, game5, team, i)
        for (const role of ROLES) for (const c of candidates[role] ?? []) expect(gone.has(c)).toBe(false)
      }
    }
  })

  it("shows Cloud9's split push hanging on Gwen by Game 5", () => {
    const split = ours[row('split')][4]
    expect(split.bans).toBe(1)
    expect(split.closing).toEqual(['Gwen'])
    expect(story(ours, 5, 'FlyQuest')[0]).toBe('Split hangs on Gwen: one FlyQuest ban closes it.')
  })

  it("shows FlyQuest's mid-jungle thinning from more than five bans to two", () => {
    const mj = theirs[row('mid-jungle')]
    expect(mj[0].bans).toBeNull()
    expect(mj[4].bans).toBe(2)
    expect(tier(mj[4])).toBe('thin')
  })

  it('marks the plans the real drafts executed', () => {
    expect(ours[row('split')][1].ran).toBe(true)
    expect(theirs[row('mid-jungle')][1].ran).toBe(true)
  })

  it('closes each plan it says a ban set closes', () => {
    const sets = bansAgainst(pack, game5, fly, 5)
    expect(sets.length).toBeGreaterThan(0)
    const { candidates } = inputsFor(pack, game5, fly, 4)
    for (const set of sets) {
      const left = Object.fromEntries(ROLES.map(r => [r, (candidates[r] ?? []).filter(c => !set.champions.includes(c))]))
      for (const id of set.closes) expect(isOpen(PLANS.find(p => p.id === id)!, left)).toBe(false)
    }
  })

  it('lets a constraint close a plan, and never opens one', () => {
    const { constraints } = parse('top: not Gwen', {}, pack.champions)
    const limited = boardFor(pack, game5, c9, constraints)
    expect(limited[row('split')][4].open).toBe(false)
    limited.forEach((r, p) => r.forEach((cell, g) => {
      if (cell.open) expect(ours[p][g].open).toBe(true)
    }))
  })

  it('fixes our picks in their roles and removes their picks and all bans', () => {
    let s = fromShowcase(pack, 5, 0)
    for (const [, , champion] of show.games[4].draft.slice(0, 8)) s = act(s, champion)
    const inputs = inputsFor(pack, s, c9, 4)
    const ourPicks = s.games[4].actions.filter(a => a.kind === 'pick' && a.team === c9).map(a => a.champion)
    for (const c of ourPicks) expect(Object.values(inputs.candidates).some(list => list?.length === 1 && list[0] === c)).toBe(true)
    for (const a of s.games[4].actions) {
      if (a.kind === 'ban' || a.team !== c9) for (const role of ROLES) expect(inputs.candidates[role]).not.toContain(a.champion)
    }
  })

  it('assigns a pick to the role whose player has it in pool', () => {
    expect(assignRoles(['Gwen'], poolsOf(pack, c9), pack.priors)).toEqual({ top: 'Gwen' })
  })
})
