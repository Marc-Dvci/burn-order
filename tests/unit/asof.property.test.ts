import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import model from '../../src/data/forecast.json'
import { loadPlayed, merged } from '../../src/core/archive'
import { basisFor, ratings, reportFor } from '../../src/core/asof'
import { isFearless } from '../../src/core/drafts'
import { libraryFrom, lineupAsOf, playerAsOf, twinOf, type LibraryTeam } from '../../src/core/library'
import { ROLES, type BanTally, type Counts, type Pack, type PickTally, type Role } from '../../src/core/pack'
import { TRAITS, type Plan } from '../../src/core/plans'
import { isWikiRecord } from '../../src/core/prep'
import { current, fromShowcase, isOver, open, ORDER, record, replay, wins } from '../../src/core/series'
import { NO_BAN, type WikiMatch } from '../../src/core/wiki'
import { dayMs, encode, sides, type Game, type Side } from './draftfile'

const seed = 20261214
const runs = { seed, numRuns: 60 }
const champions = ['Aatrox', 'Ahri', 'Akali', 'Alistar', 'Annie', 'Ashe', 'Azir', 'Braum', 'Caitlyn', 'Camille', 'Darius', 'Diana', 'Ezreal', 'Fiora', 'Galio', 'Garen', 'Gnar', 'Gragas', 'Hecarim', 'Janna', 'Jarvan IV', 'Jax', 'Jhin', 'Jinx', 'Kaisa', 'Karma', 'Kennen', "Kha'Zix", 'Lee Sin', 'Leona', 'Lulu', 'Lux', 'Maokai', 'Nautilus', 'Orianna', 'Rakan', 'Renekton', 'Sejuani', 'Syndra', 'Thresh']
const pages = ['LCK/Season/Spring', 'LEC/Season/Summer', 'LCK/Season/Playoffs']
const names = ['Alpha', 'Beta', 'Gamma', 'Delta']
const plan = (id: string, roles: Role[], count: number, tag: string): Plan => ({
  id, name: id, short: id, does: '', choices: [],
  requires: [{ id, label: id, roles, count, test: { tag: [tag] }, evidence: 'tag' }],
})
const plans = [plan('top-fighter', ['top'], 1, 'fighter'), plan('two-tanks', [...ROLES], 2, 'tank')]
const date = (day: string, offset: number) => new Date(Date.parse(`${day}T00:00:00Z`) + offset * dayMs).toISOString().slice(0, 10)
const code = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const keyOf = (name: string) => name.split(' (')[0].trim().toLowerCase()
const order = fc.shuffledSubarray([0, 1, 2, 3, 4], { minLength: 5, maxLength: 5 })
const spec = fc.record({
  picks: fc.shuffledSubarray(champions, { minLength: 20, maxLength: 20 }),
  blueOrder: order, redOrder: order,
  bans: fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }),
  blueFirst: fc.boolean(), blueWon: fc.boolean(), ordered: fc.boolean(),
  flip: fc.boolean(), substitute: fc.boolean(), swap: fc.boolean(),
  page: fc.integer({ min: 0, max: pages.length - 1 }), patch: fc.integer({ min: 1, max: 4 }),
  number: fc.integer({ min: 1, max: 5 }),
})
type Value<T> = T extends fc.Arbitrary<infer U> ? U : never
type Spec = Value<typeof spec>
const scenario = fc.record({
  shift: fc.integer({ min: -100, max: 100 }),
  specs: fc.array(spec, { minLength: 20, maxLength: 20 }),
  replacements: fc.array(spec, { minLength: 2, maxLength: 2 }),
})

function makeGame(day: string, n: number, value: Spec, replacement = false): Game {
  const teams = n === 5 || n === 10 ? ['Gamma', 'Delta'] : ['Alpha', 'Beta']
  const makeSide = (i: number): Side => {
    const team = teams[i]
    const players = ROLES.map((_, r) => `${team}${r}${value.substitute && r === 2 ? 'Sub' : ''} (Roster)`)
    if (value.swap) [players[0], players[1]] = [players[1], players[0]]
    return {
      team, players: replacement ? players.map(p => `Future${p}`) : players,
      picks: value.picks.slice(i * 5, i * 5 + 5).map(c => replacement ? `Future${c}` : c),
      bans: value.picks.slice(10 + i * 5, 15 + i * 5).map((c, r) => value.bans[i * 5 + r] ? (replacement ? `Future${c}` : c) : null),
      order: i ? value.redOrder : value.blueOrder,
    }
  }
  const a = makeSide(0)
  const b = makeSide(1)
  return {
    day, match: `Match${n}${replacement ? 'Replacement' : ''}`, number: value.number,
    blue: value.flip ? b : a, red: value.flip ? a : b,
    blueFirst: value.blueFirst, blueWon: value.blueWon, ordered: value.ordered,
    page: pages[value.page], patch: `15.${value.patch}`,
  }
}

