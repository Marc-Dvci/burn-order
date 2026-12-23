import { useEffect, useMemo, useState } from 'react'
import type { Pack } from './core/pack'
import { compare, type Query } from './core/turns'

type Result = ReturnType<typeof compare>
type Job = { key: string; query: Query }

// One job in flight and one replaceable request. A quick sequence of edits never
// leaves the current draft behind a queue of simulations for obsolete positions.
export function useReviews(pack: Pack, query: Query | null) {
  const request = useMemo(() => {
    if (!query) return null
    const input = { ...query, intent: { ...query.intent, instruction: '' } }
    return { key: JSON.stringify(input), query: input }
  }, [query])
  const [results, setResults] = useState<{ pack: Pack; cache: Map<string, Result> }>()
  const engine = useMemo(() => {
    let worker: Worker | undefined
    let pending: Job | null = null
    let busy: Job | null = null
    let failed = false
    const cache = new Map<string, Result>()
    const pump = () => {
      if (busy || !pending) return
      busy = pending
      pending = null
      if (failed) return finish(compare(pack, busy.query))
      try {
        if (!worker) {
          worker = new Worker(new URL('./turns.worker.ts', import.meta.url), { type: 'module' })
          worker.onmessage = event => finish(event.data.result)
          worker.onerror = event => { event.preventDefault(); recover() }
          worker.onmessageerror = recover
          worker.postMessage({ pack })
        }
        worker.postMessage({ query: busy.query })
      } catch { recover() }
    }
    function finish(result: Result) {
      if (!busy) return
      const { key } = busy
      busy = null
      if (cache.size >= 12) cache.delete(cache.keys().next().value!)
      cache.set(key, result)
      if (!pending) setResults({ pack, cache: new Map(cache) })
      pump()
    }
    function recover() {
      failed = true
      worker?.terminate()
      if (busy) finish(compare(pack, busy.query))
    }
    return {
      ask(job: Job | null) {
        pending = null
        if (!job || busy?.key === job.key) return
        const hit = cache.get(job.key)
        if (hit) {
          // A simulation for an earlier edit may still be in flight. Evict the
          // least recently viewed comparison when it finishes, never this one.
          cache.delete(job.key)
          cache.set(job.key, hit)
          setResults(old => old?.pack === pack && old.cache.has(job.key) ? old : { pack, cache: new Map(cache) })
          return
        }
        pending = job
        pump()
      },
      stop() {
        pending = busy = null
        worker?.terminate()
        worker = undefined
      },
    }
  }, [pack])
  useEffect(() => () => engine.stop(), [engine])
  useEffect(() => engine.ask(request), [engine, request])
  return request && results?.pack === pack ? results.cache.get(request.key) : undefined
}
