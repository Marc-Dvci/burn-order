import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { merged, playedSeries } from '../../src/core/archive'
import { reportFor } from '../../src/core/asof'
import { priceOf } from '../../src/core/call'
import { answers, driest, tallyOf } from '../../src/core/digest'
import { Drafts } from '../../src/core/drafts'
import { openingsOf, type Opening } from '../../src/core/openings'
import type { TeamScout } from '../../src/core/pack'
import { PLANS } from '../../src/core/plans'
import type { WikiMatch } from '../../src/core/wiki'

const opening = (player: string, over: Partial<Opening> = {}): Opening => ({
  match: 'm1', game: 4, day: '2026-05-23', page: 'LCS/2026 Season', team: 'A', other: 'B', role: 'support', player,
  champions: ['Karma', 'Neeko'], taken: [], open: ['Neeko'], picked: 'Neeko', otherWon: false, ...over,
})
const report = (over: Partial<TeamScout> = {}): TeamScout => ({
  name: 'Example', region: '', record: { games: 30, wins: 18, blue: [15, 9], red: [15, 9] }, numbers: { g1: 12, g2: 10, g3: 8 },
  firstPickOpportunities: 10, banOpportunities: 30,
  bans: { Varus: { n: 12, phase1: 12, first: 4, g1: 6, g3: 2 } },
  picks: { Corki: { n: 9, wins: 7, g1: 6, g3: 0, first: 1, role: 'bot' }, Sejuani: { n: 4, wins: 2, g1: 0, g3: 4, first: 0, role: 'jungle' } },
  players: {}, comfortByGame: {}, ...over,
})
const share = (id: string, value: number) => Object.fromEntries(PLANS.map(p => [p.id, p.id === id ? value : 0.3]))

describe('the report in three answers', () => {
  it('says what repeats, with the counts behind it', () => {
    const [repeats] = answers({ report: report(), plans: PLANS, own: [] })
    expect(repeats).toMatchObject({ headline: 'They ban Varus and pick Corki.', detail: 'Varus banned in 12 of 30 games, 4 times as the first ban; Corki picked in 9, 7–2.' })
    expect(answers({ report: report(), plans: PLANS, own: [], self: true })[0].headline).toBe('You ban Varus and pick Corki.')
  })

  it('names the plan that gains in Games 3 to 5 only when the move is larger than chance gives so few drafts', () => {
    const plan = PLANS.find(p => p.id === 'topside')!
    const moved = answers({ report: report(), plans: PLANS, own: [], habits: { early: { n: 22, share: share('topside', 4 / 22) }, late: { n: 8, share: share('topside', 6 / 8) } } })[1]
    expect(moved.headline).toBe(`From Game 3, more ${plan.short.toLowerCase()}.`)
    expect(moved.detail).toContain('6 of their 8 drafts in Games 3 to 5, 4 of 22 in Games 1 and 2')
    const still = answers({ report: report(), plans: PLANS, own: [], habits: { early: { n: 22, share: share('topside', 0.3) }, late: { n: 8, share: share('topside', 0.375) } } })[1]
    expect(still.headline).toBe('From Game 3, Sejuani.')
    expect(answers({ report: report({ numbers: { g1: 12, g2: 10, g3: 1 }, picks: {} }), plans: PLANS, own: [] })[1].headline).toBe('Only 1 game past Game 2.')
    expect(answers({ report: report({ numbers: { g1: 12, g2: 10 }, picks: {} }), plans: PLANS, own: [] })[1].headline).toBe('No game past Game 2.')
  })

  it('names the player of the line-up who runs dry, and nobody when it hardly ever happens', () => {
    const own = [opening('Gone'), opening('Gone', { match: 'm2' }), opening('Gone', { match: 'm3' }), opening('Gone', { match: 'm4' }),
      opening('Here'), opening('Here', { match: 'm2' }), opening('Here', { game: 5, champions: ['Karma'], open: [] })]
    expect(driest(own, ['here'])!.player).toBe('Here')
    expect(driest(own)!.player).toBe('Gone')
    const dry = answers({ report: report(), plans: PLANS, own, lineup: ['Here'] })[2]
    expect(dry.headline).toBe('Here runs dry first.')
    expect(dry.detail).toContain('at the start of 3 drafts in 2 series since July 2025. In 2 of them one was still open when the turn to pick came.')
    expect(answers({ report: report(), plans: PLANS, own: own.slice(0, 1) })[2].headline).toBe('Example\'s pools hold.')
    expect(answers({ report: report(), plans: PLANS, own: [] })[2].headline).toBe('Nobody runs dry.')
  })

  it('counts openings still open at the pick and openings closed by then, where the order is known', () => {
    expect(tallyOf([opening('A'), opening('A', { open: null }), opening('B', { match: 'm2', taken: ['Karma', 'Neeko'], open: [] }), opening('C')]))
      .toEqual({ drafts: 4, series: 2, closed: 1, open: 2 })
  })
})