function files(input: Value<typeof scenario>) {
  const day = date('2026-07-01', input.shift)
  // Both year-boundary days, enough recent team games for the library, and games on and after the query day.
  const offsets = [-366, -365, -364, -300, -250, -200, -150, -100, -90, -80, -70, -60, -50, -40, -30, -20, -10, -1, 0, 1]
  const games = offsets.map((offset, i) => makeGame(date(day, offset), i, input.specs[i]))
  const past = games.filter(g => g.day < day)
  const future = input.replacements.map((s, i) => makeGame(date(day, i), 18 + i, s, true))
  return { day, games, past, replaced: [...past, ...future] }
}

function team(name: string): LibraryTeam {
  return {
    id: name, name, league: '', region: '', games: 0, last: '',
    players: Object.fromEntries(ROLES.map((role, i) => [role, { name: `${name}${i} (Roster)`, games: 0, pool: [] }])),
  }
}
const teams = [team('Alpha'), team('Beta')]
const add = (counts: Counts, name: string, n = 1) => { counts[name] = (counts[name] ?? 0) + n }
const byFrequency = (counts: Partial<Record<Role, number>>): Role => ROLES.reduce((a, b) => (counts[b] ?? 0) > (counts[a] ?? 0) ? b : a, 'top')
const selected = (games: Game[], day: string) => games.filter(g => g.day < day && g.day >= date(day, -365))

function habits(games: { game: Game; side: Side }[]) {
  const result: Record<string, { n: number; share: Counts }> = {}
  for (const phase of ['early', 'late'] as const) {
    const kept = games.filter(({ game }) => (game.number >= 3) === (phase === 'late'))
    if (!kept.length) continue
    result[phase] = { n: kept.length, share: Object.fromEntries(plans.map(p => {
      const req = p.requires[0]
      const tag = 'tag' in req.test ? req.test.tag[0] : ''
      const n = kept.filter(({ side }) => req.roles.filter(role => TRAITS[side.picks[ROLES.indexOf(role)]]?.tags.includes(tag)).length >= req.count).length
      return [p.id, n / kept.length]
    })) }
  }
  return result
}

function recount(games: Game[], day: string, name: string) {
  const record = { games: 0, wins: 0, blue: [0, 0], red: [0, 0] }
  const numbers: Record<string, number> = {}
  const bans: Record<string, BanTally> = {}
  const picks: Record<string, PickTally & { roles: Partial<Record<Role, number>> }> = {}
  const players: Record<string, { roles: Partial<Record<Role, number>>; pool: Record<string, [number, number]> }> = {}
  const rows: { game: Game; side: Side }[] = []
  let firstPickOpportunities = 0
  let banOpportunities = 0
  for (const game of selected(games, day)) for (const sideName of sides) {
    const side = game[sideName]
    if (side.team !== name) continue
    rows.push({ game, side })
    const won = game.blueWon === (sideName === 'blue')
    const opening = game.ordered && game.blueFirst === (sideName === 'blue')
    const bucket = game.number === 1 ? 'g1' : game.number >= 3 ? 'g3' : 'g2'
    add(numbers, bucket)
    record.games++
    record.wins += Number(won)
    record[sideName][0]++
    record[sideName][1] += Number(won)
    firstPickOpportunities += Number(opening)
    banOpportunities += Number(game.ordered)
    side.bans.forEach((champion, i) => {
      if (champion === null) return
      const t = bans[champion] ??= { n: 0, phase1: 0, first: 0, g1: 0, g3: 0 }
      t.n++
      t.phase1 += Number(game.ordered && i < 3)
      t.first += Number(game.ordered && i === 0)
      if (bucket !== 'g2') t[bucket]++
    })
    side.picks.forEach((champion, i) => {
      const role = ROLES[i]
      const t = picks[champion] ??= { n: 0, wins: 0, first: 0, g1: 0, g3: 0, role: null, roles: {} }
      t.n++
      t.wins += Number(won)
      t.first += Number(opening && i === (side.order ?? [4, 3, 2, 1, 0])[0])
      if (bucket !== 'g2') t[bucket]++
      t.roles[role] = (t.roles[role] ?? 0) + 1
      const p = players[keyOf(side.players[i])] ??= { roles: {}, pool: {} }
      p.roles[role] = (p.roles[role] ?? 0) + 1
      const held = p.pool[champion] ??= [0, 0]
      held[0]++
      held[1] += Number(won)
    })
  }
  const top = <T extends { n: number }>(table: Record<string, T>, limit: number) => Object.fromEntries(Object.entries(table).sort((a, b) => b[1].n - a[1].n || code(a[0], b[0])).slice(0, limit))
  return {
    record, numbers, firstPickOpportunities, banOpportunities,
    bans: top(bans, 24),
    picks: Object.fromEntries(Object.entries(top(picks, 40)).map(([c, { roles, ...t }]) => [c, { ...t, role: byFrequency(roles) }])),
    players: Object.fromEntries(Object.entries(players).map(([key, p]) => [`past:${key}`, {
      role: byFrequency(p.roles), games: Object.values(p.pool).reduce((sum, [n]) => sum + n, 0),
      pool: Object.entries(p.pool).sort((a, b) => b[1][0] - a[1][0] || code(a[0], b[0])).map(([c, [n, w]]) => [c, n, w]),
    }])),
    habits: habits(rows),
  }
}

