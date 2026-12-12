/// <reference lib="webworker" />
import type { Constraint } from './constraints'
import { augment, type LibraryTeam, type PoolEdits } from './library'
import { bestBans, rankBans } from './openers'
import { countDepths, playBatch, type BanAnswer } from './outlook'
import type { Pack } from './pack'
import { PLANS, type Plan } from './plans'
import type { SeriesState } from './series'

/** What the coach changed from the shipped pack; `plans` is empty when the library is untouched. */
export type Extra = { teams: LibraryTeam[]; pools: PoolEdits; plans: Plan[]; proven: number }
export type BansRequest = { ask: 'bans'; key: string; url: string; series: SeriesState; team: string; count: number; extra: Extra }
export type OutlookRequest = { ask: 'outlook'; key: string; url: string; series: SeriesState; batches: number[]; constraints?: Record<string, Constraint[]>; extra: Extra }

let pack: Promise<Pack> | null = null
let latest = ''
let merged: { key: string; pack: Pack } | null = null

/**
 * Plays its batches of the series and answers twice for each: first what the finishes counted, then
 * how many bans each plan needs when every later game of those finishes starts. A newer question
 * makes the rest of an old answer pointless, so it is dropped.
 */
self.onmessage = async (event: MessageEvent<OutlookRequest | BansRequest>) => {
  const request = event.data
  const { key, url, series, extra } = request
  if (request.ask === 'outlook') latest = key
  pack ??= fetch(url).then(response => response.json() as Promise<Pack>)
  const base = await pack
  const extraKey = JSON.stringify([extra.teams, extra.pools, extra.proven])
  if (merged?.key !== extraKey) merged = { key: extraKey, pack: augment(base, extra.teams, extra.pools, extra.proven) }
  const loaded = merged.pack
  const plans = extra.plans.length ? extra.plans : PLANS
  if (request.ask === 'bans') {
    self.postMessage({ key, bans: { best: bestBans(loaded, series, request.team, request.count, plans)?.champions ?? [], ranked: rankBans(loaded, series, request.team, plans) } satisfies BanAnswer })
    return
  }
  const { batches, constraints = {} } = request
  const turn = () => new Promise(resolve => setTimeout(resolve, 0))
  const played: { i: number; starts: SeriesState[] }[] = []
  for (const i of batches) {
    if (latest !== key) return
    const { batch, starts } = playBatch(loaded, series, i)
    self.postMessage({ key, i, batch })
    played.push({ i, starts })
    await turn()
  }
  for (const { i, starts } of played) {
    if (latest !== key) return
    self.postMessage({ key, i, depths: loaded.plans ? countDepths(loaded, starts, constraints, plans) : { plans: {}, players: {} } })
    await turn()
  }
}
