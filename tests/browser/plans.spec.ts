import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('opens on the plan board: both teams, eight plans, five games, and what Fearless burned', async ({ page }) => {
  await page.goto('/?game=5&slot=0&suggest=0')
  await expect(page.getByRole('heading', { level: 1, name: 'Fearless burns plans, not champions.' })).toBeVisible()
  const boards = page.locator('table.plan-board')
  await expect(boards).toHaveCount(2)
  for (const board of [boards.nth(0), boards.nth(1)]) {
    await expect(board.locator('tbody tr')).toHaveCount(8)
    await expect(board.locator('thead th')).toHaveCount(6)
  }
  await expect(page.locator('.plan-story').first()).toContainText('Split hangs on Gwen: one FlyQuest ban closes it.')
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.id}: ${v.nodes.length}`)).toEqual([])
})

test('a cell explains the plan, its best draft and the bans that close it', async ({ page }) => {
  await page.goto('/?game=5&slot=0&suggest=0')
  await page.getByRole('button', { name: /^Split, Game 5: FlyQuest closes it with 1 ban/ }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Split push' })).toBeVisible()
  await expect(page.locator('.plan-detail')).toContainText('FlyQuest closes it by banning')
  await expect(page.locator('.plan-detail .closing')).toContainText('Gwen')
  await expect(page.locator('.best-draft li')).toHaveCount(5)
})

test('a player limit typed by the coach closes the plan it breaks', async ({ page }) => {
  await page.goto('/?game=5&slot=0&suggest=0')
  await page.getByLabel('Constraints, one per line').fill('Thanatos: not Gwen')
  await expect(page.locator('.limit-chips li')).toHaveText(['Thanatos: not Gwen'])
  await expect(page.getByRole('button', { name: /^Split, Game 5: closed/ })).toBeVisible()
  await page.getByLabel('Constraints, one per line').fill('Faker: melee only')
  await expect(page.locator('.limit-chips li.is-error')).toContainText('Faker')
})

test('a plan filed on the board follows the draft live in the Draft view', async ({ page }) => {
  await page.goto('/?game=5&slot=6&suggest=0')
  await page.getByRole('button', { name: /^Split, Game 5:/ }).first().click()
  await page.getByRole('button', { name: 'File for Game 5' }).click()
  await expect(page.locator('table.plan-board.is-us thead')).toContainText('Split')
  await page.getByRole('button', { name: 'Draft', exact: true }).click()
  const live = page.locator('.plan-live')
  await expect(live).toContainText('Split')
  await expect(live).toContainText('1 ban to close')
  await expect(live).toContainText('Take Gwen now and FlyQuest cannot ban the plan away.')
})

test('before Game 1 the board projects which plan Fearless burns fastest', async ({ page }) => {
  await page.goto('/?game=1&slot=0&suggest=0')
  const stories = page.locator('.plan-story')
  await expect(stories.nth(0)).toContainText('Split burns fastest: by Game 5', { timeout: 20_000 })
  await expect(stories.nth(1)).toContainText('Pick burns fastest: by Game 5')
  await expect(page.getByRole('button', { name: /^Pick, Game 5: Cloud9 Kia closes it with 3 bans; \d+% chance it still needs 3\+ bans then/ })).toBeVisible()
})
