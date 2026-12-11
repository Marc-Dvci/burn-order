import { ROLES, type Role } from './pack'
import { TRAITS, type Traits } from './plans'

/**
 * Player constraints in a coach's words, one per line:
 *   "Thanatos: melee only"            "top: no ranged"
 *   "mid: no assassins"               "APA: mages only"
 *   "jungle: not Lee Sin, Xin Zhao"   "support: only Rell, Alistar, Nautilus"
 *   "bot: comfort picks only"         "top: add Gwen"
 *   "save Azir for Game 5"
 * A line starts with a player's name or a role. Classes come from champion tags (Meraki
 * lolstaticdata): assassin, mage, tank, fighter, marksman, enchanter, catcher, vanguard, warden,
 * juggernaut, diver, burst, battlemage, artillery, skirmisher, specialist, melee, ranged.
 */

export type Constraint =
  | { kind: 'only-tag' | 'no-tag'; role: Role; tags: string[]; text: string }
  | { kind: 'only' | 'not' | 'add'; role: Role; champions: string[]; text: string }
  | { kind: 'comfort'; role: Role; text: string }
  | { kind: 'save'; champion: string; game: number; text: string }

export type Parsed = { constraints: Constraint[]; errors: { line: number; text: string; message: string }[] }

export const CLASSES = ['assassin', 'mage', 'tank', 'fighter', 'marksman', 'support', 'enchanter', 'catcher', 'vanguard', 'warden',
  'juggernaut', 'diver', 'burst', 'battlemage', 'artillery', 'skirmisher', 'specialist', 'melee', 'ranged'] as const

const ROLE_WORDS: Record<string, Role> = {
  top: 'top', toplaner: 'top', 'top laner': 'top', jungle: 'jungle', jungler: 'jungle', jg: 'jungle', mid: 'mid', middle: 'mid',
  midlaner: 'mid', 'mid laner': 'mid', bot: 'bot', adc: 'bot', 'bot laner': 'bot', marksman: 'bot', support: 'support', sup: 'support', supp: 'support',
}

const CLASS_WORDS: Record<string, string> = {
  ...Object.fromEntries(CLASSES.map(c => [c, c])),
  ...Object.fromEntries(CLASSES.map(c => [`${c}s`, c])),
  assassins: 'assassin', mages: 'mage', 'control mage': 'mage', 'control mages': 'mage', adcs: 'marksman', marksmen: 'marksman', tanks: 'tank',
  enchanters: 'enchanter', engage: 'vanguard', engagers: 'vanguard', bruisers: 'fighter', bruiser: 'fighter',
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9& ]/g, '').replace(/\s+/g, ' ').trim()

/** Resolve a typed champion name ("lee sin", "ksante", "Kai'Sa") against the known list. */
export function champion(name: string, known: readonly string[]): string | null {
  const n = norm(name).replace(/ /g, '')
  return known.find(c => norm(c).replace(/ /g, '') === n) ?? known.find(c => norm(c).replace(/ /g, '').startsWith(n) && n.length >= 3) ?? null
}

