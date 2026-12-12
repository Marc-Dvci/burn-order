import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import { banCall, planCall, runsDryFirst } from '../../src/core/call'
import { burnOrder, deepestFirst, depth, suggestAny, withOurBans } from '../../src/core/burn'
import { augment, PROVEN, provenPool } from '../../src/core/library'
import { bestBans } from '../../src/core/openers'
import { outlookOf } from '../../src/core/outlook'
import type { Pack, PoolRow } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import { dryPlayer, playersOver } from '../../src/core/players'
import { act, burned, fromShowcase } from '../../src/core/series'

const base = packJson as unknown as Pack
const pack = augment(base, [], {}, PROVEN)
const show = pack.showcase!
const c9 = show.teams.find(t => show.names[t] === 'Cloud9 Kia')!
const fly = show.teams.find(t => show.names[t] === 'FlyQuest')!
const short = (id: string) => PLANS.find(p => p.id === id)!.short
const row = (game: number, team: string, role: string) => playersOver(pack, fromShowcase(pack, game, 0), team).find(r => r.role === role)!

describe('whose pool runs dry, on Cloud9 Kia vs FlyQuest', () => {
  it("counts Cryogen's proven champions down through the series: 8, 7, 5, 3, 1", () => {
    expect(row(5, fly, 'support').games.map(g => g.left.length)).toEqual([8, 7, 5, 3, 1])
  })

  it('names the three supports Cryogen has left before Game 4, with the games that burned the others', () => {
    const cryogen = row(4, fly, 'support')
    expect(cryogen.games[3].left.map(c => c.champion)).toEqual(['Karma', 'Alistar', 'Neeko'])
    expect(cryogen.gone).toContainEqual({ champion: 'Nami', game: 1 })
    expect(cryogen.gone.length + cryogen.games[3].left.length).toBe(cryogen.proven.length)
  })

  it('never counts a burned, banned or taken champion, nor one with a single stage game', () => {
    for (let game = 1; game <= 5; game++) {
      const series = fromShowcase(pack, game, 6)
      const gone = new Set([...burned(series).keys(), ...series.games[game - 1].actions.map(a => a.champion)])
      for (const team of show.teams) for (const r of playersOver(pack, series, team)) {
        for (const c of r.games[game - 1].left) { expect(gone.has(c.champion)).toBe(false); expect(c.stage).toBeGreaterThanOrEqual(PROVEN) }
      }
    }
  })

  it('shows a player who has picked as picked, with nothing left to ban', () => {
    let series = fromShowcase(pack, 4, 6)
    series = act(series, 'Karma')
    const vulcan = playersOver(pack, series, c9).find(r => r.role === 'support')!
    expect(vulcan.games[3]).toMatchObject({ picked: 'Karma', left: [] })
  })

  it("counts a champion the coach adds, and the coach's limits", () => {
    const series = fromShowcase(pack, 4, 0)
    const more = playersOver(pack, series, fly, [{ kind: 'add', role: 'support', champions: ['Blitzcrank'], text: '' }])
    expect(more.find(r => r.role === 'support')!.games[3].left.map(c => c.champion)).toContain('Blitzcrank')
    const less = playersOver(pack, series, fly, [{ kind: 'not', role: 'support', champions: ['Karma'], text: '' }])
    expect(less.find(r => r.role === 'support')!.games[3].left).toHaveLength(2)
  })
})

describe('the player one ban phase can finish', () => {
  const at = (game: number, bans: number) => dryPlayer(playersOver(pack, fromShowcase(pack, game, 0), fly), game, bans)

  it('is Cryogen before Game 4, and only with the bans to cover all three', () => {
    expect(at(4, 5)).toMatchObject({ name: 'Cryogen', role: 'support' })
    expect(at(4, 3)!.champions).toHaveLength(3)
    expect(at(4, 2)).toBeNull()
    expect(at(3, 5)).toBeNull()
  })

  it('ignores a player with little stage history, by the rule the study measured', () => {
    const rows = playersOver(pack, fromShowcase(pack, 4, 0), fly)
    expect(rows.find(r => r.role === 'support')!.established).toBe(true)
    expect(dryPlayer(rows.map(r => (r.role === 'support' ? { ...r, established: false } : r)), 4, 5)).toBeNull()
    const withPool = (pool: PoolRow[]) => {
      const pools = { ...pack.plans!.pools, [fly]: { ...pack.plans!.pools[fly], support: { ...pack.plans!.pools[fly].support!, pool } } }
      return playersOver({ ...pack, plans: { ...pack.plans!, pools } }, fromShowcase(pack, 4, 0), fly).find(r => r.role === 'support')!.established
    }
    const real = pack.plans!.pools[fly].support!.pool
    // four champions with two games or more is not enough, whatever the total
    expect(withPool(real.filter(([, n]) => n >= 2).slice(0, 4).map(([c]) => [c, 9, 0]))).toBe(false)
    // five champions with two games each is ten stage games: under the study's fifteen
    expect(withPool(real.slice(0, 5).map(([c]) => [c, 2, 0]))).toBe(false)
    expect(withPool(real.slice(0, 5).map(([c]) => [c, 3, 0]))).toBe(true)
    // a team the coach typed in has no stage counts: five champions in the pool are enough
    expect(withPool(real.slice(0, 5).map(([c]) => [c, 0, 0]))).toBe(true)
    expect(withPool(real.slice(0, 4).map(([c]) => [c, 0, 0]))).toBe(false)
  })
})

