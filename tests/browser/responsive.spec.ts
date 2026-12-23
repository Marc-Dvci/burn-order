import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

async function open(page: Page) {
  await page.goto('/?view=draft&game=2&slot=7')
  await expect(page.locator('.take strong')).toHaveText(['Yunara', 'Lulu'])
  await expect(page.locator('.response')).toHaveAttribute('aria-busy', 'false')
}

test('a late archive cannot replace a visible recommendation or undo an edit', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/drafts.bin', async route => { await gate; await route.continue() })
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('.take')).toHaveCount(0)
  await page.getByRole('button', { name: 'Start with team pools' }).click()
  const call = page.locator('.take strong')
  await expect(call).toHaveCount(2)
  await page.locator('.swipe-action').click()
  await expect(page.getByRole('button', { name: /^Restore / })).toBeVisible()
  const before = await call.allTextContents()
  release()
  await expect(page.getByRole('button', { name: 'Use match history' })).toBeVisible()
  await expect(call).toHaveText(before)
  await expect(page.getByRole('button', { name: /^Restore / })).toBeVisible()
  await page.getByRole('button', { name: 'Use match history' }).click()
  await expect(page.locator('.pair-evidence')).toContainText('715')
})

test('slow series forecasts do not block the draft or access to the selected pair', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/showcase-outlooks.json', async route => { await gate; await route.continue() })
  await page.setViewportSize({ width: 390, height: 844 })
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await page.locator('.pair-evidence').click({ timeout: 5000 })
    await expect(page.getByLabel('Filter partners')).toHaveValue('Yunara + Lulu')
    await expect(page.locator('.pair-row')).toHaveCount(1)
    await expect(page.locator('.pair-row')).toContainText('715 together')
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page.locator('.pair-row').filter({ hasText: 'Kalista + Renata Glasc' })).toBeVisible()
  } finally { release() }
  await page.keyboard.press('Escape')
  await expect(page.locator('.take strong')).toHaveText(['Yunara', 'Lulu'])
})

test('manual entry stays on the draft and never substitutes another champion for a blocked pick', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  const button = page.getByRole('button', { name: /Manual entry/ })
  await button.click()
  const modal = page.getByRole('dialog')
  const search = modal.getByRole('textbox', { name: 'Find a champion' })
  await expect(search).toBeFocused()
  await search.press('Enter')
  await expect(modal).toBeVisible()
  await search.fill('j4')
  await expect(modal.locator('.picker-hint')).toContainText('Jarvan IV · Picked this game')
  await search.press('Enter')
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(button).toBeFocused()
  await page.keyboard.press('/')
  await search.fill('lu')
  await search.press('ArrowDown')
  const pick = await modal.locator('.picker-selected span').last().innerText()
  await search.press('Enter')
  await expect(modal).toHaveCount(0)
  await expect(page.locator('.five-row.locked .role-pick b')).toHaveText([pick])
  await expect(page.locator('.turn-track .past')).toHaveCount(8)
  expect(await page.evaluate(() => scrollY)).toBeLessThan(20)
})

test('touch-sized panel switch, replies, undo and conflicted locks work at narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  for (const width of [320, 360, 390, 430, 768, 820]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(page.locator('.game-tab').last()).toBeInViewport()
    await expect(page.locator('.take-actions .primary')).toBeInViewport()
    const toggle = page.getByRole('button', { name: 'Test replies' })
    await expect(toggle).toBeInViewport()
    await toggle.click()
    await expect(page.locator('.reply.stress')).toBeVisible()
    await page.getByRole('button', { name: /Our five ·/ }).click()
    await expect(page.locator('.five-lines')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Test replies' }).click()
  await page.locator('.reply.stress').first().click()
  await expect(page.locator('.five-row.locked .role-pick b')).toHaveText(['Yunara', 'Lulu'])
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('.five-row.locked')).toHaveCount(0)
  await page.goto('/?view=draft&game=2&slot=11')
  await expect(page.locator('.no-fit')).toBeVisible()
  const recorded = page.locator('.five-row.locked .role-pick b')
  await expect(recorded).toHaveCount(2)
  const pair = await recorded.allTextContents()
  await page.getByRole('button', { name: 'Compare plans' }).click()
  const preview = page.locator('.repair-preview').first()
  const names = await preview.locator('.portrait').evaluateAll(nodes => nodes.map(n => n.getAttribute('title')!))
  expect(names).toHaveLength(5)
  expect(names).toEqual(expect.arrayContaining(pair))
  await preview.click()
  await expect(page.locator('.no-fit')).toHaveCount(0)
  await expect(recorded).toHaveText(pair)
  await expect(page.locator('.five-row .role-pick b')).toHaveText(names)
  await expect(page.locator('.take-actions .primary')).toBeInViewport()
})

