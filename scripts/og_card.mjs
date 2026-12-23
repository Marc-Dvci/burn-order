// Builds a social preview from two real calls at the same turn of the draft.
// Needs `npm run preview` (BURN_ORDER_URL for another address).
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = process.env.BURN_ORDER_URL ?? 'http://127.0.0.1:4173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 3 })
await page.goto(`${base}/?view=draft&game=2&slot=7&us=47351`)
await page.locator('.pair-evidence').waitFor()
await page.evaluate(() => document.fonts.ready)
async function capture(through) {
  await page.getByLabel('Play through', { exact: true }).selectOption(through)
  await page.locator('.response[aria-busy="false"] .reply').first().waitFor()
  await page.evaluate(() => document.activeElement?.blur())
  const panel = await page.locator('.draft-call').screenshot({ animations: 'disabled' })
  return panel.toString('base64')
}
const bot = await capture('bot')
const mid = await capture('mid-jungle')
const logo = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8')

const [W, H] = (process.env.OG_SIZE ?? '1200x630').split('x').map(Number)
const card = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: Number(process.env.OG_SCALE ?? 1) })
await card.setContent(`<!doctype html><html><head><style>
  @font-face { font-family: Geist; src: url(data:font/woff2;base64,${readFileSync(new URL('../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', import.meta.url)).toString('base64')}); font-weight: 100 900; }
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { font-family: Geist, sans-serif; color: #f2f5fa; background:
    radial-gradient(900px 600px at 88% 10%, rgba(76,195,255,.22), transparent 70%),
    radial-gradient(700px 500px at 0% 100%, rgba(255,176,59,.12), transparent 70%),
    linear-gradient(160deg, #0f1a2e, #0a1220 60%, #080e1a); }
  .left { position: absolute; left: 60px; top: 68px; width: 449px; }
  .brand { display: flex; align-items: center; gap: 18px; font-size: 44px; font-weight: 700; letter-spacing: -0.02em; }
  .brand svg { width: 64px; height: 64px; }
  h1 { font-size: 46px; line-height: 1.06; letter-spacing: -0.03em; margin: 48px 0 22px; font-weight: 700; }
  h1 em { font-style: normal; color: #ff9d6b; }
  p { font-size: 25px; line-height: 1.4; color: #b8c4d8; margin: 0; }
  .foot { position: absolute; left: 64px; bottom: 56px; font-size: 19px; letter-spacing: .12em; text-transform: uppercase; color: #7f8ca3; }
  .panel { position: absolute; right: 48px; top: 50%; transform: translateY(-50%); width: 595px; border-radius: 16px; overflow: hidden; padding: 18px; box-sizing: border-box; background: #0c1527;
    box-shadow: 0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.08); }
  .panel img { display: block; width: 100%; }
  h2 { font-size: 21px; margin: 0 0 12px; color: #66cfff; }
  .panel img + h2 { margin-top: 24px; }
</style></head><body>
  <div class="left">
    <div class="brand">${logo}Burn Order</div>
    <h1>Call any game plan.<br><em>The draft adapts.</em></h1>
    <p>See how Cloud9’s next two picks change when you play through mid and jungle.</p>
  </div>
  <div class="foot">League of Legends · Fearless draft planning</div>
  <div class="panel"><h2>Bot carry</h2><img src="data:image/png;base64,${bot}"><h2>Mid + jungle</h2><img src="data:image/png;base64,${mid}"></div>
</body></html>`)
await card.screenshot({ path: process.env.OG_OUT ?? fileURLToPath(new URL('../public/og.png', import.meta.url)) })
await browser.close()