function closeCounts(actual: Counts, expected: Counts) {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort())
  for (const key of Object.keys(expected)) expect(Math.abs(actual[key] - expected[key])).toBeLessThanOrEqual(Math.abs(expected[key]) * 1e-9)
}

function playerPool(games: Game[], day: string, link: string, role: Role) {
  const byRole: Partial<Record<Role, Counts>> = {}
  for (const game of selected(games, day)) for (const side of sides) game[side].players.forEach((player, i) => {
    if (keyOf(player) === keyOf(link)) add(byRole[ROLES[i]] ??= {}, game[side].picks[i])
  })
  const own = byRole[role]
  const pool: Counts = {}
  for (const counts of own ? [own] : Object.values(byRole)) for (const [c, n] of Object.entries(counts)) add(pool, c, n)
  return {
    name: link.split(' (')[0].trim(), games: own ? Object.values(own).reduce((a, b) => a + b, 0) : 0,
    pool: Object.entries(pool).sort((a, b) => b[1] - a[1] || code(a[0], b[0])).slice(0, 20),
  }
}

describe('as-of properties', () => {
  it('does not expose a team that has only games on the query day', () => {
    const side = (name: string, start: number): Side => ({
      team: name, players: ROLES.map((_, i) => `${name}${i}`),
      picks: champions.slice(start, start + 5), bans: [null, null, null, null, null],
    })
    const day = '2026-07-01'
    const game: Game = { day, match: 'Future', number: 1, blue: side('Future', 0), red: side('Opponent', 5), blueFirst: true, blueWon: true, ordered: true, page: pages[0] }
    const full = basisFor(encode([game]), day, [team('Future')], plans)
    const truncated = basisFor(encode([]), day, [team('Future')], plans)
    expect(full.teams).toEqual(truncated.teams)
  })

  it('does not use games on or after the day, even when those games are replaced', () => {
    fc.assert(fc.property(scenario, input => {
      const { day, games, past, replaced } = files(input)
      const drafts = [encode(games), encode(past), encode(replaced)]
      const basis = drafts.map(d => {
        const { champions: _, ...rest } = basisFor(d, day, teams, plans)
        return rest
      })
      for (const value of basis.slice(1)) expect(value).toEqual(basis[0])
      for (const name of names) {
        const reports = drafts.map(d => reportFor(d, day, name, plans, team(name)))
        for (const report of reports.slice(1)) {
          expect(report?.scout ?? null).toEqual(reports[0]?.scout ?? null)
          expect(report?.habits ?? null).toEqual(reports[0]?.habits ?? null)
          expect(report?.league() ?? null).toEqual(reports[0]?.league() ?? null)
        }
        const lineups = drafts.map(d => lineupAsOf(d, name, day))
        expect(lineups[1]).toEqual(lineups[0])
        expect(lineups[2]).toEqual(lineups[0])
        for (let r = 0; r < ROLES.length; r++) for (const suffix of ['', 'Sub']) {
          const pools = drafts.map(d => playerAsOf(d, `${name}${r}${suffix} (Roster)`, ROLES[r], day))
          expect(pools[1]).toEqual(pools[0])
          expect(pools[2]).toEqual(pools[0])
        }
      }
      const libraries = drafts.map(d => libraryFrom(d, day))
      expect(libraries[1]).toEqual(libraries[0])
      expect(libraries[2]).toEqual(libraries[0])
    }), runs)
  })

  it('recounts records, bans, picks, players and plan habits from the games in the year', () => {
    fc.assert(fc.property(scenario, input => {
      const { day, games } = files(input)
      const drafts = encode(games)
      for (const name of names) {
        const expected = recount(games, day, name)
        const report = reportFor(drafts, day, name, plans)
        if (!expected.record.games) { expect(report).toBeNull(); continue }
        expect(report).not.toBeNull()
        const scout = report!.scout
        expect(scout.record).toEqual(expected.record)
        expect(scout.numbers).toEqual(expected.numbers)
        expect(scout.firstPickOpportunities).toBe(expected.firstPickOpportunities)
        expect(scout.banOpportunities).toBe(expected.banOpportunities)
        expect(scout.bans).toEqual(expected.bans)
        expect(scout.picks).toEqual(expected.picks)
        expect(Object.fromEntries(Object.entries(scout.players).map(([key, { name: _, ...p }]) => [key, p]))).toEqual(expected.players)
        expect(report!.habits).toEqual(expected.habits)
        const region = games.filter(g => g.day < day && g.day >= date(day, -365) && sides.some(s => g[s].team === name)).at(-1)!.page!.split('/')[0]
        const league = selected(games, day).filter(g => g.page!.split('/')[0] === region).flatMap(game => sides.map(s => ({ game, side: game[s] })))
        expect(report!.league()).toEqual(habits(league))
        for (let r = 0; r < ROLES.length; r++) for (const suffix of ['', 'Sub']) for (const role of ROLES) {
          const link = `${name}${r}${suffix} (Roster)`
          expect(playerAsOf(drafts, link, role, day)).toEqual(playerPool(games, day, link, role))
        }
      }
    }), runs)
  })

  it('weights league, region, team and player counts by their respective half-lives', () => {
    fc.assert(fc.property(scenario, input => {
      const { day, games } = files(input)
      const basis = basisFor(encode(games), day, teams, plans)
      const past = games.filter(g => g.day < day && g.ordered)
      const weight = (g: Game, kind: keyof typeof model.halfLife) => 2 ** (-(Date.parse(`${day}T00:00:00Z`) - Date.parse(`${g.day}T00:00:00Z`)) / dayMs / model.halfLife[kind])
      const league: Record<string, Counts> = Object.fromEntries(['pick', 'ban', 'pick1', 'pick2', 'ban1', 'ban2'].map(k => [k, {}]))
      const pairs = { one: {} as Counts, with: {} as Counts, into: {} as Counts }
      const regional: Record<string, { games: number; pick: Counts; ban: Counts }> = {}
      const expectedTeams: Record<string, { games: number; pick: Counts; ban: Counts }> = Object.fromEntries(teams.map(t => [t.id, { games: 0, pick: {}, ban: {} }]))
      const expectedPlayers: Record<string, { games: number; pool: Counts }> = Object.fromEntries(teams.flatMap(t => ROLES.map(r => [`${t.id}:${r}`, { games: 0, pool: {} }])))
      const regions: Record<string, string> = {}
      for (const g of past) for (const s of sides) if (expectedTeams[g[s].team]) regions[g[s].team] = g.page!.split('/')[0]
      for (const region of new Set(Object.values(regions))) regional[region] = { games: 0, pick: {}, ban: {} }
      let total = 0
      for (const g of past) {
        const wl = weight(g, 'league')
        const wt = weight(g, 'team')
        const wp = weight(g, 'player')
        total += wl
        const region = regional[g.page!.split('/')[0]]
        if (region) region.games += wl
        for (const s of sides) {
          const side = g[s]
          const enemy = g[s === 'blue' ? 'red' : 'blue']
          const own = expectedTeams[side.team]
          if (own) own.games += wt
          side.picks.forEach((c, r) => {
            add(pairs.one, c, wt)
            side.picks.forEach((ally, i) => { if (i !== r) add(pairs.with, `${c}|${ally}`, wt) })
            enemy.picks.forEach(opponent => add(pairs.into, `${c}|${opponent}`, wt))
          })
          const pickOrder = side.order ?? [4, 3, 2, 1, 0]
          pickOrder.forEach((r, i) => {
            const c = side.picks[r]
            add(league.pick, c, wl); add(league[i < 3 ? 'pick1' : 'pick2'], c, wl)
            if (region) add(region.pick, c, wl)
            if (own) add(own.pick, c, wt)
          })
          side.bans.forEach((c, i) => {
            if (c === null) return
            add(league.ban, c, wl); add(league[i < 3 ? 'ban1' : 'ban2'], c, wl)
            if (region) add(region.ban, c, wl)
            if (own) add(own.ban, c, wt)
          })
          side.players.forEach((p, r) => {
            for (const t of teams) for (const role of ROLES) if (keyOf(t.players[role]!.name) === keyOf(p)) {
              const row = expectedPlayers[`${t.id}:${role}`]
              row.games += wp
              add(row.pool, side.picks[r], wp)
            }
          })
        }
      }
      const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-9)
      close(basis.league.leagueGames, total)
      for (const k of Object.keys(league)) closeCounts(basis.league.league[k], league[k])
      for (const k of ['one', 'with', 'into'] as const) closeCounts(basis.league.pairs[k], pairs[k])
      expect(basis.regionOf).toEqual(regions)
      expect(Object.keys(basis.league.region).sort()).toEqual(Object.keys(regional).sort())
      for (const [name, row] of Object.entries(regional)) {
        const actual = basis.league.region[name]
        close(actual.games, row.games); closeCounts(actual.pick, row.pick); closeCounts(actual.ban, row.ban)
      }
      for (const [name, row] of Object.entries(expectedTeams)) {
        const actual = basis.teams[name]
        close(actual.games, row.games); closeCounts(actual.pick, row.pick); closeCounts(actual.ban, row.ban)
      }
      for (const [name, row] of Object.entries(expectedPlayers)) {
        const actual = basis.players[name]
        close(actual.games, row.games); closeCounts(actual.pool, row.pool)
      }
    }), runs)
  })
})