describe('the price of a ban', () => {
  const wanted = [{ champion: 'Ezreal', thisGame: 0.28 }, { champion: 'Karma', thisGame: 0.3 }, { champion: 'Pantheon', thisGame: 0.23 }, { champion: 'Ahri', thisGame: 0.2 }, { champion: 'Shen', thisGame: 0.04 }]
  it('is the likeliest picks the bans leave open', () => {
    expect(priceOf(['Karma', 'Alistar'], wanted)).toEqual([{ champion: 'Ezreal', p: 0.28 }, { champion: 'Pantheon', p: 0.23 }])
    expect(priceOf([], wanted)).toEqual([])
    expect(priceOf(['Karma'], wanted.slice(4))).toEqual([])
  })
})

describe('with every pro draft', () => {
  let drafts: Drafts
  beforeAll(async () => { drafts = await Drafts.read(readFileSync('public/data/drafts.bin')) })

  it('gives Cloud9 its openings: 17 drafts against a player this thin since July 2025, 16 of them still open at the pick', () => {
    const { faced, own, series } = openingsOf(drafts, 'Cloud9')
    expect(tallyOf(faced)).toEqual({ drafts: 17, series: 8, closed: 1, open: 16 })
    expect(series).toBe(44)
    expect(own).toHaveLength(3)
  })

  it('answers for a team of any league', () => {
    for (const team of ['Cloud9', 'T1', 'LYON (2024 American Team)', '3BL Esports']) {
      const found = reportFor(drafts, drafts.asOf, team)!
      const lines = answers({ report: found.scout, habits: found.habits, plans: PLANS, own: openingsOf(drafts, team).own })
      expect(lines).toHaveLength(3)
      for (const line of lines) expect(line.headline).toMatch(/^\S.*\.$/)
    }
    expect(reportFor(drafts, drafts.asOf, 'nobody')).toBeNull()
  })

  it('lists a live match once, from whichever source knows more of it', () => {
    const file = playedSeries(drafts, 'Cloud9')
    const [latest] = file
    const live = (over: Partial<WikiMatch>): WikiMatch => ({ ...latest, id: 'New Cup_Final_1', start: '2027-01-20 20:00:00', state: 'live', score: [1, 0], ...over })
    const list = merged(file, [live({}), { ...latest, round: 'the same match' }, live({ id: 'New Cup_Semifinal_1', start: '2027-01-21 20:00:00', state: 'coming', score: [0, 0] })])
    expect(list.length).toBe(file.length + 2)
    expect(list.slice(0, 3).map(m => m.id)).toEqual(['New Cup_Semifinal_1', 'New Cup_Final_1', latest.id])
    expect(list[2]).toBe(latest)
    const longer = merged(file, [{ ...latest, score: [3, 2] }])
    expect(longer[0].score).toEqual([3, 2])
  })
})
