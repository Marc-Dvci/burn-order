// Builds public/og.png (1200 x 630; OG_SIZE=1280x640 OG_OUT=<path> for another size) from the production build: the name, one line, and the real
// burn order of Cloud9 Kia vs FlyQuest before Game 1 (engage, then mid-jungle). Needs `npm run preview` on port 4173.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = process.env.BURN_ORDER_URL ?? 'http://127.0.0.1:4173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 900, height: 1000 }, deviceScaleFactor: 2 })
await page.goto(`${base}/?view=plan&game=1&slot=0`)
await page.getByLabel('Plan for Game 1').selectOption({ label: 'Engage' })
await page.getByLabel('Plan for Game 2').selectOption({ label: 'Mid-jungle' })
await page.waitForFunction(() => document.querySelector('.burn-lede')?.textContent?.includes('likeliest picks'))
await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0))
await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()))
const games = page.locator('.burn-game')
const a = await games.nth(0).boundingBox()
const b = await games.nth(1).boundingBox()
const panel = (await page.screenshot({ clip: { x: a.x, y: a.y, width: b.x + b.width - a.x, height: Math.max(a.height, b.height) } })).toString('base64')
const logo = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8')

const [W, H] = (process.env.OG_SIZE ?? '1200x630').split('x').map(Number)
const card = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
await card.setContent(`<!doctype html><html><head><style>
  @font-face { font-family: Geist; src: url(data:font/woff2;base64,${readFileSync(new URL('../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', import.meta.url)).toString('base64')}); font-weight: 100 900; }
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { font-family: Geist, sans-serif; color: #f2f5fa; background:
    radial-gradient(900px 600px at 88% 10%, rgba(76,195,255,.22), transparent 70%),
    radial-gradient(700px 500px at 0% 100%, rgba(255,176,59,.12), transparent 70%),
    linear-gradient(160deg, #0f1a2e, #0a1220 60%, #080e1a); }
  .left { position: absolute; left: 60px; top: 68px; width: 520px; }
  .brand { display: flex; align-items: center; gap: 18px; font-size: 44px; font-weight: 700; letter-spacing: -0.02em; }
  .brand svg { width: 64px; height: 64px; }
  h1 { font-size: 54px; line-height: 1.06; letter-spacing: -0.03em; margin: 48px 0 22px; font-weight: 700; }
  h1 em { font-style: normal; color: #4cc3ff; }
  p { font-size: 25px; line-height: 1.4; color: #b8c4d8; margin: 0; }
  .foot { position: absolute; left: 64px; bottom: 56px; font-size: 19px; letter-spacing: .12em; text-transform: uppercase; color: #7f8ca3; }
  .panel { position: absolute; right: 48px; top: 50%; transform: translateY(-50%); width: 560px; border-radius: 16px; overflow: hidden; padding: 18px; box-sizing: border-box; background: #0c1527;
    box-shadow: 0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.08); }
  .panel img { display: block; width: 100%; }
  .fade { display: none; }
</style></head><body>
  <div class="left">
    <div class="brand">${logo}Burn Order</div>
    <h1>Fearless burns <em>plans</em>, not champions.</h1>
    <p>Which plan to spend in which game. Half of what burns a team's plans is its own picks: 52% across 277 GRID series.</p>
  </div>
  <div class="foot">League of Legends · Fearless draft planning</div>
  <div class="panel"><img src="data:image/png;base64,${panel}"></div>
  <div class="fade"></div>
</body></html>`)
await card.screenshot({ path: process.env.OG_OUT ?? fileURLToPath(new URL('../public/og.png', import.meta.url)) })
await browser.close()
