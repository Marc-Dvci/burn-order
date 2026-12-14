import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Drafts } from '../../src/core/drafts'
import { openingsIn, type Opening } from '../../src/core/openings'
import { ROLES, type Role } from '../../src/core/pack'

const seed = 20261214
const dayMs = 86_400_000
const epoch = '2024-01-01'
const seriesDay = '2026-01-01'
const page = 'Test/League'
const match = `${page}_Final`
const sides = ['blue', 'red'] as const
type SideName = typeof sides[number]
type Side = { team: string; players: string[]; picks: string[]; bans: (string | null)[] }
type Game = { day: string; match: string; number: number; blue: Side; red: Side; blueFirst: boolean; blueWon: boolean; ordered: boolean }
type Options = { substitute: boolean; swap: boolean; reverse: boolean; blueFirst: boolean; blueWon: boolean; ordered: boolean; burnRest: boolean; history: 'full' | 'fourteen' | 'fourProven' }

const pool = (side: number, role: number, champion: number) => `C${side}${role}${champion}`
const player = (side: number, role: number) => `Player${side}${role}`
const date = (offset: number) => new Date(Date.parse(`${seriesDay}T00:00:00Z`) + offset * dayMs).toISOString().slice(0, 10)
const key = (name: string) => name.split(' (')[0].trim().toLowerCase()
const name = (link: string) => link.split(' (')[0].trim()

