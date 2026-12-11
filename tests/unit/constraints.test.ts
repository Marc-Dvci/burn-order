import { describe, expect, it } from 'vitest'
import { applyConstraints, champion, parse, type PoolEntry } from '../../src/core/constraints'
import { TRAITS } from '../../src/core/plans'

const known = Object.keys(TRAITS)
const players = { top: 'Thanatos', jungle: 'Blaber', mid: 'APA', bot: 'Zven', support: 'Vulcan' }
const entries = (...names: string[]): PoolEntry[] => names.map((champion, i) => ({ champion, stage: i, soloq: 0 }))

describe('constraint language', () => {
  it('reads a player or a role, then the rule', () => {
    const { constraints, errors } = parse('Thanatos: melee only\nmid: no assassins\njungle: not Lee Sin, xin zhao\nsupport: only Rell, Alistar\nbot: comfort picks only\ntop: add Gwen\nsave Azir for Game 5', players, known)
    expect(errors).toEqual([])
    expect(constraints.map(c => c.kind)).toEqual(['only-tag', 'no-tag', 'not', 'only', 'comfort', 'add', 'save'])
    expect(constraints[0]).toMatchObject({ role: 'top', tags: ['melee'] })
    expect(constraints[2]).toMatchObject({ role: 'jungle', champions: ['Lee Sin', 'Xin Zhao'] })
    expect(constraints[6]).toMatchObject({ champion: 'Azir', game: 5 })
  })

  it('names the line and the reason when it cannot read one', () => {
    const { constraints, errors } = parse('Faker: melee only\nmid melee only\njungle: not Notachampion\n# a comment', players, known)
    expect(constraints).toEqual([])
    expect(errors.map(e => e.line)).toEqual([1, 2, 3])
    expect(errors[0].message).toContain('Faker')
    expect(errors[2].message).toContain('Notachampion')
  })

  it('resolves champion names the way coaches type them', () => {
    expect(champion('ksante', known)).toBe("K'Sante")
    expect(champion('lee sin', known)).toBe('Lee Sin')
    expect(champion('wukong', known)).toBe('Wukong')
    expect(champion('xx', known)).toBeNull()
  })

  it('filters a pool by class, by name, by comfort and by game', () => {
    const pool = entries('Azir', 'Akali', 'Orianna', 'Sylas')
    const { constraints } = parse('mid: no assassins\nsave Azir for Game 4', players, known)
    expect(applyConstraints(pool, 'mid', 2, constraints)).toEqual(['Orianna'])
    expect(applyConstraints(pool, 'mid', 4, constraints)).toEqual(['Azir', 'Orianna'])
    const melee = parse('top: melee only', players, known).constraints
    expect(applyConstraints(entries('Gnar', 'Jayce', 'Renekton', 'Kennen'), 'top', 1, melee)).toEqual(['Renekton'])
    const comfort = parse('mid: comfort picks only', players, known).constraints
    expect(applyConstraints(pool, 'mid', 1, comfort)).toEqual(['Orianna', 'Sylas'])
  })

  it('leaves other roles alone and adds practised champions', () => {
    const { constraints } = parse('top: add Gwen\ntop: no ranged', players, known)
    expect(applyConstraints(entries('Azir'), 'mid', 1, constraints)).toEqual(['Azir'])
    expect(applyConstraints(entries('Jayce', 'Renekton'), 'top', 1, constraints)).toEqual(['Renekton', 'Gwen'])
  })
})
