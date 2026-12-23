import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

async function noSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.id}: ${v.nodes.length}`)).toEqual([])
}

test('opens on the call: which bans finish a player, and which plan to play', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cloud9 Kia 2–1 FlyQuest')
  const call = page.getByRole('region', { name: 'The call for Game 4' })
  await expect(call).toContainText('Ban Karma, Alistar and Neeko.')
  await expect(call).toContainText('They are the last three proven champions Cryogen has')
  await expect(call).toContainText('Play the engage plan.')
  await expect(call.locator('.is-them .portrait')).toHaveCount(3)
  await expect(call.locator('.is-us .portrait')).toHaveCount(5)
  for (const banned of ['Karma', 'Alistar', 'Neeko']) await expect(call.locator(`.is-us .portrait[title="${banned}"]`)).toHaveCount(0)
  await expect(page.getByLabel('Plan for Game 4')).toHaveValue('engage')
  await noSeriousAxeViolations(page)
})

test('the boards count what each player has left and what each plan takes to close, game by game', async ({ page }) => {
  await page.goto('/?view=plan&game=5&slot=0')
  const them = page.locator('.team-board.is-them')
  await expect(them.locator('.players tbody tr')).toHaveCount(5)
  await expect(them.locator('.plan-board tbody tr')).toHaveCount(8)
  for (const [game, left] of [[1, 8], [2, 7], [3, 5], [4, 3]] as const) {
    await expect(them.getByRole('button', { name: `Cryogen, Game ${game}: ${left} proven champions left` })).toBeVisible()
  }
  await expect(them.getByRole('button', { name: 'Cryogen, Game 5: 1 proven champion left' })).toBeVisible()
})

test('before Game 1 the board shows where each row usually stands in later games', async ({ page }) => {
  await page.goto('/?view=plan&game=1&slot=0')
  const them = page.locator('.team-board.is-them')
  await expect(them.getByRole('button', { name: 'Cryogen, Game 5: usually 3 proven champions left' })).toBeVisible()
  await expect(them.getByRole('button', { name: /^Pick, Game 5: usually Cloud9 Kia closes it with \d bans?/ })).toBeVisible()
  await expect(page.locator('.call')).toContainText('Cryogen runs dry first: 8 proven champions today, usually three by Game 5.')
})

test('a player cell shows the champions behind the number, and sends them to the ban what-if', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  const detail = page.locator('.detail')
  await expect(detail.getByRole('heading', { name: 'Cryogen' })).toBeVisible()
  await expect(detail.locator('.pool-list li')).toHaveText([/Karma/, /Alistar/, /Neeko/])
  await expect(detail).toContainText('the other team wins 5.3 points more often')
  await page.locator('.team-board.is-us').getByRole('button', { name: /^Thanatos, Game 4:/ }).click()
  await expect(detail.getByRole('heading', { name: 'Thanatos' })).toBeVisible()
  await page.locator('.team-board.is-them').getByRole('button', { name: /^Cryogen, Game 4:/ }).click()
  await detail.getByRole('button', { name: 'Try banning all 3' }).click()
  await expect(page.locator('.whatif-table tbody tr.is-hit')).toHaveCount(8)
})

test('a plan cell explains the plan, its best draft and the bans that close it', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  await page.locator('.team-board.is-us').getByRole('button', { name: /^Split, Game 4: FlyQuest closes it with 1 ban/ }).click()
  const detail = page.locator('.detail')
  await expect(detail.getByRole('heading', { name: 'Split push' })).toBeVisible()
  await expect(detail.locator('.closing')).toContainText('Gwen')
  await expect(detail.locator('.best-draft li')).toHaveCount(5)
  await detail.getByRole('button', { name: 'File for Game 4' }).click()
  await expect(page.getByLabel('Plan for Game 4')).toHaveValue('split')
})

test('a filed plan reads the same on the board and in the burn order, with the mix of its draft', async ({ page }) => {
  await page.goto('/?view=plan&game=1&slot=0')
  const cards = page.locator('.burn-game')
  for (const i of [0, 1, 2, 3, 4]) {
    const shown = await cards.nth(i).locator('.burn-depth b').innerText()
    await expect(page.locator('.team-board.is-us .cell.is-filed').filter({ hasText: shown }).and(page.locator(`[data-cell$="-${i + 1}"]`))).toHaveCount(1)
    await expect(cards.nth(i).locator('.burn-mix')).toContainText(/\d A[DP]/)
  }
})

test('a ban we try also leaves our own draft for that game', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  const draft = page.getByRole('list', { name: 'Game 4 draft' })
  await expect(draft.locator('li')).toHaveCount(5)
  const first = await draft.locator('.portrait').first().getAttribute('title')
  await page.locator('.whatif').getByRole('button', { name: 'Karma', exact: true }).click()
  await page.locator('.whatif').getByRole('textbox', { name: 'Another champion to ban' }).fill(first!)
  await page.locator('.whatif').getByRole('textbox', { name: 'Another champion to ban' }).press('Enter')
  await expect(draft.locator(`.portrait[title="${first}"]`)).toHaveCount(0)
})

test('taking a ban back reopens what it closed', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  const whatif = page.locator('.whatif')
  await expect(whatif.getByRole('row', { name: /^Pick / })).toContainText('closed')
  await whatif.getByRole('button', { name: 'Alistar' }).click()
  await expect(whatif.getByRole('row', { name: /^Pick / })).not.toContainText('closed')
  await whatif.getByRole('textbox', { name: 'Another champion to ban' }).fill('jhin')
  await whatif.getByRole('textbox', { name: 'Another champion to ban' }).press('Enter')
  await expect(whatif.getByRole('button', { name: 'Jhin' })).toHaveAttribute('aria-pressed', 'true')
  await whatif.getByRole('button', { name: 'Back to the best 3' }).click()
  await expect(whatif.getByRole('row', { name: /^Pick / })).toContainText('closed')
})

test('counting every stage pick widens the pools, and three games narrows them', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  const cryogen = page.locator('.team-board.is-them').getByRole('button', { name: /^Cryogen, Game 4:/ })
  await expect(cryogen).toHaveText('3')
  await page.getByLabel('Stage games a champion needs to count').selectOption('1')
  await expect(cryogen).toHaveText('7')
  await expect(page.locator('.call')).not.toContainText('the last three proven champions')
  await page.getByLabel('Stage games a champion needs to count').selectOption('3')
  await expect(cryogen).toHaveText('3')
})

test('a player limit typed by the coach closes the plan it breaks', async ({ page }) => {
  await page.goto('/?view=plan&game=5&slot=0&suggest=0')
  const split = page.locator('.team-board.is-us').getByRole('button', { name: /^Split, Game 5:/ })
  await expect(split).toHaveAttribute('aria-label', /FlyQuest closes it with 1 ban/)
  await page.getByLabel('Constraints, one per line').fill('Thanatos: not Gwen')
  await expect(page.locator('.limit-chips li')).toHaveText(['Thanatos: not Gwen'])
  await expect(split).toHaveAttribute('aria-label', /closed/)
  await page.getByLabel('Constraints, one per line').fill('Faker: melee only')
  await expect(page.locator('.limit-chips li.is-error')).toContainText('Faker')
})

test('stepping through the games burns the board down', async ({ page }) => {
  await page.goto('/?view=plan&game=1&slot=0')
  const games = page.getByRole('navigation', { name: 'Games' })
  for (const [game, score] of [[2, '1–0'], [3, '2–0'], [4, '2–1'], [5, '2–2']] as const) {
    await games.getByRole('button', { name: new RegExp(`^Game ${game}`) }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText(score)
    for (let g = game; g <= 5; g++) await expect(page.getByLabel(`Plan for Game ${g}`)).not.toHaveValue('')
  }
})
