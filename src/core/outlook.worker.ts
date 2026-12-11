/// <reference lib="webworker" />
import { inputsFor } from './board'
import { burnsFrom } from './burn'
import type { Constraint } from './constraints'
import { augment, type LibraryTeam, type PoolEdits } from './library'
import type { Pack } from './pack'
import { bansToClose, PLANS, type Plan } from './plans'
import type { SeriesState } from './series'
import { simulate } from './simulate'

type Extra = { teams: LibraryTeam[]; pools: PoolEdits; plans: Plan[] }
type Request = { key: string; url: string; series: SeriesState; rollouts: number; seed: number; constraints?: Record<string, Constraint[]>; extra?: Extra | null }

let pack: Promise<Pack> | null = null
let latest = ''
let merged: { key: string; pack: Pack } | null = null

/**
 * Plays the series out and answers twice: first the outlook, then, for each later game a simulated
 * series reaches, the share of those series in which each plan still needs three bans or more to close
 * when that game starts (one ban phase is not enough).
 */
self.onmessage = async (event: MessageEvent<Request>) => {
  const { key, url, series, rollouts, seed, constraints = {}, extra } = event.data
  latest = key
  pack ??= fetch(url).then(response => response.json() as Promise<Pack>)
  const base = await pack
  const extraKey = extra ? JSON.stringify([extra.teams, extra.pools]) : ''
  if (merged?.key !== extraKey) merged = { key: extraKey, pack: extra ? augment(base, extra.teams, extra.pools) : base }
  const loaded = merged.pack
  const plans = extra?.plans.length ? extra.plans : PLANS
  const starts: SeriesState[] = []
  const outlook = simulate(loaded, series, rollouts, seed, loaded.plans ? s => { starts.push(s) } : undefined)
  self.postMessage({ key, outlook })
  if (!loaded.plans || !starts.length) return
  await new Promise(resolve => setTimeout(resolve, 0))
  if (latest !== key) return
  const deep: Record<string, Record<number, Record<string, number>>> = {}
  const burns = burnsFrom(starts, series)
  const reached: Record<number, number> = {}
  for (const s of starts) {
    const game = s.games.length
    reached[game] = (reached[game] ?? 0) + 1
    for (const team of s.teams) {
      const inputs = inputsFor(loaded, s, team, game - 1, constraints[team] ?? [])
      const row = ((deep[team] ??= {})[game] ??= {})
      for (const plan of plans) {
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
  if (latest === key) self.postMessage({ key, outlook: { ...outlook, plansDeep: deep, burnsBefore: burns } })
}
