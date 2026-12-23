import { useEffect, useMemo, useRef, useState } from 'react'
import type { Basis } from './core/asof'
import { Drafts, DRAFTS_URL } from './core/drafts'
import type { Pack } from './core/pack'
import type { Constraint } from './core/constraints'
import { libraryFrom, PROVEN, type Library } from './core/library'
import type { SeriesState } from './core/series'
import { assemble, BATCHES, shippedKey, type BanAnswer, type Batch, type DepthCounts, type Shipped } from './core/outlook'
import type { BansRequest, BasisRequest, Extra, OutlookRequest } from './core/outlook.worker'
import type { Outlook } from './core/simulate'

export const PACK_URL = new URL('data/pack.json', document.baseURI).href
const SHIPPED_URL = new URL('data/showcase-outlooks.json', document.baseURI).href

/** The data pack, with the showcase's simulated outlooks; without those the app works them out itself. */
export function usePack() {
  const [pack, setPack] = useState<Pack | null>(null)
  const [shipped, setShipped] = useState<Shipped>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    // The series simulation has a worker fallback and should never hold up a draft.
    fetch(SHIPPED_URL, { signal }).then(r => r.ok ? r.json() : [])
      .then(result => { if (!signal.aborted && Array.isArray(result)) setShipped(result) }).catch(() => {})
    fetch(PACK_URL, { signal })
      .then(async response => {
        if (!response.ok) throw new Error(`The data pack answered ${response.status}.`)
        return (await response.json()) as Pack
      })
      .then(setPack, (reason: Error) => { if (!signal.aborted) setError(reason.message) })
    return () => request.abort()
  }, [])
  return { data: pack && { pack, shipped }, error }
}

/** Fetch alongside the pack. Release the historical counts before building the team directory. */
export function useDrafts() {
  const [drafts, setDrafts] = useState<Drafts | null>(null)
  const [library, setLibrary] = useState<Library | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (failed) return
    let live = true
    let worker: Worker | undefined
    const request = new AbortController()
    async function load() {
      const response = await fetch(DRAFTS_URL(), { signal: request.signal })
      if (!response.ok) throw new Error(String(response.status))
      const bytes = await response.arrayBuffer()
      const archive = await Drafts.read(bytes)
      if (!live) return
      setDrafts(archive)
      const finish = (directory: Library | null) => {
        worker?.terminate()
        if (live) setLibrary(directory ?? libraryFrom(archive))
      }
      try {
        worker = new Worker(new URL('./library.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = event => finish(event.data)
        worker.onerror = event => { event.preventDefault(); finish(null) }
        worker.onmessageerror = () => finish(null)
        worker.postMessage(bytes, [bytes])
      } catch { finish(null) }
    }
    void load().catch(() => { if (live) setFailed(true) })
    return () => { live = false; request.abort(); worker?.terminate() }
  }, [failed])
  const retry = () => setFailed(false)
  return { drafts, library, failed, retry }
}

/** Gives a worker the basis a question names, once. */
function teach(worker: Worker, basis: Basis | null, taught: WeakMap<Worker, string>) {
  if (!basis || taught.get(worker) === basis.key) return
  taught.set(worker, basis.key)
  worker.postMessage({ ask: 'basis', basis } satisfies BasisRequest)
}

/** Whether a question is the one the shipped outlooks answer: no edits, the default pools and plans. */
const untouched = (extra: Extra) => !extra.basis && !extra.teams.length && !Object.keys(extra.pools).length && !extra.plans.length && extra.proven === PROVEN

/** Parallel workers for the simulation: one per batch where the machine has the cores. */
const WORKERS = Math.max(1, Math.min(BATCHES, (navigator.hardwareConcurrency || 4) - 1))

type Answer = { key: string; i: number; batch?: Batch; depths?: DepthCounts }

/**
 * The series outlook from the worker pool, in two steps: the finishes first, then the plans' depths in
 * later games. The showcase's own games come with the data. Answers for an older state are dropped.
 */
