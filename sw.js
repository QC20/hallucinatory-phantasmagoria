/*
 * Service worker: lets the piece open with no network, and makes repeat
 * visits instant.
 *
 * Everything the page needs is a small static file on our own origin, so the
 * strategy is deliberately plain: ask the network first (so a deploy is never
 * hidden behind a stale cache), fall back to the cache when the network is
 * absent or slow, and keep the cache fresh with whatever the network returns.
 * Nothing from another origin is ever cached, and nothing is ever sent
 * anywhere: this file only reads and writes the browser's own cache.
 *
 * `VERSION` is stamped by `npm run build` (the deployed copy carries the
 * commit). Bumping it is what retires the previous cache.
 */
const VERSION = 'dev'
const CACHE = `phantasmagoria-${VERSION}`
const NETWORK_TIMEOUT_MS = 4000

// Keep in sync with the files that make the page run. `npm run check` fails when this list drifts.
const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'src/styles/style.css',
  'src/javascript/script.js',
  'src/javascript/caption.js',
  'src/javascript/director.js',
  'src/javascript/editor.js',
  'src/javascript/media.js',
  'src/javascript/pointer.js',
  'src/javascript/quality.js',
  'src/javascript/renderer.js',
  'src/javascript/share.js',
  'src/javascript/store.js',
  'src/shaders/fragment.glsl',
  'assets/icons/icon.svg',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/preview.jpg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('phantasmagoria-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  if (new URL(request.url).origin !== self.location.origin) return
  event.respondWith(networkFirst(request))
})

async function networkFirst(request) {
  const cache = await caches.open(CACHE)
  const fallback = () => cache.match(request, { ignoreSearch: true }).then((hit) => hit || (request.mode === 'navigate' ? cache.match('index.html') : undefined))
  try {
    const response = await withTimeout(fetch(request), NETWORK_TIMEOUT_MS)
    // Only whole, same-origin, successful responses are worth keeping.
    if (response.ok && response.type === 'basic') cache.put(request, response.clone())
    return response
  } catch (err) {
    const hit = await fallback()
    if (hit) return hit
    throw err
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
