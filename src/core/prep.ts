import type { Order } from './burn'
import { PROVEN, type LibraryTeam, type PoolEdits } from './library'
import type { Plan } from './plans'
import type { SeriesState } from './series'
import { WIKI_SOURCE, type WikiRecord } from './wiki'

/**
 * What a coach prepares, kept in the browser and nowhere else: per matchup the burn order and the
 * players' limits; per team the pool edits; the coach's own plans and typed teams. A prep can
 * travel as a link (compressed into the URL fragment, which never reaches a server) or a file.
 */

/** `auto` marks an order Burn Order suggested and the coach has not touched: it follows the series as games are played. */
export type Prep = { order: Order; constraints: string; repeats: boolean; notes: string; updated: number; auto?: boolean }
export type Recent = { us: string; them: string; bestOf: 3 | 5; at: number }

export type Store = {
  v: 1
  preps: Record<string, Prep>
  pools: PoolEdits
  plans: Plan[]
  hidden: string[]
  teams: LibraryTeam[]
  recent: Recent[]
  guided: boolean
  practice: boolean
  /** Stage games in the year a champion needs before the boards count it. */
  proven: number
  /** Series loaded from Leaguepedia, by id, oldest first; their teams are in `teams`. */
  records: Record<string, WikiRecord>
}

export const STORE_KEY = 'burnorder.v1'
export const emptyPrep = (): Prep => ({ order: {}, constraints: '', repeats: false, notes: '', updated: 0 })
export const emptyStore = (): Store => ({ v: 1, preps: {}, pools: {}, plans: [], hidden: [], teams: [], recent: [], guided: false, practice: false, proven: PROVEN, records: {} })
/** Loaded series kept in the browser; the oldest go first. */
export const RECORDS_KEPT = 12
export const matchKey = (us: string, them: string) => `${us}|${them}`

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isProven = (value: unknown): value is number => value === 1 || value === 2 || value === 3
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')
const isOrder = (value: unknown): value is Order => isRecord(value) && Object.values(value).every(item => typeof item === 'string')

function asPrep(value: unknown): Prep | null {
  if (!isRecord(value) || typeof value.constraints !== 'string' || !isOrder(value.order)
    || (value.notes !== undefined && typeof value.notes !== 'string') || (value.repeats !== undefined && typeof value.repeats !== 'boolean')
    || (value.auto !== undefined && typeof value.auto !== 'boolean')
    || (value.updated !== undefined && (typeof value.updated !== 'number' || !Number.isFinite(value.updated)))) return null
  return { ...emptyPrep(), ...value } as Prep
}

function isRecent(value: unknown): value is Recent {
  return isRecord(value) && typeof value.us === 'string' && typeof value.them === 'string'
    && (value.bestOf === 3 || value.bestOf === 5) && typeof value.at === 'number' && Number.isFinite(value.at)
}

/** Read the store; the first time, carry over what the earlier version kept under `fogless.*`. */
export function loadStore(storage: StorageLike, legacyMatch?: string): Store {
  try {
    const saved = parseJson<Partial<Store> | null>(storage.getItem(STORE_KEY), null)
    if (saved && saved.v === 1) return {
      ...emptyStore(), ...saved,
      preps: isRecord(saved.preps) ? Object.fromEntries(Object.entries(saved.preps).flatMap(([key, value]) => {
        const prep = asPrep(value)
        return prep ? [[key, prep]] : []
      })) : {},
      pools: isPools(saved.pools) ? saved.pools : {},
      plans: Array.isArray(saved.plans) ? saved.plans.filter(isPlan) : [],
      hidden: Array.isArray(saved.hidden) ? saved.hidden.filter((value): value is string => typeof value === 'string') : [],
      teams: Array.isArray(saved.teams) ? saved.teams.filter(isTeam) : [],
      recent: Array.isArray(saved.recent) ? saved.recent.filter(isRecent) : [],
      guided: saved.guided === true,
      practice: saved.practice === true,
      proven: isProven(saved.proven) ? saved.proven : PROVEN,
      records: isRecord(saved.records) ? Object.fromEntries(Object.entries(saved.records).filter(([id, r]) => isWikiRecord(r) && r.seriesId === id)) as Record<string, WikiRecord> : {},
    }
    const store = emptyStore()
    const constraints = storage.getItem('fogless.constraints')
    const parsed = parseJson<unknown>(storage.getItem('fogless.filed'), {})
    const filed = isOrder(parsed) ? parsed : {}
    if (legacyMatch && (constraints || Object.keys(filed).length)) {
      store.preps[legacyMatch] = { ...emptyPrep(), order: filed, constraints: constraints ?? '', updated: Date.now() }
    }
    return store
  } catch {
    return emptyStore()
  }
}

