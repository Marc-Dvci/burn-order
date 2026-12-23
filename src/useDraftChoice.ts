import { useMemo, useState } from 'react'
import { ROLES } from './core/pack'
import { solve, type Field, type Intent } from './core/lineup'
import { nextTurn, type SeriesState } from './core/series'
import { optionsFor, type Window } from './core/turns'

type Browse = { source: Field; skipped: string[]; preferred?: Window; error?: string }

// Keep the desk, single-pick comparisons and printable brief on the same projection.
// A pass is local to the current decision. A new lock or plan creates a fresh field.
export function useDraftChoice(base: Field, series: SeriesState, us: string, intent: Intent) {
  const [browse, setBrowse] = useState<Browse>()
  const active = browse?.source === base ? browse : undefined
  const { skipped, preferred } = active ?? {}
  const turn = nextTurn(series)
  const banning = turn?.team === us && turn.kind === 'ban'
  const field = useMemo(() => {
    if (!skipped?.length || banning) return base
    const lists = { ...base.lists }
    for (const r of ROLES) lists[r] = lists[r].filter(o => !skipped.includes(o.c))
    return { ...base, lists }
  }, [base, skipped, banning])
  const line = useMemo(() => preferred
    ? solve(field, [], {}, {}, [...field.locks, ...preferred.picks])
    : solve(field), [field, preferred])
  const options = useMemo(() => {
    const all = optionsFor(series, us, field, line, intent)
    if (!preferred) return all
    return [preferred, ...all.filter(w => w.picks.join() !== preferred.picks.join())]
  }, [series, us, field, line, intent, preferred])
  return { field, line, options, active, skipped, setBrowse }
}
