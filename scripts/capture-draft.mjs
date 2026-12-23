// Capture the same turn under two plans for the README.
import { chromium } from '@playwright/test'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
  const start = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:4173/')
  start.search = '?view=draft&game=2&slot=7&us=47351'
  await page.goto(start.href)
  const shot = async name => {
    await page.locator('.response[aria-busy="false"] .reply').first().waitFor({ state: 'attached' })
    await page.evaluate(async () => { document.activeElement?.blur(); await document.fonts.ready })
    await page.screenshot({ path: 'docs/adaptive-' + name + '.png', animations: 'disabled' })
  }
  await shot('draft')
  await page.getByLabel('Play through', { exact: true }).selectOption('mid-jungle')
  await page.getByLabel('How we win', { exact: true }).selectOption('pick')
  await shot('pivot')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('.pair-evidence').waitFor()
  await shot('mobile')
} finally {
  await browser.close()
}
