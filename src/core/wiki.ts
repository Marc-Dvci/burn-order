import { ROLES, type Kind, type Role, type Showcase, type ShowcaseGame } from './pack'
import type { LibraryPlayer, LibraryTeam } from './library'
import { ORDER } from './series'

/**
 * Leaguepedia, read live from the browser through the wiki's public Cargo API (CC BY-SA 3.0): a team's
 * schedule (played, live and coming matches), the drafts of any series, and every player's stage games
 * before any day. A series loads with each player's pool as it stood when the series began, by the
 * league library's rule (`pipeline/library.py`), so the boards read it the way they read the showcase.
 */

export const WIKI_API = 'https://lol.fandom.com/api.php'
export const WIKI_SOURCE = 'Leaguepedia' as const
/** Rows per Cargo page, the API's ceiling for anonymous reads. */
const PAGE = 500
/** A player's pool keeps the champions played most, as in the league library. */
export const POOL_CAP = 20
/** Days of stage games behind a pool, as in the league library. */
export const POOL_DAYS = 365
/** A missing ban (a team let the timer run out) keeps its slot in the draft. */
export const NO_BAN = 'No ban'

const LP_ROLE: Record<string, Role> = { Top: 'top', Jungle: 'jungle', Mid: 'mid', Bot: 'bot', Support: 'support' }

export type WikiRow = Record<string, string>
export type Query = { tables: string; fields: string; where: string; order_by?: string; limit?: number }
export type WikiOptions = {
  fetch?: typeof fetch
  signal?: AbortSignal
  /** Called when Leaguepedia asks for a pause, with the seconds before the next try. */
  onWait?: (seconds: number) => void
  sleep?: (ms: number) => Promise<void>
}

/** A string literal for a Cargo where clause. */
export const quote = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

export function queryUrl(query: Query, offset = 0): string {
  const params = new URLSearchParams({
    action: 'cargoquery', format: 'json', origin: '*',
    tables: query.tables, fields: query.fields, where: query.where,
    limit: String(query.limit ?? PAGE), offset: String(offset),
  })
  if (query.order_by) params.set('order_by', query.order_by)
  return `${WIKI_API}?${params}`
}

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
  const t = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
})

/** Waits before each retry after Leaguepedia asks for a pause, in seconds. */
export const BACKOFF = [2, 5, 10, 20, 30]

/**
 * Every row a query matches, page by page. Cargo names a field `DateTime UTC` when it is asked for
 * `DateTime_UTC`; rows come back with the spaced names, so readers below use those.
 */
export async function cargo(query: Query, options: WikiOptions = {}, maxRows = 4000): Promise<WikiRow[]> {
  const get = options.fetch ?? fetch
  const sleep = options.sleep ?? ((ms: number) => pause(ms, options.signal))
  const limit = query.limit ?? PAGE
  const out: WikiRow[] = []
  for (let offset = 0; offset < maxRows; offset += limit) {
    let page: WikiRow[] | null = null
    for (let attempt = 0; page === null; attempt++) {
      let body: { cargoquery?: { title: WikiRow }[]; error?: { code?: string; info?: string } }
      try {
        const response = await get(queryUrl({ ...query, limit }, offset), { signal: options.signal })
        if (!response.ok) throw new WikiError(`Leaguepedia answered ${response.status}.`)
        body = await response.json() as typeof body
      } catch (reason) {
        if ((reason as Error).name === 'AbortError') throw reason
        if (attempt >= 2) throw reason instanceof WikiError ? reason : new WikiError('Leaguepedia could not be reached.')
        await sleep(1000 * (attempt + 1))
        continue
      }
      if (body.error) {
        if (body.error.code !== 'ratelimited' || attempt >= BACKOFF.length) throw new WikiError(body.error.code === 'ratelimited' ? 'Leaguepedia is busy. Try again in a minute.' : `Leaguepedia: ${body.error.info ?? body.error.code}`)
        options.onWait?.(BACKOFF[attempt])
        await sleep(BACKOFF[attempt] * 1000)
        continue
      }
      page = (body.cargoquery ?? []).map(r => r.title)
    }
    out.push(...page)
    if (page.length < limit) break
  }
  return out
}

export class WikiError extends Error {
  override name = 'WikiError'
}