function list(text: string) {
  return text.split(/,|\band\b|\bor\b|\//).map(s => s.trim()).filter(Boolean)
}

/** Parse constraint lines; `players` maps each role to the player's name, for lines that name a player. */
export function parse(text: string, players: Partial<Record<Role, string>>, known: readonly string[]): Parsed {
  const out: Parsed = { constraints: [], errors: [] }
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const fail = (message: string) => out.errors.push({ line: index + 1, text: line, message })
    const save = /^save\s+(.+?)\s+for\s+game\s*([1-5])$/i.exec(line)
    if (save) {
      const c = champion(save[1], known)
      if (!c) return fail(`No champion called "${save[1]}".`)
      out.constraints.push({ kind: 'save', champion: c, game: Number(save[2]), text: line })
      return
    }
    const split = line.indexOf(':')
    if (split < 0) return fail('Start with a player or a role, then a colon: "mid: no assassins".')
    const who = norm(line.slice(0, split))
    const role = ROLE_WORDS[who] ?? ROLES.find(r => norm(players[r] ?? '') === who)
    if (!role) return fail(`No player or role called "${line.slice(0, split).trim()}".`)
    const rule = norm(line.slice(split + 1))
    const body = line.slice(split + 1).trim()
    let m: RegExpExecArray | null
    if ((m = /^(.+?) only$/.exec(rule)) || (m = /^only (.+)$/.exec(rule))) {
      const what = m[1]
      if (/^(comfort|comfort picks|stage|stage picks|proven picks|pocket picks)$/.test(what)) {
        out.constraints.push({ kind: 'comfort', role, text: line })
        return
      }
      const tags = list(what).map(w => CLASS_WORDS[w])
      if (tags.length && tags.every(Boolean)) {
        out.constraints.push({ kind: 'only-tag', role, tags: tags as string[], text: line })
        return
      }
      const names = list(body.replace(/^only\s+/i, '').replace(/\s+only$/i, ''))
      const champs = names.map(n => champion(n, known))
      if (champs.every(Boolean)) {
        out.constraints.push({ kind: 'only', role, champions: champs as string[], text: line })
        return
      }
      return fail(`Not a class or a champion: "${names[champs.findIndex(c => !c)]}".`)
    }
    if ((m = /^no (.+)$/.exec(rule)) || (m = /^not (.+)$/.exec(rule))) {
      const tags = list(m[1]).map(w => CLASS_WORDS[w])
      if (tags.length && tags.every(Boolean) && rule.startsWith('no ')) {
        out.constraints.push({ kind: 'no-tag', role, tags: tags as string[], text: line })
        return
      }
      const names = list(body.replace(/^(no|not)\s+/i, ''))
      const champs = names.map(n => champion(n, known))
      if (champs.every(Boolean)) {
        out.constraints.push({ kind: 'not', role, champions: champs as string[], text: line })
        return
      }
      return fail(`Not a class or a champion: "${names[champs.findIndex(c => !c)]}".`)
    }
    if ((m = /^add (.+)$/.exec(rule))) {
      const names = list(body.replace(/^add\s+/i, ''))
      const champs = names.map(n => champion(n, known))
      if (champs.every(Boolean)) {
        out.constraints.push({ kind: 'add', role, champions: champs as string[], text: line })
        return
      }
      return fail(`No champion called "${names[champs.findIndex(c => !c)]}".`)
    }
    fail('Use "only …", "no …", "not …", "add …" or "comfort picks only".')
  })
  return out
}

export type PoolEntry = { champion: string; stage: number; soloq: number }

/** Apply constraints to one role's pool for a given game number; returns the champions left. */
export function applyConstraints(pool: readonly PoolEntry[], role: Role, game: number, constraints: readonly Constraint[], traits: Traits = TRAITS): string[] {
  let entries = [...pool]
  for (const c of constraints) {
    if (c.kind === 'add' && c.role === role) {
      for (const champ of c.champions) if (!entries.some(e => e.champion === champ)) entries.push({ champion: champ, stage: 0, soloq: 0 })
    }
  }
  const tagsOf = (champ: string) => traits[champ]?.tags ?? []
  for (const c of constraints) {
    if (c.kind === 'save') {
      if (game < c.game) entries = entries.filter(e => e.champion !== c.champion)
      continue
    }
    if (c.role !== role) continue
    if (c.kind === 'only-tag') entries = entries.filter(e => c.tags.some(t => tagsOf(e.champion).includes(t)))
    if (c.kind === 'no-tag') entries = entries.filter(e => !c.tags.some(t => tagsOf(e.champion).includes(t)))
    if (c.kind === 'only') entries = entries.filter(e => c.champions.includes(e.champion))
    if (c.kind === 'not') entries = entries.filter(e => !c.champions.includes(e.champion))
    if (c.kind === 'comfort') entries = entries.filter(e => e.stage >= 2)
  }
  return entries.map(e => e.champion)
}
