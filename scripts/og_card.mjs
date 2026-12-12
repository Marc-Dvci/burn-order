// Builds public/og.png (1200 x 630; OG_SIZE=1280x640 OG_OUT=<path> for another size) from the production build: the
// name, one line, and FlyQuest's real players in the showcase series, where Cryogen's proven champions run 8, 7, 5, 3, 1.
// Needs `npm run preview` (BURN_ORDER_URL for another address).
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = process.env.BURN_ORDER_URL ?? 'http://127.0.0.1:4173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 3 })
await page.goto(`${base}/?view=plan&game=5&slot=0`)
const board = page.locator('.team-board.is-them')
await board.locator('.players').waitFor()
const head = await board.locator('.team-board-head').boundingBox()
const rows = await board.locator('.players').boundingBox()
await page.evaluate(() => { for (const el of document.querySelectorAll('.team-board-head .link')) el.remove(); document.activeElement?.blur() })
const panel = (await page.screenshot({ clip: { x: head.x - 2, y: head.y - 4, width: head.width + 4, height: rows.y + rows.height - head.y + 6 } })).toString('base64')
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
  .left { position: absolute; left: 60px; top: 68px; width: 520px; }
  .brand { display: flex; align-items: center; gap: 18px; font-size: 44px; font-weight: 700; letter-spacing: -0.02em; }
  .brand svg { width: 64px; height: 64px; }
  h1 { font-size: 54px; line-height: 1.06; letter-spacing: -0.03em; margin: 48px 0 22px; font-weight: 700; }
  h1 em { font-style: normal; color: #ff9d6b; }
  p { font-size: 25px; line-height: 1.4; color: #b8c4d8; margin: 0; }
  .foot { position: absolute; left: 64px; bottom: 56px; font-size: 19px; letter-spacing: .12em; text-transform: uppercase; color: #7f8ca3; }
  .panel { position: absolute; right: 48px; top: 50%; transform: translateY(-50%); width: 560px; border-radius: 16px; overflow: hidden; padding: 18px; box-sizing: border-box; background: #0c1527;
    box-shadow: 0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.08); }
  .panel img { display: block; width: 100%; }
</style></head><body>
  <div class="left">
    <div class="brand">${logo}Burn Order</div>
    <h1>Know whose champion pool <em>runs dry</em> first.</h1>
    <p>Who to ban out, what to play and which plan to keep in a Fearless series.</p>
  </div>
  <div class="foot">League of Legends · Fearless draft planning</div>
  <div class="panel"><img src="data:image/png;base64,${panel}"></div>
</body></html>`)
await card.screenshot({ path: process.env.OG_OUT ?? fileURLToPath(new URL('../public/og.png', import.meta.url)) })
await browser.close()