/** "LCS/2026 Season/Spring Playoffs" reads "LCS 2026 Spring Playoffs". */
export function eventName(page: string): string {
  return page.replace(/\bSeason\b/g, '').replace(/\//g, ' ').replace(/\s+/g, ' ').trim()
}

const day = (stamp: string | undefined) => (stamp ?? '').slice(0, 10)
const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

export type MatchState = 'played' | 'live' | 'coming'
export type WikiMatch = {
  id: string
  page: string
  event: string
  round: string
  /** UTC, "YYYY-MM-DD HH:MM:SS". */
  start: string
  teams: [string, string]
  score: [number, number]
  bestOf: 3 | 5
  state: MatchState
}

/** One schedule row as a match; Bo1 games carry no Fearless series and are left out. */
export function matchOf(row: WikiRow, now: string): WikiMatch | null {
  const bestOf = Number(row.BestOf)
  if (bestOf !== 3 && bestOf !== 5) return null
  const score: [number, number] = [Number(row.Team1Score) || 0, Number(row.Team2Score) || 0]
  const needed = Math.ceil(bestOf / 2)
  const start = row['DateTime UTC'] ?? ''
  const done = !!row.Winner || score.some(s => s >= needed)
  const state: MatchState = done ? 'played' : score[0] + score[1] > 0 || (start && start <= now) ? 'live' : 'coming'
  return {
    id: row.MatchId, page: row.OverviewPage ?? '', event: eventName(row.OverviewPage ?? ''), round: row.Tab || row.Round || '',
    start, teams: [row.Team1, row.Team2], score, bestOf, state,
  }
}

/** A team's Bo3 and Bo5 matches from a day on, newest first, coming ones included. */
export async function schedule(team: string, from: string, options: WikiOptions = {}, now = new Date().toISOString().replace('T', ' ').slice(0, 19)): Promise<WikiMatch[]> {
  const rows = await cargo({
    tables: 'MatchSchedule',
    fields: 'MatchId,OverviewPage,Team1,Team2,Team1Score,Team2Score,BestOf,DateTime_UTC,Winner,Tab,Round',
    where: `(Team1=${quote(team)} OR Team2=${quote(team)}) AND DateTime_UTC >= ${quote(from)}`,
    order_by: 'DateTime_UTC DESC',
    limit: 120,
  }, options, 120)
  return rows.map(r => matchOf(r, now)).filter((m): m is WikiMatch => !!m && !!m.id && !!m.teams[0] && !!m.teams[1])
}

/** A player as Leaguepedia links them, without the disambiguation: "Faker (Lee Sang-hyeok)" gives "Faker". */
export const displayName = (link: string) => link.split(' (')[0].trim()

type StageRow = { link: string; role: Role; champion: string; game: string }

function stageRows(rows: readonly WikiRow[]): StageRow[] {
  const out: StageRow[] = []
  for (const r of rows) {
    const role = LP_ROLE[r.Role ?? '']
    if (role && r.Link && r.Champion && r.GameId) out.push({ link: r.Link, role, champion: r.Champion, game: r.GameId })
  }
  return out
}

/**
 * A player's pool in a role: [champion, stage games], most played first, at most POOL_CAP. A player with no
 * games in the role (new to it) gets the pool of all their roles. The Python twin is `champion_pool`.
 */
export function championPool(rows: readonly StageRow[], link: string, role: Role): [string, number][] {
  const mine = rows.filter(r => r.link === link)
  const scope = mine.some(r => r.role === role) ? mine.filter(r => r.role === role) : mine
  const games = new Map<string, Set<string>>()
  for (const r of scope) {
    if (!games.has(r.champion)) games.set(r.champion, new Set())
    games.get(r.champion)!.add(r.game)
  }
  return [...games].map(([c, g]) => [c, g.size] as [string, number])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, POOL_CAP)
}

/** Every stage game the players played in the POOL_DAYS before a day (exclusive). */
export async function stageGames(links: readonly string[], before: string, options: WikiOptions = {}): Promise<WikiRow[]> {
  if (!links.length) return []
  return cargo({
    tables: 'ScoreboardPlayers',
    fields: 'GameId,Link,Role,Champion,DateTime_UTC',
    where: `Link IN (${links.map(quote).join(',')}) AND DateTime_UTC >= ${quote(shiftDay(before, -POOL_DAYS))} AND DateTime_UTC < ${quote(before)}`,
    order_by: 'DateTime_UTC,GameId',
  }, options)
}

