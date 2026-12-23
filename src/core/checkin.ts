import type { Role } from './pack'
import { buildOf } from './builds'
import { passes, PLANS } from './plans'

import type { CheckIn, Wish } from './preferences'
export { WISH, type CheckIn, type Wish } from './preferences'
export const blank = (): CheckIn => ({ wish: 'open', melee: false, late: false, stars: [], avoid: '', veto: '' })

export function fits(wish: Wish, role: Role, c: string, stage: number, best: number, enemy?: string) {
  switch (wish) {
    case 'open': return true
    case 'melee': case 'ranged': return passes({ tag: [wish] }, c, role)
    case 'tank': return buildOf(c, role) === 'tank'
    case 'face': return !!enemy && buildOf(enemy, role) === 'tank'
    case 'carry': return passes({ trait: 'damage', min: 65 }, c, role)
    case 'engage': return passes(PLANS.find(p => p.id === 'engage')!.requires[0].test, c, role)
    case 'comfort': return stage > 0 && stage >= best * 0.6
    case 'weak': return buildOf(c, role) === 'tank' || buildOf(c, role) === 'support'
  }
}

// A controlled vocabulary. Never infer ability from mood or make a hard limit from fatigue.
export function interpret(note: string, pool: string[]): { patch: Partial<CheckIn>; hint: string } {
  const s = note.toLowerCase().replaceAll('’', "'").trim()
  const patch: Partial<CheckIn> = {}
  let hint = ''
  // Scope negation to a request. "Not Gnar, I'd like a tank" contains two different
  // instructions. Don't let either the negation or a star bleed across the comma.
  const strict = /\b(?:no ranged?|melee only|only melee|(?:can't|cannot) play ranged?)\b/
  if (strict.test(s)) patch.melee = true
  const negative = /\b(?:no|never|not|don'?t|do not|can't|cannot|avoid|skip|veto|without|rather than|instead of|over)\b/
  const clauses = s.split(/[,;.!?\n]|\b(?:but|and|though|however|instead i|i'd like|i want|i can(?!')|i prefer)\b/)
  for (const raw of clauses) {
    const clause = raw.replace(strict, '').trim()
    const before = (pattern: RegExp) => {
      const match = pattern.exec(clause)
      return match && clause.slice(0, match.index)
    }
    const positive = (pattern: RegExp) => {
      const prefix = before(pattern)
      return prefix !== null && !negative.test(prefix)
    }
    const late = before(/\b(?:late pick|pick late|counter ?pick|hold my pick|last pick)\b/)
    if (late !== null) patch.late = !negative.test(late)
    const range = /\b(melee|ranged?)\b/.exec(clause)
    if (positive(/\b(?:against|face) (?:a )?tanks?\b/)) patch.wish = 'face'
    else if (positive(/\btank match[- ]?up\b/)) hint = 'Play a tank or face one? Choose below. Facing a tank asks to pick after the opponent reveals.'
    else if (positive(/\b(?:weak ?side|low resource)\b/)) patch.wish = 'weak'
    else if (positive(/\btanks?\b/)) patch.wish = 'tank'
    else if (positive(/\b(?:carry|carrying|damage|sharp)\b/)) patch.wish = 'carry'
    else if (positive(/\b(?:comfort|familiar|safe pick)\b/)) patch.wish = 'comfort'
    else if (positive(/\bengage\b/)) patch.wish = 'engage'
    else if (range) {
      const negated = negative.test(clause.slice(0, range.index))
      patch.wish = (range[1] === 'melee') !== negated ? 'melee' : 'ranged'
    }
  }

  const names = pool.flatMap(c => {
    const name = c.toLowerCase()
    if (!name) return []
    let i = s.indexOf(name)
    while (i >= 0 && (/[a-z]/.test(s[i - 1] ?? '') || /[a-z]/.test(s[i + name.length] ?? ''))) i = s.indexOf(name, i + 1)
    return i < 0 ? [] : [{ c, i }]
  }).sort((a, b) => a.i - b.i)
  const excluded = { veto: [] as string[], avoid: [] as string[] }
  let end = 0, prior: 'veto' | 'avoid' | undefined
  for (const { c, i } of names) {
    const gap = s.slice(end, i)
    const phrase = gap.split(/[,;.!?\n]|\b(?:but|however|and|i can(?!')|i prefer|i want)\b/).at(-1)!
    const kind: 'veto' | 'avoid' | undefined = /^\s*(?:or|and|nor|\/)\s*$/.test(gap) && prior ? prior :
      /\b(?:no|never|veto|can't|cannot|unavailable)\b/.test(phrase) ? 'veto' :
      negative.test(phrase) ? 'avoid' : undefined
    if (kind) excluded[kind].push(c)
    else if ((patch.stars?.length ?? 0) < 2) (patch.stars ??= []).push(c)
    end = i + c.length
    prior = kind
  }
  for (const key of ['veto', 'avoid'] as const) {
    const list = excluded[key]
    if (list.length === 1) patch[key] = list[0]
    else if (list.length > 1) hint = 'Choose one ' + (key === 'veto' ? 'unavailable champion' : 'champion to avoid') +
      ' below. No exclusion applied for ' + list.join(' or ') + '. Use Edit pools for multiple exclusions.'
  }
  if (!hint && !Object.keys(patch).length) hint = /tired|exhausted/.test(s)
    ? 'No change from fatigue alone. Try familiar picks, weak side or a tank.'
    : 'No clear request yet. Choose the options below.'
  return { patch, hint }
}