describe('proven pools', () => {
  it('keep the whole pool of a player with fewer than three proven champions', () => {
    expect(provenPool([['A', 5, 0], ['B', 2, 0], ['C', 1, 0]], 2)).toHaveLength(3)
    expect(provenPool([['A', 5, 0], ['B', 2, 0], ['C', 2, 0], ['D', 1, 9]], 2).map(([c]) => c)).toEqual(['A', 'B', 'C'])
  })

  it('leave the pack alone at one stage game, and a typed team alone at any', () => {
    expect(augment(base, [], {}, 1)).toBe(base)
    const team = { id: 'my:a', name: 'A', league: '', region: '', games: 0, last: '', custom: true as const, players: { top: { name: 'x', games: 0, pool: [['Gnar', 0], ['Jax', 0], ['Sion', 0], ['Gwen', 0]] as [string, number][] } } }
    expect(augment(base, [team], {}, 3).plans!.pools['my:a'].top!.pool).toHaveLength(4)
  })

  it('count a single-game champion again once the coach adds it', () => {
    const pool = (p: Pack) => p.plans!.pools[fly].support!.pool.map(([c]) => c)
    expect(pool(pack)).not.toContain('Rell')
    expect(pool(augment(base, [], { [fly]: { support: { add: ['Rell'] } } }, PROVEN))).toContain('Rell')
  })
})

describe('the call', () => {
  const against = (game: number) => {
    const series = fromShowcase(pack, game, 0)
    const rows = playersOver(pack, series, fly)
    const dry = dryPlayer(rows, game, 3)
    const best = bestBans(pack, series, fly, 3)
    return banCall({ other: 'FlyQuest', game, rows, dry, best, typicalLeft: game === 1 ? { 5: { support: 3, top: 4 } } : undefined, short })!
  }

  it('before Game 4, bans the last three supports and says what that leaves', () => {
    expect(against(4)).toEqual({
      headline: 'Ban Karma, Alistar and Neeko.',
      reason: 'They are the last three proven champions Cryogen has: no FlyQuest plan keeps a proven draft.',
      champions: ['Karma', 'Alistar', 'Neeko'],
    })
    expect(against(5).headline).toBe('Ban Alistar.')
  })

  it('before Game 1, names the player who runs dry first and by which game', () => {
    expect(against(1).reason).toContain('Cryogen runs dry first: 8 proven champions today, usually three by Game 5.')
    expect(runsDryFirst(playersOver(pack, fromShowcase(pack, 1, 0), fly), { 5: { support: 9 } }, 1)).toBeNull()
  })

  it('against a deep team, says what share of a plan the bans take and who is thinnest later', () => {
    const series = fromShowcase(pack, 1, 0)
    const rows = playersOver(pack, series, fly).map(r => ({ ...r, games: r.games.map(g => ({ ...g, left: [...g.left, ...g.left] })) }))
    const best = { champions: ['Olaf', 'Ambessa', 'Jayce'], score: { depth: 0.5, drafts: 0.2 }, effects: [{ plan: 'topside', weight: 0.46, before: 6, after: 5, drafts: 0.45 }, { plan: 'poke', weight: 0.2, before: 6, after: 6, drafts: 0.3 }] }
    const call = banCall({ other: 'FlyQuest', game: 1, rows, dry: null, best, typicalLeft: { 5: { top: 11, jungle: 9, mid: 11, bot: 8, support: 9 } }, short })!
    expect(call.headline).toBe('Ban Olaf, Ambessa and Jayce.')
    expect(call.reason).toBe('Takes 45% of the drafts of the topside plan. Their thinnest player by Game 5 is usually Massu, with eight proven champions left.')
  })

  it('says which plan to play, which to keep and what spending the best first would leave', () => {
    const series = fromShowcase(pack, 1, 0)
    const steps = burnOrder(pack, series, c9, { 1: 'poke', 2: 'protect', 3: 'early', 4: 'pick', 5: 'engage' })
    const call = planCall(steps, 'FlyQuest', [{ game: 1, plan: 'engage', depth: 6 }, { game: 5, plan: 'split', depth: 1 }])
    expect(call.headline).toBe('Play the poke plan.')
    expect(call.reason).toContain('Keep the engage plan for Game 5.')
    expect(call.reason).toContain('Spending your deepest plan first would leave Game 5 one ban from closing.')
    expect(call.champions).toHaveLength(5)
  })

  it('warns about the player of ours who runs dry first', () => {
    const series = fromShowcase(pack, 1, 0)
    const rows = playersOver(pack, series, fly)
    const risk = runsDryFirst(rows, { 2: { support: 6 }, 4: { support: 4 }, 5: { support: 3 } }, 0)!
    expect([risk.row.name, risk.game, risk.left]).toEqual(['Cryogen', 5, 3])
    const call = planCall(burnOrder(pack, series, fly, { 1: 'engage' }), 'Cloud9 Kia', [], { name: 'Cryogen', game: 5, left: 3 })
    expect(call.reason).toContain('Cryogen runs dry first on your side: usually three proven champions left by Game 5.')
  })

  it('asks for an order when nothing is filed, and names the games still missing one', () => {
    const series = fromShowcase(pack, 4, 0)
    expect(planCall(burnOrder(pack, series, c9, {}), 'FlyQuest').headline).toBe('No plan filed yet.')
    const call = planCall(burnOrder(pack, series, c9, { 5: 'engage' }), 'FlyQuest')
    expect(call.headline).toBe('Keep the engage plan for Game 5.')
    expect(call.reason).toContain('Game 4 has no plan yet.')
  })
})

