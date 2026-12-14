import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/** Leaguepedia's recorded answers (tests/eval/wiki.eval.ts): the browser never reaches the wiki in a test. */
const responses = JSON.parse(readFileSync('tests/fixtures/wiki/responses.json', 'utf8')) as Record<string, unknown>

async function replayWiki(page: Page, busyFirst = false) {
  let asked = 0
  await page.route('https://lol.fandom.com/**', route => {
    const url = route.request().url()
    // the schedule asks from 400 days before today: answer it with the recorded schedule whatever the day
    const key = url.includes('tables=MatchSchedule') ? Object.keys(responses).find(k => k.includes('tables=MatchSchedule'))! : url
    if (busyFirst && asked++ === 0) return route.fulfill({ json: { error: { code: 'ratelimited' } } })
    const body = responses[key]
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, body: 'not recorded' })
  })
}

async function noSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.id}: ${v.nodes.length}`)).toEqual([])
}

test('a real series loads from Leaguepedia with its drafts and every pool as it stood that day', async ({ page }) => {
  await replayWiki(page, true)
  await page.goto('/?view=plan&game=4&slot=0&suggest=0')
  await expect(page.getByRole('heading', { name: 'The burn order' })).toBeVisible()
  await page.keyboard.press('l')
  const dialog = page.getByRole('dialog', { name: 'New series' })
  await expect(dialog.getByRole('button', { name: 'Load from Leaguepedia', pressed: true })).toBeVisible()
  const final = dialog.getByRole('button', { name: /^Load Cloud9 vs FlyQuest, LCS 2026 Spring Playoffs/ })
  await expect(final).toBeVisible({ timeout: 20_000 })
  await expect(final).toContainText('3–2')
  await noSeriousAxeViolations(page)
  await final.click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })
  await expect(page.locator('.match-meta')).toContainText('LCS 2026 Spring Playoffs · Round 1 · 23 May 2026 · Patch 26.10 · Best of 5 · from Leaguepedia')
  await expect(page.locator('.match-score')).toContainText('Cloud9 2–2 FlyQuest')
  // the same series GRID recorded, read from the wiki: Cryogen is down to Alistar before Game 5
  await expect(page.locator('.call')).toContainText('Ban Alistar.')
  await page.getByRole('button', { name: /^Game 4/ }).click()
  await expect(page.locator('.call')).toContainText('Ban Karma, Alistar and Neeko.')
  await page.keyboard.press('2')
  await expect(page.getByRole('heading', { name: /Cloud9 to ban/ })).toBeVisible()
  await page.reload()
  await expect(page.locator('.match-meta')).toContainText('from Leaguepedia')
  await expect(page.locator('.match-score')).toContainText('Cloud9 2–1 FlyQuest')
})

test('a Leaguepedia error says so and offers another try', async ({ page }) => {
  await page.route('https://lol.fandom.com/**', route => route.fulfill({ status: 503, body: 'down' }))
  await page.goto('/?view=plan&game=4&slot=0&suggest=0')
  await expect(page.getByRole('heading', { name: 'The burn order' })).toBeVisible()
  await page.getByRole('region', { name: 'First visit' }).getByRole('button', { name: 'Load any series' }).click()
  const dialog = page.getByRole('dialog', { name: 'New series' })
  await expect(dialog.getByRole('alert')).toContainText('Leaguepedia answered 503.', { timeout: 20_000 })
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Plan any matchup' }).click()
  await expect(dialog.getByRole('button', { name: 'Start Game 1' })).toBeVisible()
})
