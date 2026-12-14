import type { LibraryPlayer, LibraryTeam } from './library'
import { lineupAsOf, playerAsOf } from './library'
import { NONE, playerKey, type Drafts } from './drafts'
import { POOL_DAYS } from './report'
import { ROLES, type Role, type ShowcaseGame } from './pack'
import { displayName, distinct, eventName, NO_BAN, WIKI_SOURCE, wikiTeamId, type Loaded, type WikiMatch } from './wiki'

/**
 * Series played before the draft file was built, read from it at once and offline: the same answers
 * `src/core/wiki.ts` reads from Leaguepedia for the ones played since.
 */

/** "Semifinals" for "..._Semifinals_1": the part of a match id that names its round. */
const roundOf = (match: string, page: string) => match.slice(page.length).replace(/^_/, '').replace(/_\d+$/, '').replace(/_/g, ' ')

/** A match the file holds whole: numbered games between two teams, at least two of them, with one team at two or three wins. */
function matchFrom(drafts: Drafts, games: readonly number[]): WikiMatch | null {
  if (games.length < 2 || games.some((g, i) => drafts.number(g) !== i + 1 || !drafts.ordered(g))) return null
  const teams: [string, string] = [drafts.team(games[0], 'blue'), drafts.team(games[0], 'red')]
  const score: [number, number] = [0, 0]
  for (const g of games) {
    const winner = teams.indexOf(drafts.team(g, drafts.blueWon(g) ? 'blue' : 'red'))
    if (winner < 0 || teams.indexOf(drafts.team(g, drafts.blueWon(g) ? 'red' : 'blue')) < 0) return null
    score[winner]++
  }
  const most = Math.max(...score)
  if (most < 2 || most > 3 || score[0] === score[1]) return null
  const page = drafts.page(games[0])
  const id = drafts.match(games[0])
  return {
    id, page, event: eventName(page), round: roundOf(id, page), start: `${drafts.dayOf(games[0])} 00:00:00`,
    teams, score, bestOf: most === 3 ? 5 : 3, state: 'played',
  }
}

/** A team's Bo3 and Bo5 series in the file, newest first. */
export function playedSeries(drafts: Drafts, team: string): WikiMatch[] {
  const seen = new Set<string>()
  const out: WikiMatch[] = []
  for (const g of [...drafts.gamesOf(team)].reverse()) {
    const id = drafts.match(g)
    if (seen.has(id)) continue
    seen.add(id)
    const match = matchFrom(drafts, drafts.gamesOfMatch(id))
    if (match) out.push(match)
  }
  return out
}

/** A team as of a day, by its full Leaguepedia name, with the line-up given. */
export function teamAsOf(drafts: Drafts, name: string, asOf: string, lineup: Partial<Record<Role, string>>, league = ''): LibraryTeam {
  const players: Partial<Record<Role, LibraryPlayer>> = {}
  for (const role of ROLES) if (lineup[role]) players[role] = playerAsOf(drafts, lineup[role]!, role, asOf)
  const shown = displayName(name)
  return {
    id: wikiTeamId(name, asOf), name: shown, league, region: '', games: Math.max(0, ...Object.values(players).map(p => p!.games)), last: asOf,
    players, source: WIKI_SOURCE, asOf, ...(shown === name ? {} : { wiki: name }),
  }
}

/** For each team of a series, the player who played each role most in it, the earliest game breaking ties. */
function lineupsOf(drafts: Drafts, games: readonly number[], team: string): Partial<Record<Role, string>> {
  return Object.fromEntries(ROLES.map(role => {
    const count = new Map<string, number>()
    for (const g of games) {
      const link = drafts.playerAt(g, drafts.sideOf(g, team), role)
      count.set(link, (count.get(link) ?? 0) + 1)
    }
    return [role, [...count].sort((a, b) => b[1] - a[1])[0][0]]
  }))
}

/** A player's stage games in the year before a day, in any role. */
function stageGamesOf(drafts: Drafts, link: string, asOf: string) {
  const { day } = drafts.columns
  const end = drafts.before(asOf)
  return drafts.gamesOfPlayer(playerKey(link)).filter(g => g < end && day[g] >= drafts.dayNumber(asOf) - POOL_DAYS).length
}

/** A series of the file: every draft, side and result, and both teams with their pools as of the day it began. */
export function loadPlayed(drafts: Drafts, match: string): Loaded | null {
  const games = drafts.gamesOfMatch(match)
  const found = matchFrom(drafts, games)
  if (!found) return null
  const date = drafts.dayOf(games[0])
  const league = found.page.split('/')[0]
  const teams = distinct(found.teams.map(name => teamAsOf(drafts, name, date, lineupsOf(drafts, games, name), league)))
  const ids: Record<string, string> = Object.fromEntries(found.teams.map((name, i) => [name, teams[i].id]))
  return {
    record: {
      seriesId: `wiki:${match}`, matchId: match, source: WIKI_SOURCE, event: found.event, stage: found.round, date,
      patch: drafts.game(games[games.length - 1]).patch, bestOf: found.bestOf,
      teams: teams.map(t => t.id), names: Object.fromEntries(teams.map(t => [t.id, t.name])),
      games: games.map((g, i): ShowcaseGame => {
        const id = { blue: ids[drafts.team(g, 'blue')], red: ids[drafts.team(g, 'red')] }
        const game = drafts.game(g)
        return {
          number: i + 1, sides: { [id.blue]: 'blue', [id.red]: 'red' }, first: id[game.first], winner: id[game.winner],
          draft: drafts.actions(g).map(([kind, side, c]) => [id[side], kind, c === NONE ? NO_BAN : drafts.champions[c]]),
          players: Object.fromEntries((['blue', 'red'] as const).flatMap(side => ROLES.map(r => [game[side].players[r], [id[side], r, game[side].champions[r]] as [string, Role, string]]))),
        }
      }),
    },
    teams,
    stageGames: found.teams.flatMap(name => Object.values(lineupsOf(drafts, games, name))).reduce((sum, link) => sum + stageGamesOf(drafts, link, date), 0),
  }
}

/**
 * A team's matches from both sources: those of the file, and those Leaguepedia has listed since. A match in both is
 * read from the file when the file holds every game of it.
 */
export function merged(file: readonly WikiMatch[], live: readonly WikiMatch[]): WikiMatch[] {
  const total = (m: WikiMatch) => m.score[0] + m.score[1]
  const held = new Map(file.map(m => [m.id, m]))
  const fresh = live.filter(m => !held.has(m.id) || (m.state !== 'coming' && total(m) > total(held.get(m.id)!)))
  const replaced = new Set(fresh.map(m => m.id))
  return [...fresh, ...file.filter(m => !replaced.has(m.id))].sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0))
}

/** A team as the file last saw it, for a day after its last game. */
export const teamToday = (drafts: Drafts, name: string, asOf: string) => teamAsOf(drafts, name, asOf, lineupAsOf(drafts, name, asOf))