describe('our own bans of the game at hand', () => {
  it('leave our draft for that game only: the plan is drafted without them and later games keep them', () => {
    const series = fromShowcase(pack, 4, 0)
    const bans = ['Karma', 'Alistar', 'Neeko']
    const free = burnOrder(pack, series, c9, { 4: 'engage', 5: 'engage' })
    expect(Object.values(free[0].cell!.best)).toContain('Alistar')
    const steps = burnOrder(pack, series, c9, { 4: 'engage', 5: 'engage' }, [], PLANS, { theirBurns: withOurBans({}, 4, bans) })
    for (const c of bans) expect(Object.values(steps[0].cell!.best)).not.toContain(c)
    expect(Object.values(steps[1].cell!.best)).toContain('Alistar')
  })

  it('join the other team’s likely burns without repeating one', () => {
    expect(withOurBans({ 4: ['Karma'], 5: ['Jax'] }, 4, ['Karma', 'Neeko'])).toEqual({ 4: ['Karma', 'Neeko'], 5: ['Jax'] })
    const burns = { 5: ['Jax'] }
    expect(withOurBans(burns, 4, [])).toBe(burns)
  })
})

describe('playing the deepest plan first', () => {
  it('files a different plan each game, each the deepest left at that point', () => {
    const series = fromShowcase(pack, 1, 0)
    const greedy = deepestFirst(pack, series, c9)
    expect(greedy.map(g => g.game)).toEqual([1, 2, 3, 4, 5])
    expect(new Set(greedy.map(g => g.plan)).size).toBe(5)
    const first = burnOrder(pack, series, c9, { 1: greedy[0].plan })[0]
    expect(depth(first.cell)).toBe(greedy[0].depth)
    for (const plan of PLANS) expect(depth(burnOrder(pack, series, c9, { 1: plan.id })[0].cell)).toBeLessThanOrEqual(greedy[0].depth)
  })

  it('still files what it can when thin pools leave no full order', async () => {
    const thin = structuredClone(pack)
    for (const role of Object.values(thin.plans!.pools[c9])) role!.pool = role!.pool.slice(0, 3)
    const order = await suggestAny(thin, fromShowcase(thin, 1, 0), c9, [], PLANS, { distinct: true })
    expect(Object.keys(order).length).toBeGreaterThan(0)
    expect(Object.keys(order).length).toBeLessThan(5)
  })
})

it("the simulation expects Cryogen down to three proven champions by Game 5 before Game 1 is played", () => {
  expect(outlookOf(pack, fromShowcase(pack, 1, 0)).typicalLeft![fly][5].support).toBe(3)
})
