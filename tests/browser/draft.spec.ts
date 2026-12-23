import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

async function noSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([])
}

async function simulated(page: Page) {
  await expect(page.locator('.advice')).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 })
}

test('opens Game 4 at Cloud9 Kia’s first ban with its best bans and what FlyQuest wants', async ({ page }) => {
  await page.goto('/?view=series&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  await expect(page.getByRole('heading', { name: /Cloud9 Kia to ban/ })).toBeVisible()
  await expect(page.getByLabel('Your best options').getByRole('listitem')).toHaveCount(6)
  await expect(page.getByLabel('Your best options').getByRole('listitem').first()).toContainText("one of Cryogen's last 3 proven champions")
  await expect(page.locator('.dry-note')).toContainText('Cryogen is down to 3 proven champions')
  await expect(page.locator('.context-strip')).toContainText('30 champions burned by earlier games')
  await simulated(page)
  await expect(page.locator('.wants li')).toHaveCount(6)
  await expect(page.locator('.advice')).toContainText(/ban now or take at slot 7|Ban it/)
  await expect(page.locator('.series-baseline p')).toBeHidden()
  await page.locator('.series-baseline summary').click()
  await expect(page.locator('.series-baseline p')).toContainText('win the series')
  await page.locator('.forecast-check summary').click()
  await expect(page.locator('.forecast-check p')).toContainText('19.2%')
  await page.getByText('Both teams’ pools', { exact: false }).first().click()
  await expect(page.locator('.ledger-row')).toHaveCount(10)
  await noSeriousAxeViolations(page)
})

test('at a pick, opponent demand separates viable alternatives from the current call', async ({ page }) => {
  await page.goto('/?view=series&game=4&slot=9&suggest=0')
  await page.locator('.turn-track').click()
  await simulated(page)
  await expect(page.locator('.advice .eyebrow')).toContainText('next you pick')
  await expect(page.locator('.wants li.is-take').first()).toContainText('Alternative pick')
  await expect(page.locator('.wants li.is-take').first()).toContainText('Aurora')
  await expect(page.locator('.take strong')).toHaveText(['Taliyah', 'Yunara'])
})

test('on our turn the forecast of our own ban is one tab away; on theirs it is the list', async ({ page }) => {
  await page.goto('/?view=draft&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  await page.getByRole('button', { name: 'What FlyQuest expects' }).click()
  await expect(page.getByLabel('Forecast').getByRole('listitem')).toHaveCount(6)
  await page.getByRole('button', { name: 'Play the real ban' }).click()
  await expect(page.getByRole('heading', { name: /FlyQuest to ban/ })).toBeVisible()
  await expect(page.getByLabel('Forecast').getByRole('listitem')).toHaveCount(6)
  await expect(page.getByRole('button', { name: 'What FlyQuest expects' })).toHaveCount(0)
})

test('a plan filed on the board is followed live, with the bans the other team has left', async ({ page }) => {
  await page.goto('/?view=plan&game=4&slot=0')
  await page.getByLabel('Plan for Game 4').selectOption({ label: 'Engage' })
  await page.keyboard.press('Tab')
  await page.getByRole('button', { name: 'Draft', exact: true }).click()
  await page.locator('summary').filter({ hasText: 'Series templates' }).click()
  const live = page.locator('.plan-live')
  await expect(live).toContainText('Engage')
  await expect(live).toContainText('FlyQuest has 5 bans left: bans alone cannot close it.')
})

test('a burned champion cannot be chosen and says which game used it', async ({ page }) => {
  await page.goto('/?view=series&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  const burned = page.getByRole('button', { name: /Played in Game 1/ }).first()
  await expect(burned).toBeDisabled()
})

test('playing the real draft ranks each action and undo restores the slot', async ({ page }) => {
  await page.goto('/?view=series&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  await page.getByRole('button', { name: 'Play the real ban' }).click()
  await expect(page.getByRole('heading', { name: /FlyQuest to ban/ })).toBeVisible()
  await expect(page.locator('.slot.is-done')).toHaveCount(1)
  await expect(page.locator('.slot.is-done .slot-rank')).toHaveText(/#\d+/)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Cloud9 Kia to ban/ })).toBeVisible()
  await page.keyboard.press('Control+Y')
  await expect(page.locator('.slot.is-done')).toHaveCount(1)
})

test('typing a name and pressing Enter enters it', async ({ page }) => {
  await page.goto('/?view=series&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  const search = page.getByRole('textbox', { name: 'Find a champion' })
  await search.fill('ahr')
  await search.press('Enter')
  await expect(page.locator('.slot.is-done .slot-name')).toHaveText('Ahri')
})

test('finishing Game 4 opens Game 5 with forty champions burned', async ({ page }) => {
  await page.goto('/?view=series&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  for (let i = 0; i < 20; i++) await page.locator('button.real').click()
  await page.getByRole('button', { name: /real result/ }).click()
  await page.getByRole('button', { name: 'Open Game 5' }).click()
  await expect(page.locator('.context-strip')).toContainText('40 champions burned')
  await expect(page.getByRole('button', { name: 'Game 5' })).toHaveAttribute('aria-current', 'page')
})

test('the scout report answers what repeats and what changes in Games 3 to 5', async ({ page }) => {
  await page.goto('/?view=scout&suggest=0')
  await expect(page.getByRole('heading', { level: 1, name: 'FlyQuest' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What repeats' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Games 3 to 5', exact: true })).toBeVisible()
  await expect(page.locator('.tally li').first()).toContainText(/of \d+/)
  await page.getByRole('button', { name: 'Red side' }).click()
  await expect(page.locator('.rift figcaption')).toContainText('on red side')
  await page.getByRole('group', { name: 'Team' }).getByRole('button', { name: 'Cloud9 Kia (you)' }).click()
  await expect(page.locator('.scout-head .eyebrow')).toContainText('Self-scout')
  await noSeriousAxeViolations(page)
})

test('the brief prints one page without the app chrome', async ({ page }) => {
  await page.goto('/?view=brief&game=4&slot=0')
  await expect(page.getByRole('heading', { name: /Cloud9 Kia 2–1 FlyQuest/ })).toBeVisible()
  await expect(page.locator('.brief-wants:not(.brief-burn) tbody tr').first()).toBeVisible()
  await expect(page.locator('.brief-call')).toContainText('Ban Karma, Alistar and Neeko.')
  await expect(page.getByRole('heading', { name: 'What FlyQuest wants · your next action is a ban' })).toBeVisible()
  await noSeriousAxeViolations(page)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.topbar')).toBeHidden()
  const pdf = (await page.pdf({ format: 'A4', printBackground: true })).toString('latin1')
  expect(pdf.match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1)
})

test('the production build reopens offline', async ({ page, context }) => {
  await page.goto('/?view=series&game=4&slot=0&suggest=0')
  await page.locator('.turn-track').click()
  await expect(page.getByRole('heading', { name: /to ban/ })).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.locator('.turn-track').click()
  await expect(page.getByRole('heading', { name: /to ban/ })).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await page.locator('.turn-track').click()
  await expect(page.getByRole('heading', { name: /to ban/ })).toBeVisible()
  await context.setOffline(false)
})
