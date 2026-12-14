export type Role = 'top' | 'jungle' | 'mid' | 'bot' | 'support'
export const ROLES: readonly Role[] = ['top', 'jungle', 'mid', 'bot', 'support']
export type Kind = 'pick' | 'ban'
export type Counts = Record<string, number>

export type Memory = {
  leagueGames: number
  league: Record<string, Counts>
  region: Record<string, { games: number; pick: Counts; ban: Counts }>
  teams: Record<string, { name: string; games: number; pick: Counts; ban: Counts }>
  players: Record<string, { name: string; games: number; pool: Counts }>
  pairs: { one: Counts; with: Counts; into: Counts }
  rosters: Record<string, Partial<Record<Role, string>>>
  regionOf: Record<string, string>
}

export type Summary = { n: number; mean?: number; ahead?: number; q25?: number; q75?: number }

export type SideMacro = {
  games: number
  startSide: Counts
  startCamp: Counts
  scuttle: Counts
  firstObjective: Counts
  firstObjectiveOurs: number
  firstBlood: number
  firstBloodLane: Counts
  killsByLane: Counts
  deathsByLane: Counts
  gold10: Summary
  gold15: Summary
  killCells: Counts
  jungle315: Counts
  byJungler: Record<string, { n: number; top: number; wins: number }>
}

export type BanTally = { n: number; phase1: number; first: number; g1: number; g3: number }
export type PickTally = { n: number; wins: number; g1: number; g3: number; first: number; role: Role | null }

export type TeamScout = {
  name: string
  region: string
  record: { games: number; wins: number; blue: [number, number]; red: [number, number] }
  numbers: Partial<Record<'g1' | 'g2' | 'g3', number>>
  firstPickOpportunities: number
  banOpportunities: number
  bans: Record<string, BanTally>
  picks: Record<string, PickTally>
  players: Record<string, { role: Role; games: number; pool: [string, number, number][]; name?: string }>
  comfortByGame: Record<string, [number, number]>
  /** The first fifteen minutes on each side, from GRID's positions: LCS and LEC teams. */
  macro?: Record<'blue' | 'red', SideMacro>
  /** Set when the report counts the days before the series rather than GRID's season. */
  days?: number
}

export type ShowcaseGame = {
  number: number
  sides: Record<string, 'blue' | 'red'>
  first: string
  winner: string
  draft: [string, Kind, string][]
  players: Record<string, [string, Role, string]>
}

export type Showcase = {
  seriesId: string
  event: string
  stage: string
  date: string
  patch: string
  bestOf: 3 | 5
  teams: string[]
  names: Record<string, string>
  games: ShowcaseGame[]
}

/** One player's pool: [champion, stage games in the year before, ranked solo-queue games in the 60 days before]. */
export type PoolRow = [string, number, number]
export type PlanHabit = { n: number; share: Record<string, number> }

export type PlansBlock = {
  source: { stage: string; soloq: string }
  pools: Record<string, Partial<Record<Role, { player: string; name: string; pool: PoolRow[] }>>>
  habits: Record<string, Partial<Record<'early' | 'late', PlanHabit>>>
}

export type Pack = {
  asOf: string
  source: { provider: string; series: number; games: number; seasonGames: number; first: string; last: string }
  order: [Kind, 'F' | 'S', string][]
  champions: string[]
  priors: Record<string, Partial<Record<Role, number>>>
  weights: Record<Kind, Record<string, number>>
  memory: Memory
  scout: Record<string, TeamScout>
  league: { comfortByGame: Record<string, [number, number]>; comfortByGameFive: Record<string, [number, number]>; fiveGameSeries: number }
  strength: { elo: Record<string, number>; blue: { a: number; b: number }; games: number }
  grid: number
  showcase: Showcase | null
  plans?: PlansBlock
}
