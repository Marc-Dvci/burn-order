import { describe, expect, it } from 'vitest'
import study from '../../docs/dry-pools.json'
import { buildOf, mixOf } from '../../src/core/builds'
import { OFF_PROVEN } from '../../src/core/players'

describe('the damage mix of a draft', () => {
  it('reads each champion by what it builds in that role', () => {
    expect(buildOf('Galio', 'mid')).toBe('ap')
    expect(buildOf('Galio', 'support')).toBe('tank')
    expect(buildOf('Karma', 'support')).toBe('support')
    expect(buildOf('Nobody', 'mid')).toBeNull()
  })

  it('says it the way a coach does', () => {
    expect(mixOf({ top: 'Renekton', jungle: 'Wukong', mid: 'Taliyah', bot: 'Varus', support: 'Rell' })!.text).toBe('3 AD, 1 AP, 1 tank')
  })

  it('flags a draft whose damage one kind of armour answers', () => {
    expect(mixOf({ top: 'Renekton', jungle: 'Wukong', mid: 'Yone', bot: 'Varus', support: 'Rell' })!.oneSided).toBe('ad')
    expect(mixOf({ top: 'Renekton', jungle: 'Wukong', mid: 'Taliyah', bot: 'Varus', support: 'Rell' })!.oneSided).toBeNull()
  })

  it('stays silent about a draft that is not complete', () => {
    expect(mixOf({ top: 'Renekton' })).toBeNull()
  })
})

it('the win-rate figure the app quotes is the one in docs/dry-pools.json', () => {
  expect(OFF_PROVEN).toEqual({ points: study.offProvenPicks.points, interval: study.offProvenPicks.pointsInterval, teamGames: study.offProvenPicks.teamGames })
})
