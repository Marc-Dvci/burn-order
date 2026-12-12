import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'

// Precache the build and the data pack so the app reopens offline, champion portraits included.
const assets = (await readdir('dist/assets')).sort().map(name => `./assets/${name}`)
const files = ['./index.html', './favicon.svg', './portraits.webp', './data/pack.json', './data/showcase-outlooks.json', './data/library.json', ...assets]
const hash = createHash('sha256')
for (const file of files) hash.update(await readFile(`dist/${file}`))
const cache = `burnorder-${hash.digest('hex').slice(0, 12)}`
const source = `
const cacheName = ${JSON.stringify(cache)}
const files = ${JSON.stringify(files)}
const immutable = new Set(files.map(path => new URL(path, self.location).href))
const scopeRoot = new URL('./', self.location).pathname
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(path =>
    new Request(new URL(path, self.location), { cache: 'reload' })))))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => (key.startsWith('burnorder-') || key.startsWith('fogless-')) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  if (event.request.mode === 'navigate' && (url.pathname === scopeRoot || url.pathname === scopeRoot + 'index.html')) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match('./index.html'))
      .then(response => response || fetch(event.request)))
  } else if (immutable.has(url.origin + url.pathname)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(url.origin + url.pathname, { ignoreVary: true }))
      .then(response => response || fetch(event.request)))
  }
})
`
await writeFile('dist/sw.js', source.trimStart())