test('check-in advances to the next unanswered player and shows pool impact before consent', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Check in Thanatos top' }).click()
  const modal = page.getByRole('dialog')
  await page.getByLabel('Melee only').check()
  await expect(modal.locator('.star-list .excluded').first()).toBeDisabled()
  await expect(modal.locator('.check-count')).not.toContainText('8 of 8')
  await modal.getByRole('button', { name: /Confirm & next/ }).click()
  await expect(modal).toContainText('Blaber')
  await expect(page.locator('.five-head')).toContainText('1/5')
  await modal.getByRole('button', { name: 'Confirm check-in' }).click()
  await expect(page.locator('.five-head')).toContainText('2/5')
  await expect(page.locator('.check-choice').first()).toContainText('Melee only')
})

test('touch swipe replaces only the dragged request, can be reversed and never commits a pick', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const page = await context.newPage()
    await open(page)
    await expect(page.locator('.pair-evidence')).toBeInViewport()
    const cdp = await context.newCDPSession(page)
    const drag = async (delta: number, cancel = false) => {
      const box = (await page.locator('.take').last().boundingBox())!
      const point = (dx: number) => [{ x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 }]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(delta) })
      if (Math.abs(delta) > 48) await expect(page.locator('.take').last()).toHaveAttribute('data-gesture', delta < 0 ? 'Skip' : 'Restore')
      await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] })
    }
    const picks = page.locator('.take strong')
    await drag(-25)
    await drag(-66, true)
    await expect(picks).toHaveText(['Yunara', 'Lulu'])
    await drag(-66)
    await expect(page.getByRole('button', { name: 'Restore Lulu' })).toBeVisible()
    await expect(picks).not.toContainText(['Lulu'])
    await drag(60)
    await expect(picks).toHaveText(['Yunara', 'Lulu'])
    await expect(page.locator('.turn-track .past')).toHaveCount(7)
    await expect(page.locator('.five-row.locked')).toHaveCount(0)
  } finally { await context.close() }
})

test('the swipe button respects an individually pinned carry', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const page = await context.newPage()
    await open(page)
    await page.getByRole('button', { name: 'Pin bot', exact: true }).tap()
    await expect(page.getByRole('button', { name: 'Unpin bot', exact: true })).toBeVisible()
    await page.locator('.swipe-action').tap()
    await expect(page.getByRole('button', { name: 'Restore Lulu' })).toBeVisible()
    await expect(page.locator('.turn-track .past')).toHaveCount(7)
    await expect(page.locator('.five-row.locked')).toHaveCount(0)
  } finally { await context.close() }
})

