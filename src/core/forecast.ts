import { ROLES, type Kind, type Pack } from './pack'

/** Everything known at one draft decision. */
export type DecisionState = {
  kind: Kind
  index: number
  team: string
  enemy: string
  number: number
  unavailable: ReadonlySet<string>
  ownPicks: readonly string[]
  enemyPicks: readonly string[]
  seriesBans: Readonly<Record<string, number>>
}

export type Reason = { feature: string; value: number; contribution: number }
export type Choice = { champion: string; p: number; reasons: Reason[] }

export const PICK_FEATURES = ['meta', 'phase', 'region', 'team', 'own_pool', 'role_fit', 'flex', 'late_pool', 'synergy', 'answer'] as const
export const BAN_FEATURES = ['meta', 'phase', 'region', 'team', 'enemy_pool', 'enemy_role_fit', 'reban', 'late_pool', 'enemy_synergy', 'threat'] as const

/** Probability that each role is still open after `picks`, summed over role assignments. */
export function openRoles(picks: readonly string[], priors: Pack['priors']): number[] {
  let assignments = new Map<number, number>([[0, 1]])
  for (const champion of picks) {
    const options = priors[champion] ?? Object.fromEntries(ROLES.map(role => [role, 0.2]))
    const grown = new Map<number, number>()
    for (const [taken, weight] of assignments) {
      for (const [role, share] of Object.entries(options)) {
        const bit = 1 << ROLES.indexOf(role as (typeof ROLES)[number])
        if (taken & bit || (share ?? 0) <= 0.02) continue
        grown.set(taken | bit, (grown.get(taken | bit) ?? 0) + weight * (share ?? 0))
      }
    }
    if (grown.size) assignments = grown
  }
  let total = 0
  for (const weight of assignments.values()) total += weight
  total ||= 1
  return ROLES.map((_, i) => {
    let open = 0
    for (const [taken, weight] of assignments) if (!(taken & (1 << i))) open += weight
    return open / total
  })
}

/**
 * The forecast with every per-pack lookup turned into arrays, so a full series can be simulated
 * hundreds of times in the browser. The arithmetic follows `pipeline/forecast.py` term by term.
 */
export class Model {
  readonly champions: string[]
  readonly index = new Map<string, number>()
  private readonly share: Float64Array[]
  private readonly flex: Float64Array
  private readonly one: Float64Array
  private readonly pairs: Record<'with' | 'into', Map<number, Map<number, number>>> = { with: new Map(), into: new Map() }
  private readonly games2: number
  private readonly baseCache = new Map<string, Float64Array[]>()
  private readonly poolCache = new Map<string, Float64Array[]>()

  constructor(readonly pack: Pack) {
    this.champions = pack.champions
    this.champions.forEach((c, i) => this.index.set(c, i))
    this.share = ROLES.map(role => Float64Array.from(this.champions, c => pack.priors[c]?.[role] ?? 0))
    this.flex = Float64Array.from(this.champions, c => Object.values(pack.priors[c] ?? {}).filter(v => (v ?? 0) >= 0.15).length > 1 ? 1 : 0)
    this.one = Float64Array.from(this.champions, c => pack.memory.pairs.one[c] ?? 0)
    for (const relation of ['with', 'into'] as const) {
      for (const [key, value] of Object.entries(pack.memory.pairs[relation])) {
        const [a, b] = key.split('|')
        const ia = this.index.get(a)
        const ib = this.index.get(b)
        if (ia === undefined || ib === undefined) continue
        let row = this.pairs[relation].get(ia)
        if (!row) this.pairs[relation].set(ia, row = new Map())
        row.set(ib, value)
      }
    }
    this.games2 = Math.max(pack.memory.leagueGames * 2, 1)
  }

  /** Meta, phase, region and team terms for one acting team, cached per team and phase. */
  private base(kind: Kind, phase: string, team: string) {
    const key = `${kind}${phase}|${team}`
    const hit = this.baseCache.get(key)
    if (hit) return hit
    const memory = this.pack.memory
    const leagueGames = Math.max(memory.leagueGames, 1)
    const teamBlock = memory.teams[team]
    const teamGames = Math.max(teamBlock?.games ?? 0, 1)
    const regionBlock = memory.region[memory.regionOf[team] ?? '']
    const regionGames = regionBlock?.games ?? 0
    const cols = [0, 1, 2, 3].map(() => new Float64Array(this.champions.length))
    this.champions.forEach((c, i) => {
      const metaRate = ((memory.league[kind]?.[c] ?? 0) + 0.2) / leagueGames
      const phaseRate = ((memory.league[kind + phase]?.[c] ?? 0) + 0.1) / leagueGames
      const regionRate = ((regionBlock?.[kind][c] ?? 0) + 8 * metaRate) / (regionGames + 8)
      const teamRate = ((teamBlock?.[kind][c] ?? 0) + 4 * regionRate) / (teamGames + 4)
      cols[0][i] = Math.log(metaRate)
      cols[1][i] = Math.log(phaseRate / metaRate)
      cols[2][i] = Math.log(regionRate / metaRate)
      cols[3][i] = Math.log(teamRate / regionRate)
    })
    this.baseCache.set(key, cols)
    return cols
  }

