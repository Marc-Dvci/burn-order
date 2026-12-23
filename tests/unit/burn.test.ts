import { describe, expect, it } from 'vitest'
import packJson from '../../public/data/pack.json'
import evaluation from '../../docs/plan-evaluation.json'
import { inputsFor } from '../../src/core/board'
import { burnOrder, burnsFrom, depth, firstOpenGame, likelyBurns, reliance, scoreOf, SELF_BURN, stepLine, suggest } from '../../src/core/burn'
import { ROLES, type Pack } from '../../src/core/pack'
import { bansToClose, PLANS } from '../../src/core/plans'
import { fromShowcase, type SeriesState } from '../../src/core/series'
import { simulate } from '../../src/core/simulate'

const pack = packJson as unknown as Pack
const show = pack.showcase!
const c9 = show.teams.find(t => show.names[t] === 'Cloud9 Kia')!
const fly = show.teams.find(t => show.names[t] === 'FlyQuest')!
const plan = (id: string) => PLANS.find(p => p.id === id)!
const short = (id: string) => plan(id).short
const drafted = (cell: { best: Partial<Record<string, string>> } | null) => Object.values(cell?.best ?? {}).filter(Boolean) as string[]

describe('burn order on Cloud9 Kia vs FlyQuest from Game 1', () => {
  const game1 = fromShowcase(pack, 1, 0)
  const order = { 1: 'engage', 2: 'mid-jungle', 3: 'pick', 5: 'split' }
  const steps = burnOrder(pack, game1, c9, order)

  it('has one step per game still ahead, empty where no plan is filed', () => {
    expect(steps.map(s => s.game)).toEqual([1, 2, 3, 4, 5])
    expect(steps[3].plan).toBeNull()
    expect(steps[3].cell).toBeNull()
  })

  it('starts the brief’s later games after the live five and charges those champions to every future plan', () => {
    const current = fromShowcase(pack, 2, 7)
    const projected = ['Renekton', 'Vi', 'Taliyah', 'Caitlyn', 'Bard']
    const future = burnOrder(pack, current, c9, order, [], PLANS, { projected, theirBurns: { 3: ['Neeko'] } })
    expect(future.map(s => s.game)).toEqual([3, 4, 5])
    expect(drafted(future[0].cell)).toHaveLength(5)
    expect(drafted(future[0].cell)).not.toContain('Neeko')
    for (const step of future) for (const c of drafted(step.cell)) expect(projected).not.toContain(c)
  })

  it('never drafts a champion twice: each filed draft burns its five for every later game', () => {
    const seen = new Set<string>()
    for (const s of steps) {
      for (const c of drafted(s.cell)) {
        expect(seen.has(c)).toBe(false)
        seen.add(c)
      }
    }
    expect(seen.size).toBe(20)
  })

  it('counts a later game with the earlier drafts gone: the same as the engine on the thinned pools', () => {
    const gone = new Set([...drafted(steps[0].cell), ...drafted(steps[1].cell), ...drafted(steps[2].cell)])
    const inputs = inputsFor(pack, game1, c9, 4)
    const thinned = Object.fromEntries(ROLES.map(r => [r, (inputs.candidates[r] ?? []).filter(c => !gone.has(c))]))
    expect(steps[4].cell!.bans).toBe(bansToClose(plan('split'), thinned, undefined, inputs.locked).bans)
  })

  it('prices each draft: Game 1 engage takes Taliyah from Game 2 mid-jungle, five bans to four', () => {
    const cost = steps[0].costs.find(c => c.game === 2)!
    expect(cost).toMatchObject({ plan: 'mid-jungle', before: 5, after: 4 })
    expect(cost.champions).toContain('Taliyah')
    expect(stepLine(steps[0], 'FlyQuest', short)).toContain("takes Taliyah from Game 2's mid-jungle: 5 bans to 4")
  })

  it('keeps a champion a later plan leans on out of an earlier draft when it can', () => {
    const keeps = steps.flatMap(s => s.keeps)
    for (const k of keeps) {
      const owner = steps.find(s => s.keeps.includes(k))!
      expect(drafted(owner.cell)).not.toContain(k.champion)
      expect(k.games.every(g => g > owner.game)).toBe(true)
    }
  })

  it('never reads a game deeper than the board does with only the real burns', () => {
    for (const s of steps) if (s.cell && s.alone) expect(depth(s.cell)).toBeLessThanOrEqual(depth(s.alone))
  })

  it('scores an order by its weakest game, then its total', () => {
    const score = scoreOf(steps)
    expect(score.floor).toBe(0) // Game 4 has no plan
    expect(score.total).toBe(steps.reduce((a, s) => a + depth(s.cell), 0))
  })
})

