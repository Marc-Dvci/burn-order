// Capture the same turn under two plans, the picks locked on stage and the opponent's report for the README.
import { chromium } from '@playwright/test'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
  const start = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:4173/')
  start.search = '?view=draft&game=2&slot=7&us=47351'
  await page.addInitScript(() => { if (!localStorage.getItem('burnorder.v1')) localStorage.setItem('burnorder.v1', JSON.stringify({ v: 1, guided: true })) })
  await page.goto(start.href)
  const shot = async name => {
    await page.locator('.response[aria-busy="false"] .reply').first().waitFor({ state: 'attached' })
    await page.evaluate(async () => { document.activeElement?.blur(); await document.fonts.ready })
    await page.screenshot({ path: name === 'stage' ? 'docs/on-stage.png' : 'docs/adaptive-' + name + '.png', animations: 'disabled' })
  }
  await shot('draft')
  await page.locator('.on-stage button').click()
  await page.locator('.on-stage').getByText('Back to my plan').waitFor()
  await shot('stage')
  await page.locator('.on-stage button').click()
  await page.getByLabel('Play through', { exact: true }).selectOption('mid-jungle')
  await page.getByLabel('How we win', { exact: true }).selectOption('pick')
  await shot('pivot')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('.pair-evidence').waitFor()
  await shot('mobile')
  await page.setViewportSize({ width: 1366, height: 800 })
  start.search = '?view=scout&game=2&slot=0'
  await page.goto(start.href)
  await page.locator('.scout-answers').waitFor()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'docs/scout.png', animations: 'disabled' })
} finally {
  await browser.close()
}