const archiveRuns = { seed, numRuns: 100 }
const archivePage = 'LeagueA/2026 Season'
const archiveDay = '2026-06-01'

function archiveSide(team: string, prefix: string, order = [4, 3, 2, 1, 0], missed = false): Side {
  return {
    team, players: ROLES.map((_, r) => `${team}Player${r} (Roster)`),
    picks: ROLES.map((_, r) => `${prefix}Pick${r}`),
    bans: ROLES.map((_, r) => missed && r % 2 === 0 ? null : `${prefix}Ban${r}`), order,
  }
}

function archiveGame(blue: string, red: string, prefix: string, options: Partial<Game> = {}): Game {
  return {
    day: archiveDay, match: `${archivePage}_${prefix}`, page: archivePage, number: 1, blue: archiveSide(blue, 'BaseB'), red: archiveSide(red, 'BaseR'),
    blueFirst: true, blueWon: true, ordered: true, ...options,
  }
}

const results = fc.array(fc.boolean(), { minLength: 1, maxLength: 25 })

const seriesScenario = fc.record({
  bestOf: fc.constantFrom(3 as const, 5 as const),
  winners: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  flipped: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  first: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  missed: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  orders: fc.array(order, { minLength: 10, maxLength: 10 }),
  history: fc.integer({ min: 1, max: 6 }),
})

