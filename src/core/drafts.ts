import { ROLES, type Kind, type Role } from './pack'
import { ORDER } from './series'

/**
 * Every pro draft on Leaguepedia since January 2025, read whole from `data/drafts.bin` (written by
 * `pipeline/drafts.py`; CC BY-SA 3.0). A game is 57 bytes in columns, so counting over all of them takes
 * milliseconds, and everything the app says about a team can be counted again as of any day.
 */

export const DRAFTS_URL = () => new URL('data/drafts.bin', document.baseURI).href

/** A ban that was not made, in a champion column. */
export const NONE = 255
const DAY = 86_400_000

/** One team in one game. Bans and picks are in the order it made them, when the order is known. */
export type DraftSide = {
  team: string
  /** Names as Leaguepedia links them. */
  players: Record<Role, string>
  champions: Record<Role, string>
  bans: (string | null)[]
  picks: string[]
}

export type DraftGame = {
  match: string
  page: string
  number: number
  day: string
  patch: string
  blue: DraftSide
  red: DraftSide
  first: 'blue' | 'red'
  winner: 'blue' | 'red'
  /** False when only the bans and picks are known, not the order they were made in. */
  ordered: boolean
}

type Header = {
  asOf: string
  epoch: string
  source: string
  games: number
  champions: string[]
  teams: string[]
  players: string[]
  pages: string[]
  /** Page -> league, region, tournament level. */
  leagues: [string, string, string][]
  patches: string[]
  matches: string[]
}

const SIDES = ['blue', 'red'] as const
const DRAFTERS = ['F', 'S'] as const
const WIDE = ['day', 'page', 'match', 'blue', 'red', ...SIDES.flatMap(s => ROLES.map(r => `${s}-${r}` as const))] as const
const NARROW = ['number', 'patch', 'flags', ...(['ban', 'pick'] as const).flatMap(k => DRAFTERS.flatMap(w => [0, 1, 2, 3, 4].map(i => `${k}${w}${i}` as const))), 'rolesF', 'rolesS'] as const

/** The 120 ways five picks go to five roles, in the order Python's `permutations(range(5))` lists them. */
const PERMUTATIONS: readonly (readonly number[])[] = (() => {
  const out: number[][] = []
  const walk = (chosen: number[]) => {
    if (chosen.length === 5) { out.push(chosen); return }
    for (let i = 0; i < 5; i++) if (!chosen.includes(i)) walk([...chosen, i])
  }
  walk([])
  return out
})()

/** A player as the pools count them: the link without its disambiguation, in lower case (`player_key` in Python). */
export const playerKey = (link: string) => link.split(' (')[0].trim().toLowerCase()

/** "LCS" for "LCS/2026 Season/Spring Season": the region the forecast reads a team in. */
export const regionOf = (page: string) => page.split('/')[0]

export class Drafts {
  /** The first day not in the file. */
  readonly asOf: string
  readonly size: number
  readonly champions: readonly string[]
  readonly teams: readonly string[]
  readonly pages: readonly string[]
  readonly leagues: readonly (readonly [string, string, string])[]
  private readonly links: readonly string[]
  private readonly keys: readonly string[]
  private readonly header: Header
  private readonly wide: Record<string, Uint16Array>
  private readonly narrow: Record<string, Uint8Array>
  private readonly epoch: number
  private ofTeam: Map<string, number[]> | null = null
  private ofPlayer: Map<string, number[]> | null = null
  private ofMatch: Map<string, number[]> | null = null

  /** The file's bytes once decompressed. */
  constructor(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const length = view.getUint32(0, true)
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Header
    const n = header.games
    if (bytes.byteLength !== 4 + length + n * (2 * WIDE.length + NARROW.length)) throw new Error('The draft file is cut or damaged.')
    let at = 4 + length
    this.wide = Object.fromEntries(WIDE.map(name => {
      const column = new Uint16Array(n)
      for (let i = 0; i < n; i++) column[i] = view.getUint16(at + 2 * i, true)
      at += 2 * n
      return [name, column]
    }))
    this.narrow = Object.fromEntries(NARROW.map(name => {
      const column = bytes.slice(at, at + n)
      at += n
      return [name, column]
    }))
    this.header = header
    this.epoch = Date.parse(`${header.epoch}T00:00:00Z`)
    this.asOf = header.asOf
    this.size = n
    this.champions = header.champions
    this.teams = header.teams
    this.pages = header.pages
    this.leagues = header.leagues
    this.links = header.players
    this.keys = header.players.map(playerKey)
  }

