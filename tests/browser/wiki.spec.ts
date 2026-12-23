import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/** Leaguepedia's recorded answers (tests/eval/wiki.eval.ts): the browser never reaches the wiki in a test. */
const responses = JSON.parse(readFileSync('tests/fixtures/wiki/responses.json', 'utf8')) as Record<string, { cargoquery: { title: Record<string, string> }[] }>
const answer = (part: string) => responses[Object.keys(responses).find(k => k.includes(part))!]
const NEW = 'LCS/2027 Season/Lock-In_Round 1_1'

/** The showcase series played again after the draft file was built, under another name: the one case that needs the wiki. */
async function replayWiki(page: Page, busyFirst = false) {
  let asked = 0
  await page.route('https://lol.fandom.com/**', route => {
    const url = route.request().url()
    if (busyFirst && asked++ === 0) return route.fulfill({ json: { error: { code: 'ratelimited' } } })
    if (url.includes('tables=MatchSchedule')) {
      const row = answer('tables=MatchSchedule').cargoquery.find(r => r.title.MatchId === 'LCS/2026 Season/Spring Playoffs_Round 1_1')!.title
      return route.fulfill({ json: { cargoquery: [{ title: { ...row, MatchId: NEW, OverviewPage: 'LCS/2027 Season/Lock-In', 'DateTime UTC': '2027-01-20 20:00:00' } }] } })
    }
    const body = url.includes('PicksAndBansS7') ? answer('PicksAndBansS7') : url.includes('COUNT') ? answer('COUNT') : undefined
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, body: 'not recorded' })
  })
}

async function noSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join('; ')}`)).toEqual([])
}

const opened = async (page: Page) => {
  await page.goto('/?view=plan&game=4&slot=0&suggest=0')
  await expect(page.getByRole('heading', { name: 'The burn order' })).toBeVisible()
  await page.keyboard.press('l')
  const dialog = page.getByRole('dialog', { name: 'New series' })
  await expect(dialog.getByRole('button', { name: 'Load a series', pressed: true })).toBeVisible()
  return dialog
}

test('a series since January 2025 opens with Leaguepedia down: drafts, pools, a report and a forecast as of that day', async ({ page }) => {
  await page.route('https://lol.fandom.com/**', route => route.abort())
  const dialog = await opened(page)
  await dialog.getByRole('combobox').fill('t1')
  await dialog.getByRole('option', { name: /^T1\s*LoL Champions Korea/ }).click()
  const semifinal = dialog.getByRole('button', { name: 'Load T1 vs Bilibili Gaming, 2026 World Championship Main Event, 8 November 2026' })
  await expect(semifinal).toContainText('1–3')
  await expect(dialog.getByRole('status')).toContainText('Leaguepedia could not be reached. Series played before 10 December 2026 are below.', { timeout: 15_000 })
  await noSeriousAxeViolations(page)
  await semifinal.click()
  await expect(page.locator('.match-score')).toContainText('T1 1–2 Bilibili Gaming')
  await expect(page.locator('.match-meta')).toContainText('2026 World Championship Main Event · Semifinals · 8 November 2026 · Patch 26.20 · Best of 5')
  await expect(page.locator('.call')).toContainText(/Ban .+\./, { timeout: 20_000 })
  await expect(page.locator('.call-price')).toContainText(/It leaves .+ open, Bilibili Gaming's likeliest pick/, { timeout: 20_000 })
  await expect(page.locator('.whatif-table')).toContainText('They run it')
  await page.keyboard.press('3')
  await expect(page.locator('.scout-head')).toContainText('the year before 8 November 2026')
  await expect(page.locator('.scout-answers')).toContainText('They ban Orianna and pick Ezreal.')
  await expect(page.locator('.scout')).toContainText('The plans they run')
  await noSeriousAxeViolations(page)
  await page.keyboard.press('4')
  await expect(page.locator('.brief')).toContainText('data to 8 November 2026')
  await expect(page.locator('.brief footer')).toContainText('Leaguepedia drafts')
  await page.reload()
  await expect(page.locator('.brief h1')).toContainText('T1 1–2 Bilibili Gaming')
})

test('a series played since the file was built loads from Leaguepedia, with a pause when it asks for one', async ({ page }) => {
  await replayWiki(page, true)
  const dialog = await opened(page)
  const fresh = dialog.getByRole('button', { name: /^Load Cloud9 vs FlyQuest, LCS 2027 Lock-In, 20 January 2027/ })
  await expect(fresh).toBeVisible({ timeout: 20_000 })
  await fresh.click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })
  await expect(page.locator('.match-meta')).toContainText('LCS 2027 Lock-In')
  await expect(page.locator('.match-score')).toContainText('Cloud9 2–2 FlyQuest')
  // the same series GRID recorded, read from the wiki: Cryogen is down to Alistar before Game 5
  await expect(page.locator('.call')).toContainText('Ban Alistar.')
  await page.getByRole('button', { name: /^Game 4/ }).click()
  await expect(page.locator('.call')).toContainText('Ban Karma, Alistar and Neeko.')
  await page.keyboard.press('2')
  await page.locator('.turn-track').click()
  await expect(page.getByRole('heading', { name: /Cloud9 to ban/ })).toBeVisible()
  await page.reload()
  await expect(page.locator('.match-score')).toContainText('Cloud9 2–1 FlyQuest')
})

test('every opening Cloud9 had is listed in Scout, and opens its game on the board', async ({ page }) => {
  await page.route('https://lol.fandom.com/**', route => route.abort())
  await page.goto('/?view=plan&game=4&slot=0&suggest=0')
  await expect(page.locator('.detail')).toContainText('Cloud9 Kia started 17 drafts with an opponent this thin since July 2025. In 16 the player still had a proven champion open when the turn to pick came.', { timeout: 15_000 })
  await page.getByRole('button', { name: 'See each one' }).click()
  await expect(page.getByText('You had 17 openings and left 16 of them open.')).toBeVisible()
  await expect(page.locator('.openings tbody tr')).toHaveCount(8)
  await page.getByRole('button', { name: 'Show all 17' }).click()
  await expect(page.locator('.openings tbody tr')).toHaveCount(17)
  await noSeriousAxeViolations(page)
  await page.getByRole('button', { name: /^Open Game 3 of Cloud9 vs RED Canids/ }).click()
  await expect(page.locator('.match-score')).toContainText('RED Canids')
  await expect(page.getByRole('button', { name: /^Game 3/ })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.call')).toContainText('Ban Vi.', { timeout: 20_000 })
})

test('Scout reads any team', async ({ page }) => {
  await page.goto('/?view=scout&game=4&slot=0')
  await expect(page.locator('.scout-answers')).toContainText('They ban')
  await page.getByRole('button', { name: 'Another team…' }).click({ timeout: 15_000 })
  const dialog = page.getByRole('dialog', { name: 'Scout a team' })
  await dialog.getByRole('combobox').fill('gen.g')
  await dialog.getByRole('combobox').press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Gen.G' })).toBeVisible()
  await expect(page.locator('.scout')).toContainText('Chovy')
  await expect(page.locator('.scout-head')).toContainText('the year before 23 May 2026')
})
