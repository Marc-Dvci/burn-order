import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { Drafts } from '../../src/core/drafts'
import { augment } from '../../src/core/library'
import { fieldFor, initialIntent, solve, type Intent } from '../../src/core/lineup'
import type { Pack } from '../../src/core/pack'
import { partnersBefore, type Partners } from '../../src/core/partners'
import { PLANS } from '../../src/core/plans'
import { act, fromShowcase, showcaseGame } from '../../src/core/series'
import { experience, nearestPlan, onStage, pinsOf } from '../../src/core/stage'

const pack = augment(JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack, [], {}, 2)
const cloud9 = '47351', flyquest = '340'
let data: Partners
beforeAll(async () => { data = partnersBefore(await Drafts.read(readFileSync('public/data/drafts.bin')), pack.asOf)! })
const start = fromShowcase(pack, 2, 7)
const field = (i: Partial<Intent>) => fieldFor(pack, start, cloud9, [], PLANS, { ...initialIntent(), ...i }, data)
const legal = (i: Intent) => solve(fieldFor(pack, start, cloud9, [], PLANS, i, data)).count > 0

describe('what Cloud9 locked on stage', () => {
  it('is Ashe and Seraphine at the opening turn of Game 2, a game Cloud9 won', () => {
    expect(onStage(pack, start, cloud9)).toEqual({ roles: ['bot', 'support'], picks: ['Ashe', 'Seraphine'], won: true })
  })

  it('is told only on our own pick', () => {
    expect(onStage(pack, start, flyquest)).toBeNull()
    expect(onStage(pack, fromShowcase(pack, 2, 0), cloud9)).toBeNull()
    expect(onStage(pack, fromShowcase(pack, 2, 9), cloud9)).toBeNull()
    expect(onStage(pack, fromShowcase(pack, 2, 9), flyquest)?.picks).toEqual(['Caitlyn', 'Bard'])
  })

  it('is no longer told once the draft leaves the record', () => {
    expect(onStage(pack, act(start, 'Yunara'), cloud9)).toBeNull()
    expect(onStage(pack, act(start, 'Ashe'), cloud9)?.picks).toEqual(['Seraphine'])
  })

  it('matches the recorded draft at every pick of every game', () => {
    let turns = 0
    for (const { number } of pack.showcase!.games) for (let slot = 0; slot < 20; slot++) {
      const real = showcaseGame(pack, number)!, at = fromShowcase(pack, number, slot)
      const [team, kind, champion] = real.draft[slot]
      const told = onStage(pack, at, team)
      if (kind === 'ban') { expect(told).toBeNull(); continue }
      expect(told!.picks[0]).toBe(champion)
      expect(told!.won).toBe(real.winner === team)
      expect(told!.picks.length).toBeLessThanOrEqual(2)
      turns++
    }
    expect(turns).toBe(50)
  })
})

describe('the plan that lets the recorded picks run', () => {
  const stage = onStage(pack, start, cloud9)!

  it('gives up the bot carry and nothing else, because Ashe is no damage carry', () => {
    expect(legal({ ...initialIntent(), pins: pinsOf(stage) })).toBe(false)
    expect(nearestPlan(initialIntent(), stage, legal)).toEqual({ through: 'open', pins: { bot: 'Ashe', support: 'Seraphine' } })
  })

  it('keeps the coach’s plan when the picks fit it, and the pins already made', () => {
    const intent = { ...initialIntent(), through: 'mid-jungle' as const, pins: { top: 'Renekton' } }
    expect(nearestPlan(intent, stage, legal)).toEqual({ pins: { top: 'Renekton', bot: 'Ashe', support: 'Seraphine' } })
  })

  it('is none when a limit rules the picks out everywhere', () => {
    expect(nearestPlan(initialIntent(), stage, () => false)).toBeNull()
  })

  it('explains the ranking by the stage games of each player', () => {
    const f = field({ through: 'open' })
    expect(experience(f, stage, solve(f).best)).toEqual([
      { role: 'bot', picked: 'Ashe', games: 3, call: 'Yunara', callGames: 11 },
      { role: 'support', picked: 'Seraphine', games: 5, call: 'Lulu', callGames: 7 },
    ])
    expect(experience(f, stage, pinsOf(stage))).toEqual([])
  })
})
