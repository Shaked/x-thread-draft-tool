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

// The files the page loads later and the worker's own list leaves out (vite.config.js writes sw-later-files.js). The next deploy
// removes them from the host, while the saved copy of this build still opens. So they are saved here too, after the old build's went
// into KEPT: the admin files only when the admin is signed in, and a file that a blocker stops is left out.
const LATER = 'later-assets'

async function saveLaterFiles({ all = [], admin = [] } = self.LATER_FILES ?? {}) {
  const get = (path) => fetch(path, { cache: 'no-cache', signal: AbortSignal.timeout(5000) })
  const isAdmin = admin.length > 0 && await get('/api/auth/me').then((response) => response.json()).then(({ user }) => user?.role === 'admin').catch(() => false)
  await caches.delete(LATER)
  const later = await caches.open(LATER)
  await Promise.all([...all, ...(isAdmin ? admin : [])].map(async (path) => {
    const response = await get(path).catch(() => null)
    if (response?.ok && isFile(response)) await later.put(self.location.origin + path, response)
  }))
}

async function answerAsset(request) {
  for (const name of await caches.keys()) {
    const response = await (await caches.open(name)).match(request, { ignoreVary: true })
    if (isFile(response)) return response
  }
  return fetch(request)
}

// A full disk must not stop the new build from installing.
self.addEventListener('install', (event) => event.waitUntil(keepOldAssets().then(() => saveLaterFiles()).catch(() => {})))

// Before Workbox's own listener: it answers from its list of files, and asks the host for one that is gone.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !isAsset(new URL(event.request.url))) return
  event.stopImmediatePropagation()
  event.respondWith(answerAsset(event.request))
})