test('a phone reply waits while the coach edits preferences', async ({ page, context }) => {
  await context.route('**/__checkin', route => route.fulfill({ status: 404 }))
  await open(page)
  await page.locator('.check-name').first().click()
  await page.locator('.invite-tools summary').click()
  await page.getByRole('button', { name: 'Create player link' }).click()
  const phone = await context.newPage()
  await phone.goto(await page.getByLabel('Copy player link').inputValue())
  await phone.getByRole('button', { name: 'Carry', exact: true }).click()
  await phone.getByRole('button', { name: 'Send choices' }).click()
  const code = await phone.getByLabel('Copy response code').inputValue()
  await page.getByRole('button', { name: 'Play a tank' }).click()
  await page.getByLabel('Player response code').fill(code)
  await expect(page.getByRole('dialog')).toContainText('Your edits are still here')
  await expect(page.getByRole('button', { name: 'Play a tank' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Review reply', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Player response ready')
  await page.getByRole('button', { name: 'Keep current settings' }).click()
  await expect(page.getByRole('button', { name: 'Play a tank' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Review reply', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Carry', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('rapid changes never apply a stale worker result, including after a cache hit', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await open(page)
  const plan = page.getByRole('combobox', { name: 'Play through' })
  await plan.selectOption('mid-jungle')
  const response = page.locator('.response')
  await expect(response).toHaveAttribute('aria-busy', 'false')
  const expected = await response.innerText()
  await plan.evaluate(async element => {
    const select = element as HTMLSelectElement
    for (let i = 0; i < 80; i++) {
      select.value = ['topside', 'bot', 'open', 'mid-jungle'][i % 4]
      select.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  })
  await expect(response).toHaveAttribute('aria-busy', 'false')
  await expect(response).toHaveText(expected, { useInnerText: true })
  expect(errors).toEqual([])
})

test('a late comparison cannot evict the active plan when the reply cache fills', async ({ page }) => {
  // Hold a real worker reply until the coach has returned to the oldest entry.
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', e => {
          if (!e.data?.result?.primary || !document.body.hasAttribute('data-hold-reply')) return
          e.stopImmediatePropagation()
          document.body.removeAttribute('data-hold-reply')
          document.body.dataset.held = 'true'
          window.addEventListener('release-reply', () => this.dispatchEvent(new MessageEvent('message', { data: e.data })), { once: true })
        })
      }
    }
  })
  await open(page)
  const response = page.locator('.response')
  const expected = await response.innerText()
  const through = page.getByLabel('Play through', { exact: true })
  const style = page.getByLabel('How we win', { exact: true })
  const ready = () => expect(response).toHaveAttribute('aria-busy', 'false')
  for (const lane of ['mid-jungle', 'dual', 'open', 'topside', 'side', 'jungle']) {
    await through.selectOption(lane)
    await ready()
  }
  await style.selectOption('engage')
  await ready()
  for (const lane of ['side', 'topside', 'open', 'dual']) {
    await through.selectOption(lane)
    await ready()
  }
  await page.evaluate(() => document.body.toggleAttribute('data-hold-reply', true))
  await through.selectOption('bot')
  await expect(page.locator('body')).toHaveAttribute('data-held', 'true')
  await style.selectOption('protect')
  await ready()
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('release-reply'))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await ready()
  await expect(response).toHaveText(expected, { useInnerText: true })
})

test('mobile draft and manual picker have no serious accessibility failures', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  for (const manual of [false, true]) {
    if (manual) await page.locator('.quick-pick').click()
    const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
    expect(audit.violations.filter(v => ['serious', 'critical'].includes(v.impact!)).map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
  }
})

test('a full game log, series tables and scouting fit small screens after the data arrives', async ({ page }) => {
  for (const [view, selector] of [
    ['draft', '.slot.is-done:nth-last-child(1)'],
    ['brief', '.brief-wants:not(.brief-burn) tbody tr'],
    ['scout', '.openings tbody tr'],
    ['plan', '.burn-games'],
  ]) {
    await page.goto('/?view=' + view + '&game=2&slot=' + (view === 'draft' ? 20 : 7))
    if (view === 'draft') await page.locator('#draft-log > summary').click()
    await expect(page.locator(selector).first()).toBeVisible({ timeout: 15000 })
    if (view === 'draft') await expect(page.locator('.slot.is-done')).toHaveCount(20)
    for (const width of [320, 390, 600, 768, 1024]) {
      await page.setViewportSize({ width, height: 780 })
      const bounds = await page.evaluate(() => ({
        document: document.documentElement.scrollWidth,
        tables: [...document.querySelectorAll('.brief-wants,.board,.tally,.openings')].every(node => {
          const r = node.getBoundingClientRect()
          return r.left >= 0 && r.right <= innerWidth
        }),
      }))
      expect(bounds.document, view + ' at ' + width).toBeLessThanOrEqual(width)
      expect(bounds.tables, view + ' at ' + width).toBe(true)
    }
  }
})