  /** The file as it is served: raw deflate. */
  static async read(compressed: ArrayBuffer | Uint8Array): Promise<Drafts> {
    const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    return new Drafts(new Uint8Array(await new Response(stream).arrayBuffer()))
  }

  /** Days since the file's first day, as the day column counts them. */
  dayNumber(iso: string) {
    return Math.round((Date.parse(`${iso}T00:00:00Z`) - this.epoch) / DAY)
  }

  dayOf(game: number) {
    return new Date(this.epoch + this.wide.day[game] * DAY).toISOString().slice(0, 10)
  }

  /** The columns a count over every game reads: numbers into `champions`, `teams` and `pages`. */
  get columns() {
    const w = this.wide
    const b = this.narrow
    return { day: w.day, page: w.page, blue: w.blue, red: w.red, number: b.number, flags: b.flags }
  }

  /** The games before a day are the first ones: how many there are. */
  before(iso: string) {
    const day = this.dayNumber(iso)
    let low = 0
    let high = this.size
    while (low < high) {
      const mid = (low + high) >> 1
      if (this.wide.day[mid] < day) low = mid + 1
      else high = mid
    }
    return low
  }

  blueFirst(game: number) { return (this.narrow.flags[game] & 1) !== 0 }
  blueWon(game: number) { return (this.narrow.flags[game] & 2) !== 0 }
  ordered(game: number) { return (this.narrow.flags[game] & 4) !== 0 }
  number(game: number) { return this.narrow.number[game] }
  page(game: number) { return this.header.pages[this.wide.page[game]] }
  team(game: number, side: 'blue' | 'red') { return this.header.teams[this.wide[side][game]] }
  playerKeyAt(game: number, side: 'blue' | 'red', role: Role) { return this.keys[this.wide[`${side}-${role}`][game]] }
  playerAt(game: number, side: 'blue' | 'red', role: Role) { return this.links[this.wide[`${side}-${role}`][game]] }

  match(game: number) {
    const tail = this.header.matches[this.wide.match[game]]
    return tail.startsWith('=') ? tail.slice(1) : this.page(game) + tail
  }

  /** Whether a side drafted first (F) or second (S). */
  private drafter(game: number, side: 'blue' | 'red'): 'F' | 'S' {
    return this.blueFirst(game) === (side === 'blue') ? 'F' : 'S'
  }

  /** A side's champions as numbers, in role order. */
  byRole(game: number, side: 'blue' | 'red', out: number[] = []): number[] {
    const who = this.drafter(game, side)
    const roles = PERMUTATIONS[this.narrow[`roles${who}`][game]]
    for (let i = 0; i < 5; i++) out[roles[i]] = this.narrow[`pick${who}${i}`][game]
    return out
  }

  /** A side's bans as numbers, in the order it made them; NONE where it made none. */
  bansOf(game: number, side: 'blue' | 'red'): number[] {
    const who = this.drafter(game, side)
    return [0, 1, 2, 3, 4].map(i => this.narrow[`ban${who}${i}`][game])
  }

  /** The 20 actions in tournament order as numbers: [kind, drafter's side, champion or NONE]. */
  actions(game: number): [Kind, 'blue' | 'red', number][] {
    const made = { F: { ban: 0, pick: 0 }, S: { ban: 0, pick: 0 } }
    const side = { F: this.blueFirst(game) ? 'blue' : 'red', S: this.blueFirst(game) ? 'red' : 'blue' } as const
    return ORDER.map(([kind, who]) => [kind, side[who], this.narrow[`${kind}${who}${made[who][kind]++}`][game]])
  }

