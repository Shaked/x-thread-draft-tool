// Loaded by the service worker (importScripts, vite.config.js). A new build's worker removes the files of the build before,
// but a page of that build can still be open, or opening, and ask for them: the host no longer has them. So a new worker
// first copies the old build's files here, and they answer for a week.
const KEPT = 'kept-assets'
const KEPT_AT = 'x-kept-at'
const KEEP_MS = 7 * 24 * 60 * 60 * 1000

const isAsset = (url) => url.origin === self.location.origin && url.pathname.startsWith('/assets/')
// The host once answered a missing file with the page: such a copy is not the file.
const isFile = (response) => Boolean(response) && !(response.headers.get('content-type') || '').includes('text/html')

async function keepOldAssets() {
  const kept = await caches.open(KEPT)
  for (const request of await kept.keys()) {
    const response = await kept.match(request)
    if (Date.now() - Number(response.headers.get(KEPT_AT)) > KEEP_MS) await kept.delete(request)
  }
  for (const name of await caches.keys()) {
    if (name === KEPT) continue
    const cache = await caches.open(name)
    for (const request of await cache.keys()) {
      const response = isAsset(new URL(request.url)) ? await cache.match(request) : null
      if (!isFile(response)) continue
      const headers = { 'content-type': response.headers.get('content-type') || '', [KEPT_AT]: String(Date.now()) }
      await kept.put(request.url, new Response(await response.blob(), { headers }))
    }
  }
}

async function answerAsset(request) {
  for (const name of await caches.keys()) {
    const response = await (await caches.open(name)).match(request, { ignoreVary: true })
    if (isFile(response)) return response
  }
  return fetch(request)
}

// A full disk must not stop the new build from installing.
self.addEventListener('install', (event) => event.waitUntil(keepOldAssets().catch(() => {})))

// Before Workbox's own listener: it answers from its list of files, and asks the host for one that is gone.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !isAsset(new URL(event.request.url))) return
  event.stopImmediatePropagation()
  event.respondWith(answerAsset(event.request))
})