  /** Each rostered player's recency-weighted games on each champion, times the role share. */
  private pools(team: string) {
    const hit = this.poolCache.get(team)
    if (hit) return hit
    const roster = this.pack.memory.rosters[team] ?? {}
    const cols = ROLES.map((role, r) => {
      const player = roster[role]
      const pool = player === undefined ? undefined : this.pack.memory.players[player]?.pool
      return Float64Array.from(this.champions, (c, i) => player === undefined ? -1 : (pool?.[c] ?? 0) * this.share[r][i])
    })
    this.poolCache.set(team, cols)
    return cols
  }

  private lift(relation: 'with' | 'into', i: number, others: readonly number[]) {
    const row = this.pairs[relation].get(i)
    let best = 0
    for (const o of others) {
      const joint = row?.get(o) ?? 0
      const expected = (this.one[i] + 0.5) * (this.one[o] + 0.5) / this.games2
      best = Math.max(best, Math.log((joint + 0.5) / (expected + 0.5)))
    }
    return best
  }

  /** Feature rows for every legal champion, in catalogue order. */
  rows(state: DecisionState) {
    const kind = state.kind
    const base = this.base(kind, state.index < 12 ? '1' : '2', state.team)
    const late = state.number >= 3 ? 1 : 0
    const ownOpen = openRoles(state.ownPicks, this.pack.priors)
    const enemyOpen = openRoles(state.enemyPicks, this.pack.priors)
    const ownPools = this.pools(state.team)
    const enemyPools = this.pools(state.enemy)
    const own = state.ownPicks.map(c => this.index.get(c) ?? -1).filter(i => i >= 0)
    const enemy = state.enemyPicks.map(c => this.index.get(c) ?? -1).filter(i => i >= 0)
    const candidates: number[] = []
    const rows: number[][] = []
    for (let i = 0; i < this.champions.length; i++) {
      const champion = this.champions[i]
      if (state.unavailable.has(champion)) continue
      let ownFit = 0
      let enemyFit = 0
      let ownPool = 0
      let enemyPool = 0
      for (let r = 0; r < ROLES.length; r++) {
        const s = this.share[r][i]
        ownFit += s * ownOpen[r]
        enemyFit += s * enemyOpen[r]
        if (ownPools[r][i] >= 0) ownPool = Math.max(ownPool, ownPools[r][i] * ownOpen[r])
        if (enemyPools[r][i] >= 0) enemyPool = Math.max(enemyPool, enemyPools[r][i] * enemyOpen[r])
      }
      const common = [base[0][i], base[1][i], base[2][i], base[3][i]]
      rows.push(kind === 'pick'
        ? [...common, Math.log1p(ownPool), Math.log(0.05 + ownFit), this.flex[i], late * Math.log1p(ownPool),
          this.lift('with', i, own), this.lift('into', i, enemy)]
        : [...common, Math.log1p(enemyPool), Math.log(0.05 + enemyFit), state.seriesBans[champion] ?? 0,
          late * Math.log1p(enemyPool), this.lift('with', i, enemy), this.lift('into', i, own)])
      candidates.push(i)
    }
    return { candidates, rows }
  }

  /** Legal champions (catalogue indices) and their probabilities. */
  probabilities(state: DecisionState) {
    const names = state.kind === 'pick' ? PICK_FEATURES : BAN_FEATURES
    const weights = names.map(name => this.pack.weights[state.kind][name])
    const { candidates, rows } = this.rows(state)
    const scores = rows.map(row => {
      let sum = 0
      for (let j = 0; j < row.length; j++) sum += row[j] * weights[j]
      return sum
    })
    let top = -Infinity
    for (const s of scores) if (s > top) top = s
    const exps = scores.map(s => Math.exp(s - top))
    let total = 0
    for (const e of exps) total += e
    return { names, weights, candidates, rows, p: exps.map(e => e / total) }
  }

  private readonly fixedCache = new Map<string, Float64Array>()
  private readonly roleCache = new Map<string, number[]>()
  private liftTable: Record<'with' | 'into', Float64Array> | null = null

  /** The part of every champion's score that depends only on the action, the phase and the team. */
  private fixed(kind: Kind, phase: string, team: string) {
    const key = `${kind}${phase}|${team}`
    const hit = this.fixedCache.get(key)
    if (hit) return hit
    const cols = this.base(kind, phase, team)
    const w = this.pack.weights[kind]
    const out = Float64Array.from(this.champions, (_, i) =>
      cols[0][i] * w.meta + cols[1][i] * w.phase + cols[2][i] * w.region + cols[3][i] * w.team + (kind === 'pick' ? this.flex[i] * this.pack.weights.pick.flex : 0))
    this.fixedCache.set(key, out)
    return out
  }

