import { useEffect, useMemo, useRef, useState } from 'react'
import ddragon from './data/ddragon.json'
import type { Pack } from './core/pack'
import type { Constraint } from './core/constraints'
import type { SeriesState } from './core/series'
import type { Outlook } from './core/simulate'

export const PACK_URL = new URL('data/pack.json', document.baseURI).href

export function usePack() {
  const [pack, setPack] = useState<Pack | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    fetch(PACK_URL)
      .then(response => {
        if (!response.ok) throw new Error(`The data pack answered ${response.status}.`)
        return response.json() as Promise<Pack>
      })
      .then(setPack, (reason: Error) => setError(reason.message))
  }, [])
  return { pack, error }
}

/** Run the series simulation in a worker; stale answers for an older state are dropped. */
export function useOutlook(series: SeriesState | null, rollouts = 400, constraints: Record<string, Constraint[]> = {}) {
  const worker = useRef<Worker | null>(null)
  const [result, setResult] = useState<{ key: string; outlook: Outlook } | null>(null)
  const key = useMemo(() => (series ? JSON.stringify([series, constraints]) : ''), [series, constraints])
  useEffect(() => {
    worker.current = new Worker(new URL('./core/outlook.worker.ts', import.meta.url), { type: 'module' })
    worker.current.onmessage = (event: MessageEvent<{ key: string; outlook: Outlook }>) => setResult(event.data)
    return () => worker.current?.terminate()
  }, [])
  useEffect(() => {
    if (!series || !worker.current) return
    worker.current.postMessage({ key, url: PACK_URL, series, rollouts, seed: 11, constraints })
  }, [key, series, rollouts, constraints])
  return { outlook: result?.key === key ? result.outlook : null, pending: !!series && result?.key !== key, last: result?.outlook ?? null }
}

const ids = ddragon.ids as Record<string, string>

export function portrait(champion: string) {
  const id = ids[champion]
  return id ? `https://ddragon.leagueoflegends.com/cdn/${ddragon.version}/img/champion/${id}.png` : null
}