const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'team'
/** A loaded team's id: the team and the day its pools stand at, so two loads of one team never mix. */
export const wikiTeamId = (name: string, asOf: string) => `wiki:${slug(name)}@${asOf}`

/** A team with its five players and their pools as of a day, from the players' stage games before it. */
export function teamFrom(name: string, league: string, lineup: Partial<Record<Role, string>>, history: readonly WikiRow[], asOf: string): LibraryTeam {
  const rows = stageRows(history)
  const players: Partial<Record<Role, LibraryPlayer>> = {}
  for (const role of ROLES) {
    const link = lineup[role]
    if (!link) continue
    const inRole = new Set(rows.filter(r => r.link === link && r.role === role).map(r => r.game))
    players[role] = { name: displayName(link), games: inRole.size, pool: championPool(rows, link, role) }
  }
  const games = new Set(rows.filter(r => Object.values(lineup).includes(r.link)).map(r => r.game)).size
  return { id: wikiTeamId(name, asOf), name: displayName(name), league, region: '', games, last: asOf, players, source: WIKI_SOURCE, asOf }
}

/** For each team, the player who played each role most in a set of games, the earliest game breaking ties. */
export function lineups(rows: readonly WikiRow[]): Record<string, Partial<Record<Role, string>>> {
  const count = new Map<string, Map<Role, Map<string, { n: number; first: string }>>>()
  for (const r of rows) {
    const role = LP_ROLE[r.Role ?? '']
    if (!role || !r.Team || !r.Link) continue
    const team = count.get(r.Team) ?? new Map()
    count.set(r.Team, team)
    const byRole = team.get(role) ?? new Map()
    team.set(role, byRole)
    const seen = byRole.get(r.Link) ?? { n: 0, first: r.GameId ?? '' }
    byRole.set(r.Link, { n: seen.n + 1, first: seen.first < (r.GameId ?? '') ? seen.first : r.GameId ?? '' })
  }
  const out: Record<string, Partial<Record<Role, string>>> = {}
  for (const [team, byRole] of count) {
    out[team] = {}
    for (const [role, players] of byRole) {
      out[team][role] = [...players].sort((a, b) => b[1].n - a[1].n || (a[1].first < b[1].first ? -1 : 1))[0][0]
    }
  }
  return out
}

/**
 * One game's 20 actions in tournament order from Leaguepedia's pick-and-ban row. In that table Team1 is the
 * team that drafted first (under 2026's First Selection it can be on either side; the scoreboard's Team1 is
 * the blue side), and each team's bans and picks are listed in the order it made them.
 */
export function draftOf(row: WikiRow, ids: Record<string, string>): ShowcaseGame['draft'] {
  const slots = { F: 'Team1', S: 'Team2' } as const
  const next = { F: { ban: 0, pick: 0 }, S: { ban: 0, pick: 0 } }
  return ORDER.map(([kind, who]) => {
    const n = ++next[who][kind]
    const raw = (row[`${slots[who]}${kind === 'ban' ? 'Ban' : 'Pick'}${n}`] ?? '').trim()
    const champion = kind === 'ban' && (!raw || raw === 'None' || raw === 'Loss of Ban') ? NO_BAN : raw
    return [ids[row[slots[who]]], kind, champion] as [string, Kind, string]
  })
}

/** A series loaded from Leaguepedia, in the showcase's shape so it replays the same way. */
export type WikiRecord = Showcase & { source: typeof WIKI_SOURCE; matchId: string }

export type Loaded = {
  record: WikiRecord
  teams: LibraryTeam[]
  /** Stage games read for the pools. */
  stageGames: number
}

export type Step = 'drafts' | 'pools'

/**
 * A played (or live) series: its finished games with their drafts, sides, first drafters and winners, and both
 * teams with their pools as of the day the series began.
 */
