import { describe, expect, it } from 'vitest'
import ddragon from '../../src/data/ddragon.json'
import { ALIASES, resolveChampion, searchChampions } from '../../src/core/search'

const champions = Object.keys(ddragon.ids)

describe('champion search', () => {
  it('maps every alias to a real champion', () => {
    for (const [alias, target] of Object.entries(ALIASES)) expect(champions, alias).toContain(target)
  })

  it('resolves each alias to its champion', () => {
    for (const [alias, target] of Object.entries(ALIASES)) expect(resolveChampion(alias, champions), alias).toBe(target)
  })

  it.each([
    ['tf', 'Twisted Fate'], ['mf', 'Miss Fortune'], ['j4', 'Jarvan IV'], ['asol', 'Aurelion Sol'],
    ['kog', "Kog'Maw"], ['ww', 'Warwick'], ['lb', 'LeBlanc'], ['mundo', 'Dr. Mundo'],
    ['ksante', "K'Sante"], ['kaisa', "Kai'Sa"],
  ])('resolves "%s" to %s', (query, name) => {
    expect(resolveChampion(query, champions)).toBe(name)
  })

  it('puts Lee Sin first for "lee" and includes him for "sin"', () => {
    expect(searchChampions('lee', champions)[0]).toBe('Lee Sin')
    expect(searchChampions('sin', champions)).toContain('Lee Sin')
  })

  it("ranks Kai'Sa first for \"kai\" and leaves Kayle out", () => {
    const top = searchChampions('kai', champions)
    expect(top[0]).toBe("Kai'Sa")
    expect(top).not.toContain('Kayle')
  })

  it('finds exact names, word starts and words after a space', () => {
    expect(searchChampions('ahri', champions)[0]).toBe('Ahri')
    expect(resolveChampion('ahri', champions)).toBe('Ahri')
    expect(resolveChampion('fate', champions)).toBe('Twisted Fate')
    expect(resolveChampion('willump', champions)).toBe('Nunu & Willump')
  })

  it('ignores case, apostrophes, dots and spaces', () => {
    expect(resolveChampion("KAI'SA", champions)).toBe("Kai'Sa")
    expect(resolveChampion('Kai Sa', champions)).toBe("Kai'Sa")
    expect(resolveChampion('dr mundo', champions)).toBe('Dr. Mundo')
    expect(resolveChampion('Dr.Mundo', champions)).toBe('Dr. Mundo')
  })

  it('respects the limit and returns 8 by default', () => {
    expect(searchChampions('a', champions)).toHaveLength(8)
    expect(searchChampions('a', champions, 3)).toEqual(searchChampions('a', champions).slice(0, 3))
  })

  it('returns nothing for an empty or blank query', () => {
    for (const query of ['', '   ', "' ."]) expect(searchChampions(query, champions)).toEqual([])
    expect(resolveChampion('  ', champions)).toBeNull()
  })

  it('returns nothing for a query that names no champion', () => {
    expect(searchChampions('qqqqx', champions)).toEqual([])
    expect(resolveChampion('qqqqx', champions)).toBeNull()
    expect(resolveChampion('constructor', champions)).toBeNull()
  })

  it('refuses to resolve when the top two tie on tier and length', () => {
    expect(resolveChampion('a', ['Ashe', 'Azir'])).toBeNull()
    expect(resolveChampion('a', ['Akali', 'Ashe'])).toBe('Ashe')
    expect(searchChampions('a', ['Azir', 'Ashe', 'Akali'])).toEqual(['Ashe', 'Azir', 'Akali'])
  })

  it('matches in-order letters only after prefix matches', () => {
    expect(searchChampions('grgs', champions)).toContain('Gragas')
    expect(searchChampions('gra', ['Gerard', 'Gragas'])).toEqual(['Gragas', 'Gerard'])
  })

  it('never returns a champion twice', () => {
    const all = searchChampions('a', champions, 500)
    expect(new Set(all).size).toBe(all.length)
    expect(searchChampions('ka', ['Kayn', 'Kayn'])).toEqual(['Kayn'])
  })
})
