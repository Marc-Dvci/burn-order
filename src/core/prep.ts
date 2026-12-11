import type { Order } from './burn'
import type { LibraryTeam, PoolEdits } from './library'
import type { Plan } from './plans'
import type { SeriesState } from './series'

/**
 * What a coach prepares, kept in the browser and nowhere else: per matchup the burn order and the
 * players' limits; per team the pool edits; the coach's own plans and typed teams. A prep can
 * travel as a link (compressed into the URL fragment, which never reaches a server) or a file.
 */

export type Prep = { order: Order; constraints: string; repeats: boolean; notes: string; updated: number }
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
}

export const STORE_KEY = 'burnorder.v1'
export const emptyPrep = (): Prep => ({ order: {}, constraints: '', repeats: false, notes: '', updated: 0 })
export const emptyStore = (): Store => ({ v: 1, preps: {}, pools: {}, plans: [], hidden: [], teams: [], recent: [], guided: false, practice: false })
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

/** Read the store; the first time, carry over what the earlier version kept under `fogless.*`. */
export function loadStore(storage: StorageLike, legacyMatch?: string): Store {
  const saved = parseJson<Partial<Store> | null>(storage.getItem(STORE_KEY), null)
  if (saved && saved.v === 1) return { ...emptyStore(), ...saved }
  const store = emptyStore()
  const constraints = storage.getItem('fogless.constraints')
  const filed = parseJson<Order>(storage.getItem('fogless.filed'), {})
  if (legacyMatch && (constraints || Object.keys(filed).length)) {
    store.preps[legacyMatch] = { ...emptyPrep(), order: filed, constraints: constraints ?? '', updated: Date.now() }
  }
  return store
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
  view?: string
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
  if (!s.teams.includes(v.us) || !s.teams.includes(v.them)) return null
  for (const g of s.games) {
    if (!g || typeof g.blue !== 'string' || typeof g.first !== 'string' || !Array.isArray(g.actions)) return null
    if (g.actions.some(a => !a || typeof a.champion !== 'string' || (a.kind !== 'pick' && a.kind !== 'ban') || typeof a.team !== 'string')) return null
  }
  const p = v.prep
  if (!p || typeof p !== 'object' || typeof p.constraints !== 'string' || !p.order || typeof p.order !== 'object') return null
  return {
    v: 1, us: v.us, them: v.them, series: s,
    prep: { ...emptyPrep(), ...p },
    pools: v.pools && typeof v.pools === 'object' ? v.pools : undefined,
    plans: Array.isArray(v.plans) ? v.plans.filter(isPlan) : undefined,
    teams: Array.isArray(v.teams) ? v.teams.filter(t => t && typeof t.id === 'string' && typeof t.name === 'string' && t.players) : undefined,
    view: typeof v.view === 'string' ? v.view : undefined,
  }
}

export function isPlan(value: unknown): value is Plan {
  const p = value as Plan
  return !!p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.short === 'string' && Array.isArray(p.requires)
    && p.requires.every(r => r && Array.isArray(r.roles) && typeof r.count === 'number' && !!r.test)
}

/** A file name for an exported prep. */
export const fileName = (us: string, them: string) =>
  `burn-order-${us}-vs-${them}.json`.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/-+/g, '-')