export function saveStore(storage: StorageLike, store: Store) {
  try {
    storage.setItem(STORE_KEY, JSON.stringify(store))
    storage.removeItem('fogless.constraints')
    storage.removeItem('fogless.filed')
  } catch {
    // storage full or blocked (private window): the prep lives for this visit only
  }
}

/**
 * Keep loaded teams (and a loaded series, when there is one): the newest replace older copies, the oldest
 * series go past RECORDS_KEPT, and a loaded team stays while a kept series or a recent matchup uses it.
 */
export function keepLoaded(store: Store, teams: readonly LibraryTeam[], record?: WikiRecord): Store {
  const records = { ...store.records }
  if (record) {
    delete records[record.seriesId]
    records[record.seriesId] = record
  }
  const ids = Object.keys(records)
  for (const id of ids.slice(0, Math.max(0, ids.length - RECORDS_KEPT))) delete records[id]
  const incoming = [...new Map(teams.map(t => [t.id, t])).values()]
  const used = new Set([...Object.values(records).flatMap(r => r.teams), ...store.recent.flatMap(r => [r.us, r.them]), ...incoming.map(t => t.id)])
  const fresh = new Set(incoming.map(t => t.id))
  return { ...store, records, teams: [...store.teams.filter(t => !fresh.has(t.id) && (!t.source || used.has(t.id))), ...incoming] }
}

export function remember(store: Store, entry: Omit<Recent, 'at'>, now = Date.now()): Store {
  const recent = [{ ...entry, at: now }, ...store.recent.filter(r => r.us !== entry.us || r.them !== entry.them)].slice(0, 8)
  return { ...store, recent }
}

/** Everything another coach needs to open the same prep. */
export type Shared = {
  v: 1
  us: string
  them: string
  series: SeriesState
  prep: Prep
  pools?: PoolEdits
  plans?: Plan[]
  teams?: LibraryTeam[]
  proven?: number
  view?: string
  /** The Leaguepedia record a loaded series replays. */
  record?: WikiRecord
}

const toBase64Url = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromBase64Url = (text: string) => {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, c => c.charCodeAt(0))
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}

/** A prep as a URL-safe string: JSON, deflated, base64url. */
export async function encodeShared(shared: Shared): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(shared))
  return toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))
}

/** The prep in a shared string, or null when it is not one (a cut link, another app's data). */
export async function decodeShared(text: string): Promise<Shared | null> {
  try {
    const bytes = await pipe(fromBase64Url(text.trim()), new DecompressionStream('deflate-raw'))
    return asShared(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return null
  }
}

/** Check a parsed object (a link or an imported file) before the app trusts it. */
export function asShared(value: unknown): Shared | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<Shared>
  if (v.v !== 1 || typeof v.us !== 'string' || typeof v.them !== 'string' || v.us === v.them) return null
  const s = v.series
  if (!s || (s.bestOf !== 3 && s.bestOf !== 5) || !Array.isArray(s.teams) || s.teams.length !== 2 || !Array.isArray(s.games) || !s.games.length) return null
  if (s.replay !== undefined && s.replay !== true) return null
  if (s.record !== undefined && typeof s.record !== 'string') return null
  if (!s.teams.includes(v.us) || !s.teams.includes(v.them)) return null
  for (const g of s.games) {
    if (!g || !s.teams.includes(g.blue) || !s.teams.includes(g.first) || (g.winner !== null && !s.teams.includes(g.winner)) || !Array.isArray(g.actions)) return null
    if (g.actions.some(a => !a || typeof a.champion !== 'string' || (a.kind !== 'pick' && a.kind !== 'ban') || !s.teams.includes(a.team))) return null
  }
  const p = asPrep(v.prep)
  if (!p) return null
  return {
    v: 1, us: v.us, them: v.them, series: s,
    prep: p,
    pools: isPools(v.pools) ? v.pools : undefined,
    plans: Array.isArray(v.plans) ? v.plans.filter(isPlan) : undefined,
    teams: Array.isArray(v.teams) ? v.teams.filter(isTeam) : undefined,
    proven: isProven(v.proven) ? v.proven : undefined,
    view: typeof v.view === 'string' ? v.view : undefined,
    record: isWikiRecord(v.record) && v.record.seriesId === s.record ? v.record : undefined,
  }
}

