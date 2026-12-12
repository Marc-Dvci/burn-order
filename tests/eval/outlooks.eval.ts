/**
 * The showcase series' outlooks, worked out once and shipped with the data pack, so the first screen does
 * not wait for a simulation. `tests/unit/outlook.test.ts` holds the file to a fresh run.
 *
 * Run after rebuilding public/data/pack.json, src/data/traits.json or the simulation: npm run data:outlooks
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { shipShowcase } from '../../src/core/outlook'
import type { Pack } from '../../src/core/pack'

it('writes the showcase outlooks', () => {
  const pack = JSON.parse(readFileSync('public/data/pack.json', 'utf8')) as Pack
  const text = JSON.stringify(shipShowcase(pack))
  writeFileSync('public/data/showcase-outlooks.json', text)
  console.log(`${Math.round(text.length / 1024)} KB`)
})
