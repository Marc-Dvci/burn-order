import builds from '../data/builds.json'
import { ROLES, type Role } from './pack'

/** What a champion builds in a role, measured in the ranked games (pipeline/builds.py). */
export type Build = 'ad' | 'ap' | 'tank' | 'support'
const TABLE = builds as Record<string, Partial<Record<Role, Build>>>
const LABEL: Record<Build, string> = { ad: 'AD', ap: 'AP', tank: 'tank', support: 'enchanter' }

export function buildOf(champion: string, role: Role): Build | null {
  const roles = TABLE[champion]
  return roles?.[role] ?? Object.values(roles ?? {})[0] ?? null
}

export type Mix = { counts: Record<Build, number>; text: string; /** Every damage dealer builds the same way, so one kind of armour answers them all. */ oneSided: 'ad' | 'ap' | null }

/** The damage mix of a draft, the way a coach says it: "3 AD, 1 AP, 1 tank". */
export function mixOf(draft: Partial<Record<Role, string>>): Mix | null {
  const counts: Record<Build, number> = { ad: 0, ap: 0, tank: 0, support: 0 }
  for (const role of ROLES) {
    const build = draft[role] ? buildOf(draft[role], role) : null
    if (!build) return null
    counts[build]++
  }
  const text = (Object.keys(counts) as Build[]).filter(k => counts[k]).map(k => `${counts[k]} ${LABEL[k]}`).join(', ')
  return { counts, text, oneSided: counts.ap === 0 && counts.ad >= 3 ? 'ad' : counts.ad === 0 && counts.ap >= 3 ? 'ap' : null }
}
