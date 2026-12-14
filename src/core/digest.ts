import { playerKey } from './drafts'
import { closed, type Opening } from './openings'
import type { PlanHabit, TeamScout } from './pack'
import type { Plan } from './plans'
import { fearlessShift, percent, repeatedBans, repeatedPicks } from './scout'

/** The scouting report in three answers: what repeats, what changes in Games 3 to 5, and who runs dry. */
export type Answer = { id: 'repeats' | 'later' | 'dry'; headline: string; detail: string; champions: string[] }

/** Fewer Games 3 to 5 than this on record do not make a habit. */
const ENOUGH = 6
/** A plan that moves by less than this share between the start and the end of a series is not worth a headline. */
const MOVED = 0.1

const list = (items: readonly string[]) => (items.length < 2 ? items[0] ?? '' : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)
const times = (n: number, word: string) => `${n} ${word}${n === 1 || word === 'series' ? '' : 's'}`

/**
 * Openings in numbers: the drafts and series they are in, and, of those whose order is on record, how many still had a
 * proven champion open when the player's turn came and how many were closed by then.
 */
export function tallyOf(openings: readonly Opening[]) {
  return {
    drafts: openings.length,
    series: new Set(openings.map(o => o.match)).size,
    closed: openings.filter(o => closed(o) === true).length,
    open: openings.filter(o => closed(o) === false).length,
  }
}

/** The player of a team found dry most often, players of the line-up first. */
export function driest(openings: readonly Opening[], lineup: readonly string[] = []): { player: string; openings: Opening[] } | null {
  const by = new Map<string, Opening[]>()
  for (const o of openings) by.set(o.player, [...(by.get(o.player) ?? []), o])
  const here = new Set(lineup.map(playerKey))
  const [first] = [...by].sort((a, b) => Number(here.has(playerKey(b[0]))) - Number(here.has(playerKey(a[0]))) || b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
  return first ? { player: first[0], openings: first[1] } : null
}

/** How the report names its team: an opponent is "they", the coach's own team is "you". */
const voice = (self: boolean) => (self ? { who: 'You', their: 'your' } : { who: 'They', their: 'their' })

function repeats(report: TeamScout, self: boolean): Answer {
  const [ban] = repeatedBans(report, 1)
  const [pick] = repeatedPicks(report, 1)
  const games = report.record.games
  const parts = [
    ban && `${ban.champion} banned in ${ban.n} of ${games} games${ban.first >= 3 ? `, ${ban.first} times as the first ban` : ''}`,
    pick && `${pick.champion} picked in ${pick.n}, ${pick.wins}–${pick.n - pick.wins}`,
  ].filter(Boolean)
  return {
    id: 'repeats', champions: [ban?.champion, pick?.champion].filter((c): c is string => !!c),
    headline: ban && pick ? `${voice(self).who} ban ${ban.champion} and pick ${pick.champion}.` : 'No ban or pick repeats yet.',
    detail: parts.length ? `${parts.join('; ')}.` : '',
  }
}

type Habits = Partial<Record<'early' | 'late', PlanHabit>>

/** The plan that gains most from Games 1 and 2 to Games 3 to 5: the gap against what chance alone would give these few drafts. */
function gaining(habits: Habits | undefined, plans: readonly Plan[]) {
  const { early, late } = habits ?? {}
  if (!early || !late) return null
  const rows = plans.map(plan => {
    const from = early.share[plan.id] ?? 0
    const to = late.share[plan.id] ?? 0
    const all = (from * early.n + to * late.n) / (early.n + late.n)
    const noise = Math.sqrt(all * (1 - all) * (1 / early.n + 1 / late.n))
    return { plan, from: Math.round(from * early.n), to: Math.round(to * late.n), gap: to - from, strength: noise ? (to - from) / noise : 0 }
  }).filter(r => r.gap >= MOVED && r.strength >= 1 && r.to >= 3).sort((a, b) => b.strength - a.strength)
  return rows[0] ? { ...rows[0], early: early.n, late: late.n } : null
}

function later(report: TeamScout, habits: Habits | undefined, plans: readonly Plan[], self: boolean): Answer {
  const { their } = voice(self)
  const shift = fearlessShift(report, 2)
  const games = report.numbers.g3 ?? 0
  const comes = shift.late.map(r => r.champion)
  const goes = shift.early.map(r => r.champion)
  const swap = [comes.length && `${list(comes)} come${comes.length === 1 ? 's' : ''} out`, goes.length && `${list(goes)} stay${goes.length === 1 ? 's' : ''} in Game 1`].filter(Boolean).join('; ')
  if (games < ENOUGH) {
    return {
      id: 'later', champions: comes, headline: games ? `Only ${times(games, 'game')} past Game 2.` : 'No game past Game 2.',
      detail: swap ? `${swap}.` : `${times(report.numbers.g1 ?? 0, 'series')} on record, settled early: ${their} Games 1 and 2 are the read.`,
    }
  }
  const moved = gaining(habits, plans)
  if (moved) {
    return {
      id: 'later', champions: comes, headline: `From Game 3, more ${moved.plan.short.toLowerCase()}.`,
      detail: `${moved.plan.short} runs in ${moved.to} of ${their} ${moved.late} drafts in Games 3 to 5, ${moved.from} of ${moved.early} in Games 1 and 2${swap ? `. ${swap}` : ''}.`,
    }
  }
  return {
    id: 'later', champions: comes, headline: comes.length ? `From Game 3, ${list(comes)}.` : 'The same plans from Game 1 to Game 5.',
    detail: `${swap || 'No champion moves by two games or more'}, over ${games} Games 3 to 5.`,
  }
}

/** Fewer drafts than this do not make a player the one who runs dry. */
const OFTEN = 3

function dry(report: TeamScout, own: readonly Opening[], lineup: readonly string[], since: string): Answer {
  const thin = driest(own, lineup)
  if (!thin) {
    return { id: 'dry', champions: [], headline: 'Nobody runs dry.', detail: `No ${report.name} player has started a Fearless draft on three proven champions or fewer since ${since}.` }
  }
  const t = tallyOf(thin.openings)
  if (t.drafts < OFTEN) {
    return {
      id: 'dry', champions: [], headline: `${report.name}'s pools hold.`,
      detail: `${thin.player} came closest: on three proven champions or fewer at the start of ${times(t.drafts, 'draft')} since ${since}.`,
    }
  }
  return {
    id: 'dry', champions: [], headline: `${thin.player} runs dry first.`,
    detail: `On three proven champions or fewer at the start of ${times(t.drafts, 'draft')} in ${times(t.series, 'series')} since ${since}. ${t.open ? `In ${t.open} of them one was still open when the turn to pick came.` : 'The last one was gone each time the turn to pick came.'}`,
  }
}

type Reading = { report: TeamScout; habits?: Habits; plans: readonly Plan[]; own: readonly Opening[]; lineup?: readonly string[]; self?: boolean; since?: string }

export function answers({ report, habits, plans, own, lineup = [], self = false, since = 'July 2025' }: Reading): Answer[] {
  return [repeats(report, self), later(report, habits, plans, self), dry(report, own, lineup, since)]
}