// The encoder writes the same dictionaries and little-endian columns as pipeline/drafts.py's pack.
function encode(games: Game[]): Drafts {
  const champions = [...new Set(games.flatMap(g => sides.flatMap(s => [...g[s].picks, ...g[s].bans.filter((c): c is string => c !== null)])))].sort()
  const teams = [...new Set(games.flatMap(g => sides.map(s => g[s].team)))]
  const players = [...new Set(games.flatMap(g => sides.flatMap(s => g[s].players)))]
  const matches = [...new Set(games.map(g => `=${g.match}`))]
  const header = new TextEncoder().encode(JSON.stringify({ asOf: '2026-01-02', epoch, source: 'test', games: games.length, champions, teams, players, pages: [page], leagues: [['Test', '', '']], patches: ['1'], matches }))
  const wide: number[][] = [
    games.map(g => (Date.parse(`${g.day}T00:00:00Z`) - Date.parse(`${epoch}T00:00:00Z`)) / dayMs),
    games.map(() => 0), games.map(g => matches.indexOf(`=${g.match}`)),
    ...sides.map(s => games.map(g => teams.indexOf(g[s].team))),
    ...sides.flatMap(s => ROLES.map((_, r) => games.map(g => players.indexOf(g[s].players[r])))),
  ]
  const drafter = (g: Game, first: boolean) => g[g.blueFirst === first ? 'blue' : 'red']
  const narrow: number[][] = [
    games.map(g => g.number), games.map(() => 0),
    games.map(g => Number(g.blueFirst) | (Number(g.blueWon) << 1) | (Number(g.ordered) << 2)),
    ...[true, false].flatMap(first => ROLES.map((_, i) => games.map(g => {
      const ban = drafter(g, first).bans[i]
      return ban === null ? 255 : champions.indexOf(ban)
    }))),
    ...[true, false].flatMap(first => ROLES.map((_, i) => games.map(g => champions.indexOf(drafter(g, first).picks[g.ordered ? 4 - i : i])))),
    ...[true, false].map(() => games.map(g => g.ordered ? 119 : 0)),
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

function scenario(options: Options): Game[] {
  const lineup = (s: number) => ROLES.map((_, r) => `${player(s, r)} (History)`)
  const history: Game[] = []
  // The first game is just outside the year; the next fifteen include its first day.
  for (let i = 0; i < 16; i++) {
    const makeSide = (s: number): Side => ({
      team: s ? 'Beta' : 'Alpha', players: lineup(s),
      picks: ROLES.map((_, r) => pool(s, r, i === 0 ? 0 : (i - 1) % 5)), bans: Array(5).fill(null),
    })
    const blue = makeSide(0)
    if (i === 15 && options.history === 'fourteen') blue.players[3] = 'Rookie (History)'
    if (i > 0 && options.history === 'fourProven') blue.picks[3] = pool(0, 3, i === 15 ? 4 : (i - 1) % 4)
    history.push({ day: date(i === 0 ? -366 : -366 + i), match: `${page}_History${i}`, number: 1, blue, red: makeSide(1), blueFirst: i % 2 === 0, blueWon: true, ordered: options.ordered })
  }
  if (options.substitute) {
    for (let i = 0; i < 15; i++) {
      const blue: Side = { team: 'Gamma', players: ROLES.map((_, r) => r === 3 ? 'Substitute (History)' : `Gamma${r}`), picks: ROLES.map((_, r) => r === 3 ? pool(0, 3, i % 5) : `G${r}${i % 5}`), bans: Array(5).fill(null) }
      const red: Side = { team: 'Delta', players: ROLES.map((_, r) => `Delta${r}`), picks: ROLES.map((_, r) => `D${r}${i % 5}`), bans: Array(5).fill(null) }
      history.push({ day: date(-100 + i), match: `${page}_Sub${i}`, number: 1, blue, red, blueFirst: false, blueWon: false, ordered: options.ordered })
    }
  }
  const games: Game[] = []
  for (let n = 1; n <= 3; n++) {
    const makeSide = (s: number): Side => ({
      team: s ? 'Beta' : 'Alpha', players: ROLES.map((_, r) => `${player(s, r)} (Roster)`),
      picks: ROLES.map((_, r) => `S${n}${s}${r}`), bans: Array(5).fill(null),
    })
    const blue = makeSide(0)
    const red = makeSide(1)
    if (n === 1) {
      for (let r = 0; r < 3; r++) { red.picks[r] = pool(0, 3, r); blue.picks[r] = pool(1, 3, r) }
      if (options.swap) { red.picks[3] = pool(0, 0, 0); red.picks[4] = pool(0, 0, 1) }
      if (options.history === 'fourProven') blue.picks[3] = pool(0, 3, 4)
    }
    if (n === 2) {
      if (options.substitute) blue.players[3] = 'Substitute (Roster)'
      if (options.swap) [blue.players[1], blue.players[3]] = [blue.players[3], blue.players[1]]
      red.picks[0] = pool(0, 3, 3)
      if (options.burnRest && options.history !== 'fourProven') red.picks[1] = pool(0, 3, 4)
    }
    const flipped = options.reverse && n === 2
    games.push({ day: seriesDay, match, number: n, blue: flipped ? red : blue, red: flipped ? blue : red, blueFirst: options.blueFirst, blueWon: options.blueWon, ordered: options.ordered })
  }
  return [...history, ...games]
}

const ORDERED: [kind: 'ban' | 'pick', first: boolean][] = [
  ...[true, false, true, false, true, false].map(f => ['ban', f] as ['ban', boolean]),
  ...[true, false, false, true, true, false].map(f => ['pick', f] as ['pick', boolean]),
  ...[false, true, false, true].map(f => ['ban', f] as ['ban', boolean]),
  ...[false, true, true, false].map(f => ['pick', f] as ['pick', boolean]),
]

// The champions left that nobody had taken when the player's pick came; in these files the fifth role picks first.
function stillOpen(game: Game, side: SideName, left: string[], picked: string): string[] | null {
  if (!game.ordered) return null
  const gone: (string | null)[] = []
  const made = { ban: { true: 0, false: 0 }, pick: { true: 0, false: 0 } }
  for (const [kind, first] of ORDERED) {
    const who: SideName = game.blueFirst === first ? 'blue' : 'red'
    const i = made[kind][`${first}`]++
    const champion = kind === 'ban' ? game[who].bans[i] : game[who].picks[4 - i]
    if (kind === 'pick' && who === side && champion === picked) break
    gone.push(champion)
  }
  return left.filter(c => !gone.includes(c))
}

// Deliberately scan every historical record for each player and role, independently of Drafts' indexes.
function oracle(all: Game[], series: Game[]): Opening[] {
  const picks = series.flatMap(g => sides.flatMap(s => g[s].picks))
  const firstTeams = sides.map(s => series[0][s].team).sort().join('|')
  if (series.length < 2 || series.some((g, i) => g.number !== i + 1 || sides.map(s => g[s].team).sort().join('|') !== firstTeams) || new Set(picks).size !== picks.length) return []
  const day = series[0].day
  const from = Date.parse(`${day}T00:00:00Z`) - 365 * dayMs
  const burned = new Set<string>()
  const result: Opening[] = []
  for (const game of series) {
    for (const side of sides) {
      const other: SideName = side === 'blue' ? 'red' : 'blue'
      const candidates: { role: Role; left: string[]; player: string; picked: string }[] = []
      for (const [r, role] of ROLES.entries()) {
        const link = game[side].players[r]
        const counts = new Map<string, number>()
        for (const old of all) {
          const when = Date.parse(`${old.day}T00:00:00Z`)
          if (when < from || old.day >= day) continue
          for (const oldSide of sides) if (key(old[oldSide].players[r]) === key(link)) {
            const c = old[oldSide].picks[r]
            counts.set(c, (counts.get(c) ?? 0) + 1)
          }
        }
        const proven = [...counts].filter(([, count]) => count >= 2).map(([c]) => c)
        if ([...counts.values()].reduce((a, b) => a + b, 0) >= 15 && proven.length >= 5) {
          candidates.push({ role, player: name(link), picked: game[side].picks[r], left: proven.filter(c => !burned.has(c)).sort() })
        }
      }
      if (candidates.length < 4) continue
      candidates.sort((a, b) => a.left.length - b.left.length || (a.role < b.role ? -1 : a.role > b.role ? 1 : 0))
      const thin = candidates[0]
      if (thin.left.length > 3) continue
      result.push({ match: game.match, game: game.number, day, page, team: game[side].team, other: game[other].team, role: thin.role, player: thin.player, champions: thin.left, taken: thin.left.filter(c => game[other].bans.includes(c)), open: stillOpen(game, side, thin.left, thin.picked), picked: thin.picked, otherWon: (other === 'blue') === game.blueWon })
    }
    for (const side of sides) for (const c of game[side].picks) burned.add(c)
  }
  return result
}

const order = (rows: Opening[]) => [...rows].sort((a, b) => a.game - b.game || (a.team < b.team ? -1 : a.team > b.team ? 1 : 0))
const read = (games: Game[]) => {
  const drafts = encode(games)
  return openingsIn(drafts, drafts.gamesOfMatch(match))
}
const defaults: Options = { substitute: false, swap: false, reverse: false, blueFirst: true, blueWon: true, ordered: true, burnRest: true, history: 'full' }
const options = fc.record({ substitute: fc.boolean(), swap: fc.boolean(), reverse: fc.boolean(), blueFirst: fc.boolean(), blueWon: fc.boolean(), ordered: fc.boolean(), burnRest: fc.boolean(), history: fc.constantFrom('full' as const, 'fourteen' as const, 'fourProven' as const) })

describe('opening properties', () => {
  it('matches a direct history scan on synthetic files', () => {
    fc.assert(fc.property(options, fc.boolean(), fc.boolean(), (opts, banBlue, banRed) => {
      const games = scenario(opts)
      const game = games[games.length - 2]
      const alpha = sides.find(s => game[s].team === 'Alpha')!
      const beta = sides.find(s => game[s].team === 'Beta')!
      if (banBlue) game[alpha].bans[2] = pool(1, 3, 4)
      if (banRed && !opts.burnRest && opts.history !== 'fourProven') game[beta].bans[4] = pool(0, 3, 4)
      expect(order(read(games))).toEqual(order(oracle(games, games.slice(-3))))
    }), { seed, numRuns: 120 })
  })

  it('counts both sides, substitutes, role changes, year boundaries, and missing or unordered bans', () => {
    const games = scenario(defaults)
    const rows = order(read(games))
    expect(rows).toEqual(order(oracle(games, games.slice(-3))))
    expect(rows.find(o => o.team === 'Alpha' && o.game === 2)).toMatchObject({ role: 'bot', player: 'Player03', champions: [pool(0, 3, 3), pool(0, 3, 4)], taken: [] })
    expect(rows.find(o => o.team === 'Alpha' && o.game === 3)?.champions).toEqual([])
    expect(rows.find(o => o.team === 'Beta' && o.game === 2)?.champions).toEqual([pool(1, 3, 3), pool(1, 3, 4)])
    const sub = scenario({ ...defaults, substitute: true, ordered: false, reverse: true })
    expect(order(read(sub))).toEqual(order(oracle(sub, sub.slice(-3))))
    expect(read(sub).find(o => o.team === 'Alpha' && o.game === 2)?.player).toBe('Substitute')
    const swapped = scenario({ ...defaults, swap: true })
    expect(order(read(swapped))).toEqual(order(oracle(swapped, swapped.slice(-3))))
    // Three established players remain, including a top laner with only three left.
    expect(read(swapped).some(o => o.team === 'Alpha' && o.game === 2)).toBe(false)
    for (const history of ['fourteen', 'fourProven'] as const) {
      const short = scenario({ ...defaults, history })
      expect(order(read(short))).toEqual(order(oracle(short, short.slice(-3))))
      expect(read(short).some(o => o.team === 'Alpha')).toBe(false)
    }
    const tied = scenario(defaults)
    tied[tied.length - 3].red.picks[2] = pool(0, 0, 0)
    tied[tied.length - 3].red.picks[3] = pool(0, 0, 1)
    expect(order(read(tied))).toEqual(order(oracle(tied, tied.slice(-3))))
    expect(read(tied).find(o => o.team === 'Alpha' && o.game === 2)).toMatchObject({ role: 'bot', champions: [pool(0, 3, 2), pool(0, 3, 3), pool(0, 3, 4)] })
  })

  it('rejects repeated champions even when the rest of the series has openings', () => {
    fc.assert(fc.property(options, opts => {
      const games = scenario(opts)
      games[games.length - 1].blue.picks[0] = games[games.length - 3].red.picks[0]
      expect(oracle(games, games.slice(-3))).toEqual([])
      expect(read(games)).toEqual([])
    }), { seed: seed + 1, numRuns: 50 })
  })

  it('only takes remaining champions and never leaves an earlier pick', () => {
    fc.assert(fc.property(options, opts => {
      const games = scenario(opts)
      const series = games.slice(-3)
      for (const opening of read(games)) {
        const earlier = series.filter(g => g.number < opening.game).flatMap(g => sides.flatMap(s => g[s].picks))
        expect(opening.taken.every(c => opening.champions.includes(c))).toBe(true)
        expect(opening.champions.every(c => !earlier.includes(c))).toBe(true)
      }
    }), { seed: seed + 2, numRuns: 120 })
  })

  it('adding an opposing ban moves exactly that remaining champion into taken', () => {
    fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (reverse, blueFirst, ordered) => {
      const games = scenario({ ...defaults, reverse, blueFirst, ordered, burnRest: false })
      const before = order(read(games))
      const opening = before.find(o => o.team === 'Alpha' && o.game === 2)!
      expect(opening.champions).toEqual([pool(0, 3, 3), pool(0, 3, 4)])
      const champion = pool(0, 3, 4)
      const game = games[games.length - 2]
      const opponent = sides.find(s => game[s].team === opening.other)!
      expect(game[opponent].bans[0]).toBeNull()
      expect(sides.every(s => !game[s].picks.includes(champion))).toBe(true)
      game[opponent].bans[0] = champion
      const after = order(read(games))
      // a first ban is always made before the player's pick
      const expected = before.map(o => o === opening ? { ...o, taken: [champion], open: o.open && o.open.filter(c => c !== champion) } : o)
      expect(after).toEqual(expected)
    }), { seed: seed + 3, numRuns: 40 })
  })
})