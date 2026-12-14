import { modelOf, type Choice, type DecisionState } from './forecast'
import { ROLES, type Pack } from './pack'
import { ROLE_LABEL } from './scout'

/** A region as a coach says it: "World Championship" for "2026 Season World Championship". */
const league = (region: string) => region.replace(/^\d{4}\s+/, '').replace(/^Season\s+/, '').replace(/\s+\d{4}$/, '')

/** One short, sourced phrase per feature that lifts this champion above the other legal choices. */
export function explain(pack: Pack, state: DecisionState, choice: Choice, all: readonly Choice[], limit = 3): string[] {
  const mean = new Map<string, number>()
  for (const other of all) {
    for (const r of other.reasons) mean.set(r.feature, (mean.get(r.feature) ?? 0) + r.contribution * other.p)
  }
  const lifted = choice.reasons
    .map(r => ({ ...r, lift: r.contribution - (mean.get(r.feature) ?? 0) }))
    .filter(r => r.lift > 0.15)
    .sort((a, b) => b.lift - a.lift)
  const phrases: string[] = []
  for (const reason of lifted) {
    const text = phrase(pack, state, choice.champion, reason.feature, reason.value)
    if (text && !phrases.includes(text)) phrases.push(text)
    if (phrases.length >= limit) break
  }
  return phrases
}

function bestPartner(pack: Pack, relation: 'with' | 'into', champion: string, others: readonly string[]) {
  const pairs = pack.memory.pairs[relation]
  let best: string | null = null
  let top = 0
  for (const other of others) {
    const joint = pairs[`${champion}|${other}`] ?? 0
    if (joint > top) {
      top = joint
      best = other
    }
  }
  return best
}

function playerWith(pack: Pack, team: string, champion: string) {
  const roster = pack.memory.rosters[team] ?? {}
  let best: { name: string; games: number } | null = null
  for (const role of ROLES) {
    const id = roster[role]
    if (!id) continue
    const games = pack.memory.players[id]?.pool[champion] ?? 0
    if (games > (best?.games ?? 0.4)) best = { name: pack.memory.players[id].name, games }
  }
  return best
}

function phrase(pack: Pack, state: DecisionState, champion: string, feature: string, value: number): string | null {
  const name = (team: string) => pack.memory.teams[team]?.name ?? 'They'
  switch (feature) {
    case 'meta':
      return `in ${Math.round(Math.min(Math.exp(value), 1) * 100)}% of recent drafts`
    case 'phase':
      return state.index < 12 ? 'an opening-phase choice' : 'a closing-phase choice'
    case 'region':
      return `more common in ${league(pack.memory.regionOf[state.team] ?? 'their league')}`
    case 'team':
      return `${name(state.team)} habit`
    case 'own_pool':
    case 'late_pool': {
      const ban = feature === 'late_pool' && state.kind === 'ban'
      const p = playerWith(pack, ban ? state.enemy : state.team, champion)
      return p ? ban ? `keeps it from ${p.name}` : `${p.name}'s pool` : null
    }
    case 'enemy_pool': {
      const p = playerWith(pack, state.enemy, champion)
      return p ? `takes ${p.name}'s pick` : null
    }
    case 'role_fit': {
      const priors = pack.priors[champion] ?? {}
      const role = ROLES.slice().sort((a, b) => (priors[b] ?? 0) - (priors[a] ?? 0))[0]
      return `fills ${ROLE_LABEL[role]}`
    }
    case 'enemy_role_fit':
      return 'a role they still need'
    case 'flex':
      return 'flex pick'
    case 'reban':
      return `banned${value > 1 ? ` ${value}×` : ''} earlier this series`
    case 'synergy': {
      const partner = bestPartner(pack, 'with', champion, state.ownPicks)
      return partner ? `pairs with ${partner}` : null
    }
    case 'enemy_synergy': {
      const partner = bestPartner(pack, 'with', champion, state.enemyPicks)
      return partner ? `pairs with ${name(state.enemy)}'s ${partner}` : null
    }
    case 'answer': {
      const target = bestPartner(pack, 'into', champion, state.enemyPicks)
      return target ? `answers ${target}` : null
    }
    case 'threat': {
      const target = bestPartner(pack, 'into', champion, state.ownPicks)
      return target ? `answers ${name(state.team)}'s ${target}` : null
    }
    default:
      return null
  }
}

/** Where the champion that was actually chosen sat in the forecast at that moment (1-based). */
export function rankOf(pack: Pack, state: DecisionState, champion: string) {
  const { candidates, p } = modelOf(pack).probabilities(state)
  const index = modelOf(pack).index.get(champion)
  const k = candidates.indexOf(index ?? -1)
  if (k < 0) return null
  let rank = 1
  for (let i = 0; i < p.length; i++) if (p[i] > p[k]) rank++
  return { rank, p: p[k] }
}
