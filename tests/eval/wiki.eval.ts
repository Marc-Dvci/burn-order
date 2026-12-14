/**
 * Records the Leaguepedia answers the wiki tests replay: the showcase series (Cloud9 vs FlyQuest, LCS 2026
 * Spring Playoffs, 23 May 2026) and Cloud9's schedule around it, read once from the live Cargo API.
 *
 * Run when the importer's queries change: npx vitest run --config vitest.eval.config.ts tests/eval/wiki.eval.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { loadSeries, schedule, teamsToday, type WikiMatch } from '../../src/core/wiki'

const DIR = 'tests/fixtures/wiki'
const SHOWCASE = 'LCS/2026 Season/Spring Playoffs_Round 1_1'

it('records the Leaguepedia answers behind the wiki tests', async () => {
  mkdirSync(DIR, { recursive: true })
  const recorded: Record<string, unknown> = {}
  const polite = async (url: string | URL | Request, init?: RequestInit) => {
    await new Promise(r => setTimeout(r, 4000))
    const response = await fetch(url, { ...init, headers: { 'User-Agent': 'BurnOrder-tests/1.0' } })
    const body = await response.json()
    recorded[String(url)] = body
    return new Response(JSON.stringify(body), { status: response.status })
  }
  const matches = await schedule('Cloud9', '2026-05-01', { fetch: polite as typeof fetch }, '2026-12-14 00:00:00')
  const match = matches.find(m => m.id === SHOWCASE) as WikiMatch
  if (!match) throw new Error('showcase match not found')
  const loaded = await loadSeries(match, { fetch: polite as typeof fetch })
  const today = await teamsToday(['FlyQuest', 'Cloud9'], '2026-12-10', { fetch: polite as typeof fetch })
  writeFileSync(`${DIR}/responses.json`, JSON.stringify(recorded))
  console.log(Object.keys(recorded).length, 'responses;', loaded.record.games.length, 'games;', loaded.stageGames, 'stage games;', today.stageGames)
})