export async function loadSeries(match: WikiMatch, options: WikiOptions = {}, onStep?: (step: Step, detail?: number) => void): Promise<Loaded> {
  onStep?.('drafts')
  const id = quote(match.id)
  const draftRows = await cargo({
    tables: 'PicksAndBansS7',
    fields: 'GameId,MatchId,N_GameInMatch,Team1,Team2,Winner,' + ['Team1', 'Team2'].flatMap(t => [1, 2, 3, 4, 5].flatMap(n => [`${t}Ban${n}`, `${t}Pick${n}`])).join(','),
    where: `MatchId=${id}`,
    order_by: 'N_GameInMatch',
  }, options)
  const gameRows = await cargo({
    tables: 'ScoreboardGames',
    fields: 'GameId,MatchId,N_GameInMatch,Team1,Team2,WinTeam,Patch,DateTime_UTC,Tournament',
    where: `MatchId=${id}`,
    order_by: 'N_GameInMatch',
  }, options)
  const playerRows = await cargo({
    tables: 'ScoreboardPlayers',
    fields: 'GameId,Link,Team,Role,Champion,DateTime_UTC',
    where: `MatchId=${id}`,
  }, options)
  const asOf = day(gameRows[0]?.['DateTime UTC']) || day(match.start)
  const lineup = lineups(playerRows)
  const links = [...new Set(Object.values(lineup).flatMap(l => Object.values(l)).filter((l): l is string => !!l))]
  onStep?.('pools', links.length)
  const history = await stageGames(links, asOf, options)
  const league = match.page.split('/')[0]
  const teams = match.teams.map(name => teamFrom(name, league, lineup[name] ?? {}, history, asOf))
  const ids = Object.fromEntries(match.teams.map((name, i) => [name, teams[i].id]))
  const games: ShowcaseGame[] = []
  for (const g of gameRows) {
    const number = Number(g['N GameInMatch'])
    const draft = draftRows.find(d => Number(d['N GameInMatch']) === number)
    const winner = ids[g.WinTeam]
    if (!draft || !winner || !ids[g.Team1] || !ids[g.Team2] || !ids[draft.Team1] || !ids[draft.Team2]) break
    if (games.length + 1 !== number) break
    const players: ShowcaseGame['players'] = {}
    for (const r of playerRows.filter(p => p.GameId === g.GameId)) {
      const role = LP_ROLE[r.Role ?? '']
      if (role && ids[r.Team]) players[r.Link] = [ids[r.Team], role, r.Champion]
    }
    const actions = draftOf(draft, ids)
    if (actions.some(([, kind, champion]) => kind === 'pick' && !champion)) break
    games.push({
      number,
      sides: { [ids[g.Team1]]: 'blue', [ids[g.Team2]]: 'red' },
      first: ids[draft.Team1],
      winner,
      draft: actions,
      players,
    })
  }
  const patch = gameRows.map(g => g.Patch).filter(Boolean).pop() ?? ''
  return {
    record: {
      seriesId: `wiki:${match.id}`, matchId: match.id, source: WIKI_SOURCE,
      event: match.event, stage: match.round, date: asOf, patch, bestOf: match.bestOf,
      teams: teams.map(t => t.id), names: Object.fromEntries(teams.map(t => [t.id, t.name])), games,
    },
    teams,
    stageGames: new Set(history.map(r => r.GameId)).size,
  }
}

/** A team as it stands on a day: the line-up of its latest game before it, and those players' pools. */
export async function teamToday(name: string, asOf: string, options: WikiOptions = {}): Promise<{ team: LibraryTeam; stageGames: number }> {
  const latest = await cargo({
    tables: 'ScoreboardPlayers',
    fields: 'GameId,Link,Team,Role,Champion,DateTime_UTC,OverviewPage',
    where: `Team=${quote(name)} AND DateTime_UTC < ${quote(asOf)}`,
    order_by: 'DateTime_UTC DESC',
    limit: 10,
  }, options, 10)
  const game = latest[0]?.GameId
  const lineup = lineups(latest.filter(r => r.GameId === game))[name] ?? {}
  const history = await stageGames(Object.values(lineup).filter((l): l is string => !!l), asOf, options)
  const league = (latest[0]?.OverviewPage ?? '').split('/')[0]
  return { team: teamFrom(name, league, lineup, history, asOf), stageGames: new Set(history.map(r => r.GameId)).size }
}
