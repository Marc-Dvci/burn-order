// Run against a local production preview. Times the DOM change and worker response separately.
import { chromium } from '@playwright/test'
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:4173/')
  await page.locator('.pair-evidence').waitFor()
  await page.locator('.reply.stress').first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  if (process.env.DRAFT_SCREENSHOT) await page.screenshot({ path: process.env.DRAFT_SCREENSHOT, animations: 'disabled' })
  const samples = await page.evaluate(async () => {
    const desk = document.querySelector('.desk')
    const [through, style] = desk.querySelectorAll('.desk-tools select')
    // Measure separate input events. Cached changes can finish during the same DOM commit.
    async function select(field, target) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const property = field === through ? 'through' : 'style'
      if (desk.dataset[property] === target) throw Error('Unchanged plan')
      const t = performance.now()
      const change = new Promise((resolve, reject) => {
        let local
        const timer = setTimeout(() => { observer.disconnect(); reject(Error('Reply not received')) }, 3000)
        const observer = new MutationObserver(() => {
          if (desk.dataset[property] !== target) return
          if (!local) local = performance.now() - t
          if (desk.querySelector('.no-fit')) {
            observer.disconnect()
            clearTimeout(timer)
            reject(Error('No legal five for ' + through.value + ' / ' + style.value))
            return
          }
          if (!desk.querySelector('.response[aria-busy="false"] .reply')) return
          observer.disconnect()
          clearTimeout(timer)
          resolve({ local, reply: performance.now() - t })
        })
        observer.observe(desk, { attributes: true, childList: true, subtree: true, characterData: true })
      })
      field.value = target
      field.dispatchEvent(new Event('change', { bubbles: true }))
      return change
    }
    const cached = [], fresh = []
    for (let i = 0; i < 72; i++) {
      const times = await select(through, i % 2 ? 'bot' : 'mid-jungle')
      if (i >= 12) cached.push(times)
    }
    // Visit each combination once, changing only one dropdown at a time.
    const lanes = ['bot', 'mid-jungle', 'dual', 'open', 'topside', 'side', 'jungle']
    for (const pattern of ['engage', 'open', 'early', 'pick']) {
      fresh.push(await select(style, pattern))
      for (const lane of lanes.slice(1)) {
        fresh.push(await select(through, lane))
      }
      lanes.reverse()
    }
    return { cached, fresh }
  })
  if (errors.length) throw Error(errors.join(', '))
  const stats = (rows, key) => {
    const sorted = rows.map(t => t[key]).sort((a,b) => a - b)
    const quantile = p => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(1))
    return { median: quantile(.5), p95: quantile(.95), max: quantile(1) }
  }
  for (const [mode, rows] of Object.entries(samples)) {
    console.log({ mode, chromium: browser.version(), samples: rows.length, unit: 'ms', local: stats(rows, 'local'), withReply: stats(rows, 'reply') })
  }
  if (process.env.DRAFT_MOBILE_SCREENSHOT) {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.locator('.pair-evidence').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: process.env.DRAFT_MOBILE_SCREENSHOT, animations: 'disabled' })
  }
} finally { await browser.close() }
