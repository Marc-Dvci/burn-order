/// <reference lib="webworker" />
import { inputsFor } from './board'
import type { Constraint } from './constraints'
import type { Pack } from './pack'
import { bansToClose, PLANS } from './plans'
import type { SeriesState } from './series'
import { simulate } from './simulate'

type Request = { key: string; url: string; series: SeriesState; rollouts: number; seed: number; constraints?: Record<string, Constraint[]> }

let pack: Promise<Pack> | null = null
let latest = ''

/**
 * Plays the series out and answers twice: first the outlook, then, for each later game a simulated
 * series reaches, the share of those series in which each plan still needs three bans or more to close
 * when that game starts (one ban phase is not enough).
 */
self.onmessage = async (event: MessageEvent<Request>) => {
  const { key, url, series, rollouts, seed, constraints = {} } = event.data
  latest = key
  pack ??= fetch(url).then(response => response.json() as Promise<Pack>)
  const loaded = await pack
  const starts: SeriesState[] = []
  const outlook = simulate(loaded, series, rollouts, seed, loaded.plans ? s => { starts.push(s) } : undefined)
  self.postMessage({ key, outlook })
  if (!loaded.plans || !starts.length) return
  await new Promise(resolve => setTimeout(resolve, 0))
  if (latest !== key) return
  const deep: Record<string, Record<number, Record<string, number>>> = {}
  const reached: Record<number, number> = {}
  for (const s of starts) {
    const game = s.games.length
    reached[game] = (reached[game] ?? 0) + 1
    for (const team of s.teams) {
      const inputs = inputsFor(loaded, s, team, game - 1, constraints[team] ?? [])
      const row = ((deep[team] ??= {})[game] ??= {})
      for (const plan of PLANS) {
        row[plan.id] ??= 0
        if (bansToClose(plan, inputs.candidates, undefined, [], 2).bans === null) row[plan.id]++
      }
    }
  }
  for (const team of Object.keys(deep)) {
    for (const game of Object.keys(deep[team]).map(Number)) {
      for (const id of Object.keys(deep[team][game])) deep[team][game][id] /= reached[game]
    }
  }
  if (latest === key) self.postMessage({ key, outlook: { ...outlook, plansDeep: deep } })
}