function seriesGames(input: {
  bestOf: 3 | 5; winners: boolean[]; flipped: boolean[]; first: boolean[]; missed: boolean[]; orders: number[][]; history: number
}): { all: Game[]; series: Game[] } {
  const history: Game[] = [archiveGame('Alpha', 'Beta', 'Stale', { day: '2025-05-31' })]
  for (let i = 0; i < input.history; i++) {
    history.push(archiveGame('Alpha', 'Beta', `History${i}`, {
      day: `2026-05-${String(20 + i).padStart(2, '0')}`,
      blue: archiveSide('Alpha', `Historical${i % 2}A`), red: archiveSide('Beta', `Historical${i % 2}B`),
      blueWon: input.winners[i % 5], ordered: i % 2 === 0,
    }))
  }
  const series: Game[] = []
  const score = [0, 0]
  for (let i = 0; i < input.bestOf; i++) {
    const alphaWins = input.winners[i]
    score[alphaWins ? 0 : 1]++
    const alpha = archiveSide('Alpha', `Game${i}A`, input.orders[i * 2], input.missed[i])
    const beta = archiveSide('Beta', `Game${i}B`, input.orders[i * 2 + 1], input.missed[i])
    const flipped = input.flipped[i]
    series.push(archiveGame('Alpha', 'Beta', 'Final', {
      match: `${archivePage}_Final_1`, number: i + 1,
      blue: flipped ? beta : alpha, red: flipped ? alpha : beta,
      blueFirst: input.first[i], blueWon: alphaWins !== flipped,
    }))
    if (score.some(w => w > input.bestOf / 2)) break
  }
  const sameDay = archiveGame('Alpha', 'Beta', 'SameDay')
  const later = archiveGame('Alpha', 'Beta', 'Later', { day: '2026-06-02' })
  return { all: [...history, ...series, sameDay, later], series }
}