/** One game's sides: each of the two teams on one side, blue or red, and never both on the same. */
const sidesOf = (sides: Record<string, unknown>, teams: string[]) => Object.keys(sides).length === 2
  && teams.every(t => sides[t] === 'blue' || sides[t] === 'red') && sides[teams[0]] !== sides[teams[1]]

/** A loaded series' record: two teams, and each game's sides, first drafter, winner and 20 actions by those teams. */
export function isWikiRecord(value: unknown): value is WikiRecord {
  if (!isRecord(value) || value.source !== WIKI_SOURCE || typeof value.seriesId !== 'string' || !value.seriesId.startsWith('wiki:') || typeof value.matchId !== 'string'
    || (value.bestOf !== 3 && value.bestOf !== 5) || !isStrings(value.teams) || value.teams.length !== 2 || !isRecord(value.names)
    || typeof value.event !== 'string' || typeof value.stage !== 'string' || typeof value.date !== 'string' || typeof value.patch !== 'string'
    || !Array.isArray(value.games)) return false
  const teams = value.teams
  return value.games.length <= value.bestOf && value.games.every((g: unknown, i: number) => isRecord(g) && g.number === i + 1
    && teams.includes(g.first as string) && teams.includes(g.winner as string) && isRecord(g.sides) && isRecord(g.players)
    && sidesOf(g.sides as Record<string, unknown>, teams)
    && Array.isArray(g.draft) && g.draft.length === 20 && g.draft.every(a => Array.isArray(a) && a.length === 3 && teams.includes(a[0])
      && (a[1] === 'ban' || a[1] === 'pick') && typeof a[2] === 'string'))
}

function isPools(value: unknown): value is PoolEdits {
  return isRecord(value) && Object.values(value).every(roles => isRecord(roles) && Object.values(roles).every(edit =>
    isRecord(edit) && (edit.add === undefined || isStrings(edit.add)) && (edit.drop === undefined || isStrings(edit.drop))
    && (edit.name === undefined || typeof edit.name === 'string')))
}

function isTeam(value: unknown): value is LibraryTeam {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.league !== 'string'
    || typeof value.region !== 'string' || typeof value.games !== 'number' || !Number.isFinite(value.games)
    || typeof value.last !== 'string' || (value.custom !== undefined && value.custom !== true) || !isRecord(value.players)
    || (value.source !== undefined && value.source !== WIKI_SOURCE) || (value.asOf !== undefined && typeof value.asOf !== 'string')
    || (value.wiki !== undefined && typeof value.wiki !== 'string')) return false
  return Object.values(value.players).every(player => isRecord(player) && typeof player.name === 'string'
    && typeof player.games === 'number' && Number.isFinite(player.games) && Array.isArray(player.pool)
    && player.pool.every(row => Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && typeof row[1] === 'number' && Number.isFinite(row[1])))
}

function isTest(value: unknown, depth = 0): boolean {
  if (!isRecord(value) || depth > 64) return false
  if ('any' in value) return Array.isArray(value.any) && value.any.every(test => isTest(test, depth + 1))
  if ('all' in value) return Array.isArray(value.all) && value.all.every(test => isTest(test, depth + 1))
  if ('tag' in value) return isStrings(value.tag)
  return typeof value.trait === 'string' && (value.min === undefined || (typeof value.min === 'number' && Number.isFinite(value.min)))
    && (value.max === undefined || (typeof value.max === 'number' && Number.isFinite(value.max)))
}

export function isPlan(value: unknown): value is Plan {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.short !== 'string'
    || typeof value.does !== 'string' || !isStrings(value.choices) || !Array.isArray(value.requires)) return false
  return value.requires.every(r => isRecord(r) && typeof r.id === 'string' && typeof r.label === 'string' && isStrings(r.roles)
    && r.roles.every(role => ['top', 'jungle', 'mid', 'bot', 'support'].includes(role))
    && typeof r.count === 'number' && Number.isFinite(r.count) && ['pro', 'soloq', 'tag'].includes(r.evidence as string) && isTest(r.test))
}

/** A file name for an exported prep. */
export const fileName = (us: string, them: string) =>
  `burn-order-${us}-vs-${them}.json`.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/-+/g, '-')
