import asOfCalibration from '../data/calibration-asof.json'
import gridCalibration from '../data/calibration.json'
import showcaseCalibration from '../data/calibration-showcase.json'
import { calibrate, leagueMeta } from './calibration'
import { openRoles } from './forecast'
import { ROLES, type Kind, type Pack, type Role } from './pack'
import type { Outlook } from './simulate'
import { current, otherTeam, picksOf, turnOf, unavailable, type SeriesState } from './series'

/** A player's games on a champion; `wins` is null when the games come from pools without results (league library, edits). */
export type Proof = { player: string; role: Role; games: number; wins: number | null }

export type Want = {
  champion: string
  /** Calibrated chance that the opponent picks the champion later in this game. */
  thisGame: number
  /** Calibrated chance that the opponent picks it in this game or a later one. */
  restOfSeries: number
  /** Calibrated chance that we would pick it in a later game: what taking it now spends. */
  ourLater: number
  theirs: Proof | null
  ours: Proof | null
  /** One of our players has played it at least twice this season in a role we still need. */
  takeable: boolean
}

/** For a team outside the GRID data: the player whose pool has the champion, with its stage games. */
function poolProof(pack: Pack, team: string, champion: string, roles: readonly Role[]): Proof | null {
  let best: Proof | null = null
  for (const role of roles) {
    const entry = pack.plans?.pools[team]?.[role]
    const hit = entry?.pool.find(([c]) => c === champion)
    if (entry && hit && hit[1] >= 1 && (!best || hit[1] > best.games)) best = { player: entry.name, role, games: hit[1], wins: null }
  }
  return best
}

/** Season games and wins of a team's player on a champion, from the scouting tables. */
export function proof(pack: Pack, team: string, champion: string, roles: readonly Role[] = ROLES): Proof | null {
  const scout = pack.scout[team]
  if (!scout) return poolProof(pack, team, champion, roles)
  let best: Proof | null = null
  for (const [player, row] of Object.entries(scout.players)) {
    for (const role of roles) {
      const rostered = pack.memory.rosters[team]?.[role]
      if (rostered && scout.players[rostered] ? player !== rostered : row.role !== role) continue
      const hit = row.pool.find(([c]) => c === champion)
      if (hit && (!best || hit[1] > best.games)) {
        best = { player: pack.memory.players[player]?.name ?? player, role, games: hit[1], wins: hit[2] }
      }
    }
  }
  return best
}

/** Roles a team still has to fill in the current game, most likely first. */
export function rolesLeft(pack: Pack, series: SeriesState, team: string): Role[] {
  const open = openRoles(picksOf(current(series), team), pack.priors)
  const roles = ROLES.filter((_, i) => open[i] > 0.5)
  const needed = picksLeft(series, team)
  if (roles.length < needed) {
    const remaining = ROLES.map((role, i) => ({ role, probability: open[i] }))
      .filter(({ role }) => !roles.includes(role))
      .sort((a, b) => b.probability - a.probability)
    roles.push(...remaining.slice(0, needed - roles.length).map(({ role }) => role))
  }
  return roles
}

/** Our next action in the current game: a ban, a pick, or nothing left. */
export function ourNext(series: SeriesState, us: string): Kind | null {
  const game = current(series)
  if (game.winner) return null
  for (let i = game.actions.length; i < 20; i++) {
    const turn = turnOf(series, game, i)
    if (turn?.team === us) return turn.kind
  }
  return null
}

/** Slots of a kind we still have in the current game, as 1-based slot numbers. */
function ourSlotsLeft(series: SeriesState, us: string, kind: Kind): number[] {
  const game = current(series)
  if (game.winner) return []
  const out: number[] = []
  for (let i = game.actions.length; i < 20; i++) {
    const turn = turnOf(series, game, i)
    if (turn?.team === us && turn.kind === kind) out.push(i + 1)
  }
  return out
}

/** Ban slots we still have in the current game. */
export const ourBansLeft = (series: SeriesState, us: string) => ourSlotsLeft(series, us, 'ban')

/** Pick slots we still have in the current game. */
export const ourPicksLeft = (series: SeriesState, us: string) => ourSlotsLeft(series, us, 'pick')

/** Picks a team still makes in the current game. */
export function picksLeft(series: SeriesState, team: string) {
  const game = current(series)
  if (game.winner) return 0
  let n = 0
  for (let i = game.actions.length; i < 20; i++) {
    const turn = turnOf(series, game, i)
    if (turn?.team === team && turn.kind === 'pick') n++
  }
  return n
}

/** Most games the series can still play after the current one. */
export const laterGamesMax = (series: SeriesState) => Math.max(0, series.bestOf - series.games.length)

type CalibrationFit = typeof gridCalibration & { check?: typeof showcaseCalibration.check }