export function useOutlook(series: SeriesState | null, constraints: Record<string, Constraint[]>, extra: Extra, basis: Basis | null = null, shipped: Shipped = []) {
  const pool = useRef<Worker[]>([])
  const taught = useRef(new WeakMap<Worker, string>())
  const parts = useRef<{ key: string; batches: Batch[]; depths: DepthCounts[] }>({ key: '', batches: [], depths: [] })
  const [result, setResult] = useState<{ key: string; outlook: Outlook } | null>(null)
  const key = useMemo(() => (series ? JSON.stringify([series, constraints, extra]) : ''), [series, constraints, extra])
  const ready = useMemo(() => (series && untouched(extra) && !Object.values(constraints).some(list => list.length)
    ? shipped.find(s => s.key === shippedKey(series))?.outlook ?? null : null), [series, extra, constraints, shipped])
  useEffect(() => () => { pool.current.forEach(w => w.terminate()); pool.current = [] }, [])
  useEffect(() => {
    if (!series || ready) return
    parts.current = { key, batches: [], depths: [] }
    // a coach typing a limit changes the question at every letter: ask once they pause
    const timer = window.setTimeout(() => {
      while (pool.current.length < WORKERS) {
        const worker = new Worker(new URL('./core/outlook.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = (event: MessageEvent<Answer>) => {
          const { key: of, i, batch, depths } = event.data
          const p = parts.current
          if (of !== p.key) return
          if (batch) p.batches[i] = batch
          if (depths) p.depths[i] = depths
          const full = (list: unknown[]) => Array.from({ length: BATCHES }, (_, n) => list[n]).every(Boolean)
          if ((batch && full(p.batches)) || (depths && full(p.depths))) setResult({ key: of, outlook: assemble(p.batches, full(p.depths) ? p.depths : []) })
        }
        pool.current.push(worker)
      }
      pool.current.forEach(worker => teach(worker, basis, taught.current))
      pool.current.forEach((worker, w) => worker.postMessage({
        ask: 'outlook', key, url: PACK_URL, series, constraints, extra, batches: Array.from({ length: BATCHES }, (_, i) => i).filter(i => i % WORKERS === w),
      } satisfies OutlookRequest))
    }, 90)
    return () => window.clearTimeout(timer)
  }, [key, series, constraints, extra, basis, ready])
  const outlook = ready ?? (result?.key === key ? result.outlook : null)
  return { outlook, pending: !!series && !outlook }
}

/** The bans that hurt a team most in the game being drafted, worked out off the main thread. */
export function useBans(series: SeriesState | null, team: string, count: number, extra: Extra, basis: Basis | null = null, shipped: Shipped = []) {
  const worker = useRef<Worker | null>(null)
  const taught = useRef(new WeakMap<Worker, string>())
  const [result, setResult] = useState<{ key: string; bans: BanAnswer } | null>(null)
  const key = useMemo(() => (series && count > 0 ? JSON.stringify([series, team, count, extra]) : ''), [series, team, count, extra])
  const ready = useMemo(() => (series && untouched(extra) ? shipped.find(s => s.key === shippedKey(series))?.bans[team] ?? null : null), [series, extra, team, shipped])
  useEffect(() => () => worker.current?.terminate(), [])
  useEffect(() => {
    if (!series || !key || ready) return
    if (!worker.current) {
      worker.current = new Worker(new URL('./core/outlook.worker.ts', import.meta.url), { type: 'module' })
      worker.current.onmessage = (event: MessageEvent<{ key: string; bans: BanAnswer }>) => setResult(event.data)
    }
    teach(worker.current, basis, taught.current)
    worker.current.postMessage({ ask: 'bans', key, url: PACK_URL, series, team, count, extra } satisfies BansRequest)
  }, [key, series, team, count, extra, basis, ready])
  return ready ?? (result?.key === key ? result.bans : null)
}