  game(index: number): DraftGame {
    const side = (which: 'blue' | 'red'): DraftSide => {
      const who = this.drafter(index, which)
      const champions = this.byRole(index, which)
      return {
        team: this.team(index, which),
        players: Object.fromEntries(ROLES.map(r => [r, this.playerAt(index, which, r)])) as Record<Role, string>,
        champions: Object.fromEntries(ROLES.map((r, i) => [r, this.champions[champions[i]]])) as Record<Role, string>,
        bans: this.bansOf(index, which).map(c => (c === NONE ? null : this.champions[c])),
        picks: [0, 1, 2, 3, 4].map(i => this.champions[this.narrow[`pick${who}${i}`][index]]),
      }
    }
    return {
      match: this.match(index), page: this.page(index), number: this.number(index), day: this.dayOf(index),
      patch: this.header.patches[this.narrow.patch[index]], blue: side('blue'), red: side('red'),
      first: this.blueFirst(index) ? 'blue' : 'red', winner: this.blueWon(index) ? 'blue' : 'red', ordered: this.ordered(index),
    }
  }

  private indexed<T extends string>(held: Map<T, number[]>, key: T, game: number) {
    const list = held.get(key)
    if (list) { if (list[list.length - 1] !== game) list.push(game) } else held.set(key, [game])
  }

  /** A team's games, oldest first, by its full Leaguepedia name. */
  gamesOf(team: string): readonly number[] {
    if (!this.ofTeam) {
      this.ofTeam = new Map()
      for (let g = 0; g < this.size; g++) for (const side of SIDES) this.indexed(this.ofTeam, this.team(g, side), g)
    }
    return this.ofTeam.get(team) ?? []
  }

  /** A player's games, oldest first, by `playerKey`. */
  gamesOfPlayer(key: string): readonly number[] {
    if (!this.ofPlayer) {
      this.ofPlayer = new Map()
      for (let g = 0; g < this.size; g++) for (const side of SIDES) for (const role of ROLES) this.indexed(this.ofPlayer, this.playerKeyAt(g, side, role), g)
    }
    return this.ofPlayer.get(key) ?? []
  }

  /** A match's games in order of their number. */
  gamesOfMatch(match: string): readonly number[] {
    if (!this.ofMatch) {
      this.ofMatch = new Map()
      for (let g = 0; g < this.size; g++) this.indexed(this.ofMatch, this.match(g), g)
      for (const list of this.ofMatch.values()) list.sort((a, b) => this.number(a) - this.number(b))
    }
    return this.ofMatch.get(match) ?? []
  }

  /** The league and region of the tournament where some games were mostly played, first-tier tournaments first. */
  homeOf(games: readonly number[]): readonly [string, string] {
    const { page } = this.wide
    const played = new Map<number, number>()
    for (const g of games) played.set(page[g], (played.get(page[g]) ?? 0) + 1)
    const [home] = [...played].sort((a, b) => Number(this.leagues[a[0]][2] !== 'Primary') - Number(this.leagues[b[0]][2] !== 'Primary')
      || b[1] - a[1] || (this.pages[a[0]] < this.pages[b[0]] ? -1 : 1))[0] ?? []
    return home === undefined ? ['', ''] : [this.leagues[home][0], this.leagues[home][1]]
  }

  /** The side a team was on in one of its games. */
  sideOf(game: number, team: string): 'blue' | 'red' {
    return this.team(game, 'blue') === team ? 'blue' : 'red'
  }
}

/**
 * A complete multi-game series between two teams in which no champion is picked twice: hard Fearless, the rule of the
 * studies (`fearless_series` in pipeline/dry_pools.py).
 */
export function isFearless(drafts: Drafts, games: readonly number[]): boolean {
  if (games.length < 2 || games.some((g, i) => drafts.number(g) !== i + 1)) return false
  const pair = (g: number) => [drafts.team(g, 'blue'), drafts.team(g, 'red')].sort().join('|')
  if (games.some(g => pair(g) !== pair(games[0]))) return false
  const picks = games.flatMap(g => SIDES.flatMap(s => drafts.byRole(g, s, [])))
  return new Set(picks).size === picks.length
}