/** Only use coefficients fitted before this match. Older replays show raw rollout shares. */
export function calibrationOf(pack: Pick<Pack, 'asOf' | 'source'>): CalibrationFit | null {
  const fits = pack.source.provider === 'GRID' ? [gridCalibration, showcaseCalibration] : [asOfCalibration]
  return fits.find(f => f.fittedOn.before <= pack.asOf) ?? null
}

/** Every champion the opponent may still pick, with the evidence and what each option costs us. */
export function wants(pack: Pack, series: SeriesState, outlook: Outlook, us: string): Want[] {
  const them = otherTeam(series, us)
  const gone = unavailable(series)
  const legal = pack.champions.filter(c => !gone.has(c))
  const meta = leagueMeta(pack, legal)
  const calibration = calibrationOf(pack)
  const theirNow = picksLeft(series, them)
  const laterPicks = 5 * laterGamesMax(series)
  const theirRoles = rolesLeft(pack, series, them)
  const ourRoles = rolesLeft(pack, series, us)
  const champions = new Set([...Object.keys(outlook.thisGame[them] ?? {}), ...Object.keys(outlook.laterGames[them] ?? {})])
  const out: Want[] = []
  for (const champion of champions) {
    if (gone.has(champion)) continue
    const now = theirNow ? outlook.thisGame[them]?.[champion] ?? 0 : 0
    const later = outlook.laterGames[them]?.[champion] ?? 0
    const ours = proof(pack, us, champion, ourRoles.length ? ourRoles : ROLES)
    const estimated = (sim: number, picks: number, horizon: 'thisGame' | 'restOfSeries' | 'laterGames') =>
      calibration ? calibrate({ sim, meta: meta(champion, picks) }, calibration[horizon]) : sim
    const thisGame = theirNow ? estimated(now, theirNow, 'thisGame') : 0
    out.push({
      champion,
      thisGame,
      restOfSeries: laterPicks ? Math.max(thisGame, estimated(Math.min(1, now + later), theirNow + laterPicks, 'restOfSeries')) : thisGame,
      ourLater: laterPicks ? estimated(outlook.laterGames[us]?.[champion] ?? 0, laterPicks, 'laterGames') : 0,
      theirs: proof(pack, them, champion, theirRoles.length ? theirRoles : ROLES),
      ours,
      takeable: !!ours && ours.games >= 2 && ourRoles.includes(ours.role),
    })
  }
  return out
}

/**
 * What the opponent wants, ordered for the action we take next: by this game at a ban, because
 * a ban lasts one game, and by the rest of the series at a pick, because a pick lasts the series.
 */
export function wanted(pack: Pack, series: SeriesState, outlook: Outlook, us: string, limit = 6) {
  const next = ourNext(series, us)
  const all = wants(pack, series, outlook, us)
  const key = (w: Want) => (next === 'pick' ? w.restOfSeries : w.thisGame)
  return { next, slots: { bans: ourBansLeft(series, us), picks: ourPicksLeft(series, us) }, rows: all.sort((a, b) => key(b) - key(a)).slice(0, limit) }
}

export type Option = { kind: 'take' | 'ban or take' | 'ban' | 'expect' | 'watch'; label: string }
export type Slots = { bans: readonly number[]; picks: readonly number[] }

/**
 * The option a row offers. Take it when we pick next and one of our players can play it. At a ban,
 * a champion one of our players can take is a choice between two moments: ban it now, for this game,
 * or take it at our next pick, for the series. Otherwise, ban it at our next ban, or expect it when no
 * ban of ours is left in this game.
 */
export function optionFor(want: Want, next: Kind | null, slots: Slots): Option {
  if (want.takeable && next === 'pick') return { kind: 'take', label: 'Take it' }
  if (want.takeable && next === 'ban' && slots.picks.length) return { kind: 'ban or take', label: `Ban now or take at slot ${slots.picks[0]}` }
  if (slots.bans.length) return { kind: 'ban', label: next === 'ban' ? 'Ban it' : `Ban it at slot ${slots.bans[0]}` }
  return { kind: 'expect', label: 'Expect it' }
}

/** Champions the opponent is most likely to pick in this game: what a ban removes. */
export function banTargets(pack: Pack, series: SeriesState, outlook: Outlook, us: string, limit = 5) {
  return wants(pack, series, outlook, us).sort((a, b) => b.thisGame - a.thisGame).slice(0, limit)
}

/** Champions the opponent is likely to play before the series ends that one of our players can take now. */
export function takeTargets(pack: Pack, series: SeriesState, outlook: Outlook, us: string, limit = 5) {
  return wants(pack, series, outlook, us)
    .filter(t => t.takeable)
    .sort((a, b) => b.restOfSeries - a.restOfSeries)
    .slice(0, limit)
}
