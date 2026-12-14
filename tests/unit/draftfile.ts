import { Drafts } from '../../src/core/drafts'
import { ROLES } from '../../src/core/pack'

export const dayMs = 86_400_000
export const epoch = '2024-01-01'
export const sides = ['blue', 'red'] as const
export type Side = { team: string; players: string[]; picks: string[]; bans: (string | null)[]; order?: number[] }
export type Game = {
  day: string; match: string; number: number; blue: Side; red: Side; blueFirst: boolean; blueWon: boolean; ordered: boolean
  page?: string; patch?: string; league?: string; region?: string; level?: string
}

const page = 'Test/League'

// The encoder writes the same dictionaries and little-endian columns as pipeline/drafts.py's pack.
export function encode(games: Game[], options?: { reverseTeams?: boolean }): Drafts {
  const champions = [...new Set(games.flatMap(g => sides.flatMap(s => [...g[s].picks, ...g[s].bans.filter((c): c is string => c !== null)])))].sort()
  const teams = [...new Set(games.flatMap(g => sides.map(s => g[s].team)))]
  if (options?.reverseTeams) teams.reverse()
  const players = [...new Set(games.flatMap(g => sides.flatMap(s => g[s].players)))]
  const pages = [...new Set(games.map(g => g.page ?? page))]
  const patches = [...new Set(games.map(g => g.patch ?? '1'))]
  const matches = [...new Set(games.map(g => `=${g.match}`))]
  const leagues = pages.map(p => {
    const ofPage = games.filter(g => (g.page ?? page) === p)
    return [ofPage.find(g => g.league !== undefined)?.league ?? p.split('/')[0], ofPage.find(g => g.region !== undefined)?.region ?? '', ofPage.find(g => g.level !== undefined)?.level ?? '']
  })
  const header = new TextEncoder().encode(JSON.stringify({ asOf: '2026-01-02', epoch, source: 'test', games: games.length, champions, teams, players, pages, leagues, patches, matches }))
  const wide: number[][] = [
    games.map(g => (Date.parse(`${g.day}T00:00:00Z`) - Date.parse(`${epoch}T00:00:00Z`)) / dayMs),
    games.map(g => pages.indexOf(g.page ?? page)), games.map(g => matches.indexOf(`=${g.match}`)),
    ...sides.map(s => games.map(g => teams.indexOf(g[s].team))),
    ...sides.flatMap(s => ROLES.map((_, r) => games.map(g => players.indexOf(g[s].players[r])))),
  ]
  const drafter = (g: Game, first: boolean) => g[g.blueFirst === first ? 'blue' : 'red']
  // Each entry is an index into the side's role-ordered picks, in draft order.
  const roleOrder = (g: Game, first: boolean) => {
    const order = drafter(g, first).order ?? (g.ordered ? [4, 3, 2, 1, 0] : [0, 1, 2, 3, 4])
    if (order.length !== 5 || [0, 1, 2, 3, 4].some(role => !order.includes(role))) throw new Error('Invalid role order')
    return order
  }
  const orders = [true, false].map(first => games.map(g => roleOrder(g, first)))
  const narrow: number[][] = [
    games.map(g => g.number), games.map(g => patches.indexOf(g.patch ?? '1')),
    games.map(g => Number(g.blueFirst) | (Number(g.blueWon) << 1) | (Number(g.ordered) << 2)),
    ...[true, false].flatMap(first => ROLES.map((_, i) => games.map(g => {
      const ban = drafter(g, first).bans[i]
      return ban === null ? 255 : champions.indexOf(ban)
    }))),
    ...[true, false].flatMap((first, d) => ROLES.map((_, i) => games.map((g, index) => champions.indexOf(drafter(g, first).picks[orders[d][index][i]])))),
    ...orders.map(drafterOrders => drafterOrders.map(order => order.reduce((rank, role, i) => rank + order.slice(i + 1).filter(next => next < role).length * [24, 6, 2, 1, 1][i], 0))),
  ]
  const bytes = new Uint8Array(4 + header.length + games.length * (wide.length * 2 + narrow.length))
  const view = new DataView(bytes.buffer)
  view.setUint32(0, header.length, true)
  bytes.set(header, 4)
  let at = 4 + header.length
  for (const column of wide) for (const value of column) { view.setUint16(at, value, true); at += 2 }
  for (const column of narrow) for (const value of column) bytes[at++] = value
  return new Drafts(bytes)
}