  /** Every pairwise lift, once per pack. */
  private lifts() {
    if (this.liftTable) return this.liftTable
    const n = this.champions.length
    const table = { with: new Float64Array(n * n), into: new Float64Array(n * n) }
    for (const relation of ['with', 'into'] as const) {
      for (let i = 0; i < n; i++) for (let o = 0; o < n; o++) table[relation][i * n + o] = this.lift(relation, i, [o])
    }
    return this.liftTable = table
  }

  /** A champion's role shares as bits and weights, the way `openRoles` reads them. */
  private rolesOf(champion: string) {
    let hit = this.roleCache.get(champion)
    if (!hit) {
      const options = this.pack.priors[champion] ?? Object.fromEntries(ROLES.map(role => [role, 0.2]))
      hit = ROLES.map(role => { const share = options[role] ?? 0; return share > 0.02 ? share : 0 })
      this.roleCache.set(champion, hit)
    }
    return hit
  }

  /** Role assignments after one more pick: weights over the 32 sets of filled roles. */
  assign(taken: Float64Array, champion: string) {
    const shares = this.rolesOf(champion)
    const grown = new Float64Array(32)
    let any = false
    for (let set = 0; set < 32; set++) {
      if (!taken[set]) continue
      for (let r = 0; r < 5; r++) {
        if (set & (1 << r) || !shares[r]) continue
        grown[set | (1 << r)] += taken[set] * shares[r]
        any = true
      }
    }
    return any ? grown : taken
  }

  openFrom(taken: Float64Array) {
    let total = 0
    for (let set = 0; set < 32; set++) total += taken[set]
    total ||= 1
    const open = [0, 0, 0, 0, 0]
    for (let set = 0; set < 32; set++) if (taken[set]) for (let r = 0; r < 5; r++) if (!(set & (1 << r))) open[r] += taken[set]
    for (let r = 0; r < 5; r++) open[r] /= total
    return open
  }

  /**
   * The same probabilities as `probabilities`, without the feature rows: what the simulation draws
   * from thousands of times. `blocked` marks the champions that cannot be chosen.
   */
  chances(turn: { kind: Kind; index: number; number: number; team: string; enemy: string }, blocked: Uint8Array,
    own: { picks: readonly number[]; open: readonly number[] }, enemy: { picks: readonly number[]; open: readonly number[] }, seriesBans: Float64Array, out: Float64Array) {
    const n = this.champions.length
    const pick = turn.kind === 'pick'
    const fixed = this.fixed(turn.kind, turn.index < 12 ? '1' : '2', turn.team)
    const weights = this.pack.weights[turn.kind] as Record<string, number>
    const late = turn.number >= 3 ? 1 : 0
    const pools = this.pools(pick ? turn.team : turn.enemy)
    const side = pick ? own : enemy
    const other = pick ? enemy : own
    const wPool = (pick ? weights.own_pool : weights.enemy_pool) + late * weights.late_pool
    const wFit = pick ? weights.role_fit : weights.enemy_role_fit
    const wWith = pick ? weights.synergy : weights.enemy_synergy
    const wInto = pick ? weights.answer : weights.threat
    const wReban = pick ? 0 : weights.reban
    const lifts = this.lifts()
    const [s0, s1, s2, s3, s4] = this.share
    const [o0, o1, o2, o3, o4] = side.open
    let top = -Infinity
    for (let i = 0; i < n; i++) {
      if (blocked[i]) { out[i] = -Infinity; continue }
      const fit = s0[i] * o0 + s1[i] * o1 + s2[i] * o2 + s3[i] * o3 + s4[i] * o4
      let pool = 0
      for (let r = 0; r < 5; r++) { const v = pools[r][i] * side.open[r]; if (v > pool) pool = v }
      let together = 0
      for (const o of side.picks) { const v = lifts.with[i * n + o]; if (v > together) together = v }
      let against = 0
      for (const o of other.picks) { const v = lifts.into[i * n + o]; if (v > against) against = v }
      const score = fixed[i] + wPool * Math.log1p(pool) + wFit * Math.log(0.05 + fit) + wReban * seriesBans[i] + wWith * together + wInto * against
      out[i] = score
      if (score > top) top = score
    }
    let total = 0
    for (let i = 0; i < n; i++) total += out[i] = Math.exp(out[i] - top)
    for (let i = 0; i < n; i++) out[i] /= total
    return out
  }

  /** The distribution over every legal champion, highest first, with each feature's share of the score. */
  forecast(state: DecisionState): Choice[] {
    const { names, weights, candidates, rows, p } = this.probabilities(state)
    return candidates
      .map((i, k) => ({
        champion: this.champions[i],
        p: p[k],
        reasons: names.map((feature, j) => ({ feature, value: rows[k][j], contribution: rows[k][j] * weights[j] })),
      }))
      .sort((a, b) => b.p - a.p)
  }
}

const models = new WeakMap<Pack, Model>()

/** The cached model for a pack. */
export function modelOf(pack: Pack) {
  let model = models.get(pack)
  if (!model) models.set(pack, model = new Model(pack))
  return model
}

export function forecast(pack: Pack, state: DecisionState): Choice[] {
  return modelOf(pack).forecast(state)
}