function match(id: number, total: number, source: string): WikiMatch {
  return {
    id: `match${id}`, page: archivePage, event: source, round: '', start: `2026-06-${String(id + 1).padStart(2, '0')} 00:00:00`,
    teams: ['Alpha', 'Beta'], score: [Math.min(total, 3), Math.max(0, total - 3)],
    bestOf: total >= 3 ? 5 : 3, state: total === 0 ? 'coming' : total >= 2 ? 'played' : 'live',
  }
}

describe('ratings and archived series properties', () => {
  it('never lowers the winner and conserves ratings within one league', () => {
    fc.assert(fc.property(results, outcomes => {
      const names = ['Alpha', 'Beta', 'Gamma', 'Delta']
      const games = outcomes.map((won, i) => archiveGame(names[i % 4], names[(i + 1) % 4], `R${i}`, { blueWon: won }))
      const drafts = encode(games)
      const reversed = encode(games, { reverseTeams: true })
      for (let i = 0; i < games.length; i++) {
        const before = ratings(drafts, i)
        const after = ratings(drafts, i + 1)
        const reordered = ratings(reversed, i + 1)
        const winner = games[i][games[i].blueWon ? 'blue' : 'red'].team
        expect(after(winner)).toBeGreaterThanOrEqual(before(winner))
        expect(names.reduce((sum, name) => sum + after(name) - 1500, 0)).toBeCloseTo(0, 9)
        for (const name of names) expect(reordered(name)).toBeCloseTo(after(name), 10)
      }
    }), archiveRuns)
  })

  it('moves the two home leagues equally and oppositely in interleague games', () => {
    fc.assert(fc.property(results, fc.boolean(), (outcomes, flipped) => {
      const games: Game[] = []
      for (let i = 0; i < outcomes.length + 2; i++) {
        games.push(archiveGame('Alpha', 'AlphaWitness', `A${i}`, { page: 'LeagueA/Season', blueWon: outcomes[i % outcomes.length] }))
        games.push(archiveGame('Beta', 'BetaWitness', `B${i}`, { page: 'LeagueB/Season', blueWon: !outcomes[i % outcomes.length] }))
      }
      games.push(archiveGame(flipped ? 'Beta' : 'Alpha', flipped ? 'Alpha' : 'Beta', 'International', {
        page: 'International/Season', blueWon: outcomes[0],
      }))
      const drafts = encode(games)
      const reversed = encode(games, { reverseTeams: true })
      const before = ratings(drafts, games.length - 1)
      const after = ratings(drafts, games.length)
      const deltaA = after('AlphaWitness') - before('AlphaWitness')
      const deltaB = after('BetaWitness') - before('BetaWitness')
      const winner = games[games.length - 1][outcomes[0] ? 'blue' : 'red'].team
      expect(deltaA + deltaB).toBeCloseTo(0, 10)
      expect(Math.abs(deltaA)).toBeGreaterThan(0)
      expect(after(winner)).toBeGreaterThan(before(winner))
      expect(winner === 'Alpha' ? deltaA : deltaB).toBeGreaterThan(0)
      const reordered = ratings(reversed, games.length)
      for (const name of ['Alpha', 'Beta', 'AlphaWitness', 'BetaWitness']) expect(reordered(name)).toBeCloseTo(after(name), 10)
    }), archiveRuns)
  })

  it('loads complete Fearless series with as-of pools and replays each recorded draft and winner', () => {
    fc.assert(fc.property(seriesScenario, input => {
      const { all, series } = seriesGames(input)
      const drafts = encode(all)
      const matchId = series[0].match
      expect(isFearless(drafts, drafts.gamesOfMatch(matchId))).toBe(true)
      const loaded = loadPlayed(drafts, matchId)
      expect(loaded).not.toBeNull()
      if (!loaded) throw new Error('Complete series was not loaded')
      expect(isWikiRecord(loaded.record)).toBe(true)
      expect(loaded.record.bestOf).toBe(input.bestOf)
      expect(loaded.record.date).toBe(archiveDay)
      expect(loaded.record.games).toHaveLength(series.length)
      expect(loaded.stageGames).toBe(10 * input.history)
      for (const [i, team] of loaded.teams.entries()) {
        const original = series[0][i === 0 ? 'blue' : 'red']
        for (const [r, role] of ROLES.entries()) {
          expect(team.players[role]).toEqual(playerAsOf(drafts, original.players[r], role, archiveDay))
          expect(team.players[role]!.games).toBe(input.history)
        }
      }
      const ids = Object.fromEntries(loaded.teams.map((team, i) => [series[0][i === 0 ? 'blue' : 'red'].team, team.id]))
      const pack = { showcase: loaded.record } as unknown as Pack
      let state = fromShowcase(pack, 1, 0)
      for (const [i, original] of series.entries()) {
        const g = loaded.record.games[i]
        expect(fromShowcase(pack, i + 1, 0)).toEqual(state)
        const expectedWinner = ids[original[original.blueWon ? 'blue' : 'red'].team]
        expect(g.winner).toBe(expectedWinner)
        expect(g.first).toBe(ids[original[original.blueFirst ? 'blue' : 'red'].team])
        expect(g.sides).toEqual({ [ids[original.blue.team]]: 'blue', [ids[original.red.team]]: 'red' })
        const made = { blue: { ban: 0, pick: 0 }, red: { ban: 0, pick: 0 } }
        for (const [kind, who] of ORDER) {
          const blue = (who === 'F') === original.blueFirst
          const which = blue ? 'blue' : 'red'
          const player = original[which]
          const n = made[which][kind]++
          const champion = kind === 'ban' ? player.bans[n] ?? NO_BAN : player.picks[player.order![n]]
          const expected = { team: ids[player.team], kind, champion }
          state = replay(state, champion)
          expect(current(state).actions.at(-1)).toEqual(expected)
        }
        expect(current(state).actions).toEqual(g.draft.map(([team, kind, champion]) => ({ team, kind, champion })))
        state = record(state, expectedWinner)
        expect(current(state).winner).toBe(expectedWinner)
        if (i + 1 < series.length) {
          expect(isOver(state)).toBe(false)
          const next = series[i + 1]
          state = open(state, ids[next.blue.team], ids[next[next.blueFirst ? 'blue' : 'red'].team])
        }
      }
      expect(isOver(state)).toBe(true)
      expect(wins(state)[current(state).winner!]).toBe(Math.ceil(input.bestOf / 2))
    }), archiveRuns)
  })

  it('merges matches newest first, keeping the longer record and preferring the file on ties', () => {
    const entries = fc.array(fc.record({ file: fc.boolean(), live: fc.boolean(), held: fc.integer({ min: 2, max: 5 }), fresh: fc.integer({ min: 0, max: 5 }) }), { minLength: 1, maxLength: 12 })
    fc.assert(fc.property(entries, rows => {
      const file = rows.flatMap((r, i) => r.file ? [match(i, r.held, 'file')] : [])
      const live = rows.flatMap((r, i) => r.live ? [match(i, r.fresh, 'live')] : [])
      const actual = merged(file, live)
      const expected = rows.flatMap((r, i) => {
        if (!r.file && !r.live) return []
        return [r.live && (!r.file || r.fresh > r.held) ? match(i, r.fresh, 'live') : match(i, r.held, 'file')]
      }).reverse()
      expect(actual).toEqual(expected)
      expect(new Set(actual.map(m => m.id)).size).toBe(actual.length)
    }), archiveRuns)
  })

  it('does not repeat a match when an input list repeats it', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 11 }), fc.boolean(), (id, fromFile) => {
      const row = match(id, 2, fromFile ? 'file' : 'live')
      const list = fromFile ? merged([row, row], []) : merged([], [row, row])
      expect(list).toEqual([row])
    }), archiveRuns)
  })

  it('keeps one copy of a repeated live match', () => {
    const row = match(0, 2, 'live')
    expect(merged([], [row, row])).toEqual([row])
  })

  it('keeps the longest duplicate within and across both sources regardless of input order', () => {
    const count = fc.integer({ min: 0, max: 4 })
    fc.assert(fc.property(count, count, count, count, (onlyFile, sharedFile, sharedLive, onlyLive) => {
      const file = [match(0, onlyFile, 'file'), match(0, onlyFile + 1, 'file'), match(1, sharedFile, 'file'), match(1, sharedFile + 1, 'file')]
      const live = [match(1, sharedLive, 'live'), match(1, sharedLive + 1, 'live'), match(2, onlyLive, 'live'), match(2, onlyLive + 1, 'live')]
      const expected = [
        match(2, onlyLive + 1, 'live'),
        sharedLive > sharedFile ? match(1, sharedLive + 1, 'live') : match(1, sharedFile + 1, 'file'),
        match(0, onlyFile + 1, 'file'),
      ]
      for (const f of [file, [...file].reverse()]) for (const l of [live, [...live].reverse()]) {
        const actual = merged(f, l)
        expect(actual).toEqual(expected)
        expect(new Set(actual.map(m => m.id)).size).toBe(actual.length)
      }
    }), archiveRuns)
  })

  it('prefers an exact team name to a sponsor or disambiguation match in either order', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 10000 }), n => {
      const base = `Team${n}`
      const exact = `${base} Sponsor`
      const options = [base, exact, `${base} Sponsor (Roster)`]
      expect(twinOf(exact, options)).toBe(exact)
      expect(twinOf(exact, [...options].reverse())).toBe(exact)
      const full = `${base} (Roster)`
      expect(twinOf(full, [base, full])).toBe(full)
      expect(twinOf(full, [full, base])).toBe(full)
    }), archiveRuns)
  })

  it('ranks exact names before disambiguations and longest sponsor prefixes', () => {
    expect(twinOf('Acme (Two)', ['Acme', 'Acme (Two)'])).toBe('Acme (Two)')
    expect(twinOf('Acme', ['Acme (Two)', 'Acme (One)'])).toBe('Acme (One)')
    expect(twinOf('Acme Bank Sponsor', ['Acme', 'Acme Bank', 'Acme Bank (Roster)'])).toBe('Acme Bank')
    expect(twinOf('Other', ['Acme'])).toBeNull()
  })

  it('chooses the same twin when equally matching names are reordered', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 10000 }), n => {
      const name = `Team${n}`
      const choices = [`${name} (First)`, `${name} (Second)`]
      expect(twinOf(name, choices)).toBe(twinOf(name, [...choices].reverse()))
      const sponsored = `${name} Acer Sponsor`
      const sponsors = [`${name} Acer (First)`, `${name} Acer (Other)`]
      expect(sponsors).toContain(twinOf(sponsored, sponsors))
      expect(twinOf(sponsored, sponsors)).toBe(twinOf(sponsored, [...sponsors].reverse()))
      const cases = [`${name} Acer`, `${name} ACER`, `${name} acer`]
      const selected = twinOf(sponsored, cases)
      expect(cases).toContain(selected)
      expect(twinOf(sponsored, [...cases].reverse())).toBe(selected)
      expect(twinOf(sponsored, [cases[1], cases[2], cases[0]])).toBe(selected)
      expect(twinOf(sponsored, [cases[2], cases[0], cases[1]])).toBe(selected)
      const caseQuery = `${name.toLowerCase()} acer`
      const caseSelected = twinOf(caseQuery, cases)
      expect(cases).toContain(caseSelected)
      expect(twinOf(caseQuery, [...cases].reverse())).toBe(caseSelected)
      expect(twinOf(caseQuery, [cases[1], cases[2], cases[0]])).toBe(caseSelected)
      expect(twinOf(caseQuery, [cases[2], cases[0], cases[1]])).toBe(caseSelected)
    }), archiveRuns)
  })
})