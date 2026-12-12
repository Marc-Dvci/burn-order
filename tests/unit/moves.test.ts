import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { wants } from '../../src/core/advice'
import { cellFor, inputsFor } from '../../src/core/board'
import { depth } from '../../src/core/burn'
import { augment, PROVEN } from '../../src/core/library'
import { bestMoves } from '../../src/core/moves'
import type { Pack } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { act, fromShowcase, nextTurn, unavailable, type SeriesState } from '../../src/core/series'
import { simulate } from '../../src/core/simulate'

const pack = augment(packJson as unknown as Pack, [], {}, PROVEN)
const show = pack.showcase!
const c9 = show.teams.find(t => show.names[t] === 'Cloud9 Kia')!
const fly = show.teams.find(t => show.names[t] === 'FlyQuest')!
const order = { 4: 'engage', 5: 'protect' }
const at = (slot: number, game = 4): [SeriesState, ReturnType<typeof simulate>] => {
  const series = fromShowcase(pack, game, slot)
  return [series, simulate(pack, series, 120, 5)]
}

describe('our best bans', () => {
  const [series, outlook] = at(0)
  const result = bestMoves(pack, series, c9, { outlook, order })!

  it("put Alistar first before Game 4: it closes FlyQuest's pick plan and is one of Cryogen's last three", () => {
    expect(result).toMatchObject({ kind: 'ban', filed: true })
    expect(result.plan!.id).toBe('engage')
    expect(result.moves[0].champion).toBe('Alistar')
    expect(result.moves[0].changes).toContainEqual({ plan: 'pick', before: 1, after: 0 })
  })

  it('say what each ban does to a plan, as the engine counts it', () => {
    for (const move of result.moves) for (const change of move.changes) {
      const inputs = inputsFor(pack, act(series, move.champion), fly, 3)
      expect(depth(cellFor(PLANS.find(p => p.id === change.plan)!, 4, inputs))).toBe(change.after)
      expect(change.after).toBeLessThan(change.before)
    }
  })

  it('carry the calibrated chance the opponent picks the champion, and admit what a ban costs our own plan', () => {
    const all = wants(pack, series, outlook, c9)
    for (const move of result.moves) expect(move.theirs).toBe(all.find(w => w.champion === move.champion)?.thisGame ?? 0)
    const costly = bestMoves(pack, series, c9, { outlook, order, limit: 40 })!.moves.filter(m => m.costsUs)
    expect(costly.length).toBeGreaterThan(0)
    for (const m of costly) expect(depth(cellFor(result.plan!, 4, inputsFor(pack, act(series, m.champion), c9, 3)))).toBe(m.costsUs!.after)
  })
})

describe('our best picks', () => {
  it('are legal, in our pools, and serve the plan filed for the game', () => {
    const [series, outlook] = at(6)
    const result = bestMoves(pack, series, c9, { outlook, order })!
    const gone = unavailable(series)
    const pool = new Set(Object.values(inputsFor(pack, series, c9, 3).candidates).flat())
    expect(result.kind).toBe('pick')
    for (const move of result.moves) {
      expect(gone.has(move.champion)).toBe(false)
      expect(pool.has(move.champion)).toBe(true)
      expect(move.changes[0].after).toBe(depth(cellFor(result.plan!, 4, inputsFor(pack, act(series, move.champion), c9, 3))))
    }
    expect(result.moves[0].fills.length).toBeGreaterThan(0)
  })

  it('turn to the deepest plan still open once the filed one is closed', () => {
    const [series, outlook] = at(17)
    const closed = PLANS.find(p => depth(cellFor(p, 4, inputsFor(pack, series, c9, 3))) === 0)!
    const result = bestMoves(pack, series, c9, { outlook, order: { 4: closed.id } })!
    expect(result.filed).toBe(false)
    expect(result.plan!.id).not.toBe(closed.id)
  })
})

it('has no advice on their turn, on a finished draft or before the simulation answers', () => {
  const [theirs, outlook] = at(1)
  expect(nextTurn(theirs)!.team).toBe(fly)
  expect(bestMoves(pack, theirs, c9, { outlook, order })).toBeNull()
  const [full, done] = at(20)
  expect(bestMoves(pack, full, c9, { outlook: done, order })).toBeNull()
  expect(bestMoves(pack, fromShowcase(pack, 4, 0), c9, { outlook: null, order })).toBeNull()
})