describe('reliance', () => {
  it('weighs a champion by how few others can meet the same need', () => {
    const inputs = inputsFor(pack, fromShowcase(pack, 5, 0), c9, 4)
    const lean = reliance([{ game: 5, plan: plan('split') }], inputs.candidates)
    expect(lean.get('Gwen')?.weight).toBe(1)
    expect(lean.get('Gwen')?.games).toEqual([5])
  })
})

describe('the other team’s likely burns', () => {
  const game3 = fromShowcase(pack, 3, 0)
  const starts: SeriesState[] = []
  simulate(pack, game3, 120, 11, s => { starts.push(s) })
  const burns = burnsFrom(starts, game3)

  it('are shares of the simulated series reaching each game', () => {
    for (const team of [c9, fly]) {
      for (const row of Object.values(burns[team] ?? {})) for (const p of Object.values(row)) expect(p).toBeGreaterThan(0), expect(p).toBeLessThanOrEqual(1)
    }
  })

  it('take as many champions as the team picks on average, likeliest first', () => {
    const likely = likelyBurns(burns[fly])
    const g4 = Object.entries(burns[fly][4]).sort((a, b) => b[1] - a[1])
    expect(likely[4].length).toBe(Math.round(g4.reduce((a, [, p]) => a + p, 0)))
    expect(likely[4][0]).toBe(g4[0][0])
    expect(likely[5].length).toBeGreaterThan(likely[4].length)
  })

  it('thin our later games when counted', () => {
    const order = { 3: 'engage', 4: 'pick', 5: 'mid-jungle' }
    const without = burnOrder(pack, game3, c9, order)
    const withBurns = burnOrder(pack, game3, c9, order, [], PLANS, { theirBurns: likelyBurns(burns[fly]) })
    for (let i = 0; i < 3; i++) expect(withBurns[i].cell!.drafts).toBeLessThanOrEqual(without[i].cell!.drafts)
    expect(withBurns[2].cell!.drafts).toBeLessThan(without[2].cell!.drafts)
  })
})

describe('suggest', () => {
  it('fills every game ahead and keeps the weakest game at least as deep as any single filed order it beats', async () => {
    const series = fromShowcase(pack, 3, 0)
    const found = (await suggest(pack, series, c9, [], PLANS, { distinct: true }))!
    expect(Object.keys(found.order).map(Number)).toEqual([3, 4, 5])
    expect(new Set(Object.values(found.order)).size).toBe(3)
    const naive = scoreOf(burnOrder(pack, series, c9, { 3: 'split', 4: 'split', 5: 'split' }))
    expect(found.floor).toBeGreaterThanOrEqual(naive.floor)
    expect(scoreOf(found.steps)).toMatchObject({ floor: found.floor, total: found.total })
  })

  it('starts after a finished game and returns nothing once the series has no game left', async () => {
    const finished: SeriesState = { ...fromShowcase(pack, 5, 20) }
    finished.games = finished.games.map((g, i) => (i === 4 ? { ...g, winner: c9 } : g))
    expect(firstOpenGame(finished)).toBe(6)
    expect(await suggest(pack, finished, c9)).toBeNull()
  })
})

describe('the self-burn figure the app quotes', () => {
  it('is the one in docs/plan-evaluation.json', () => {
    const all = evaluation.selfBurn.all
    expect(SELF_BURN).toEqual({ share: all.ownShare, low: all.ownShareInterval[0], high: all.ownShareInterval[1], series: evaluation.selfBurn.series })
  })
})
