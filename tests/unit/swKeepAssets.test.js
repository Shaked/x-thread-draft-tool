// @vitest-environment node
// public/sw-keep-assets.js in a service worker with an in-memory Cache Storage. The full flow in a browser: tests/e2e/load-failure.spec.ts
// covers the recovery; this covers which files are kept and what answers a request.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ORIGIN = 'https://app.test'
const DAY = 24 * 60 * 60 * 1000
const file = (text, type = 'text/javascript') => new Response(text, { headers: { 'content-type': type } })

function memoryCaches() {
  const stores = new Map()
  const urlOf = (request) => (typeof request === 'string' ? request : request.url)
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const store = stores.get(name)
    return {
      keys: async () => [...store.keys()].map((url) => ({ url })),
      match: async (request) => store.get(urlOf(request))?.clone(),
      put: async (request, response) => void store.set(urlOf(request), response),
      delete: async (request) => store.delete(urlOf(request))
    }
  }
  return { open, keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name), stores }
}

let caches, listeners, network, self
beforeEach(() => {
  caches = memoryCaches()
  listeners = {}
  network = vi.fn(async () => file('from the host'))
  self = { location: { origin: ORIGIN }, addEventListener: (type, fn) => { listeners[type] = fn } }
  new Function('self', 'caches', 'fetch', readFileSync('public/sw-keep-assets.js', 'utf8'))(self, caches, network)
})

async function install() {
  let done
  listeners.install({ waitUntil: (promise) => { done = promise } })
  await done
}
async function ask(path, method = 'GET') {
  let answer = null
  const event = { request: { url: ORIGIN + path, method }, stopImmediatePropagation: vi.fn(), respondWith: (promise) => { answer = promise } }
  listeners.fetch(event)
  return { event, response: await answer }
}

describe('sw-keep-assets', () => {
  it('still answers a file of the old build after the new worker removed it', async () => {
    const precache = await caches.open('precache')
    await precache.put(`${ORIGIN}/assets/index-old.js`, file('old build'))
    await precache.put(`${ORIGIN}/index.html?rev=1`, file('page', 'text/html'))
    await install()
    await precache.delete(`${ORIGIN}/assets/index-old.js`)
    const { event, response } = await ask('/assets/index-old.js')
    expect(await response.text()).toBe('old build')
    expect(response.headers.get('content-type')).toBe('text/javascript')
    expect(event.stopImmediatePropagation).toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
    expect([...caches.stores.get('kept-assets').keys()]).toEqual([`${ORIGIN}/assets/index-old.js`])
  })

  it('never keeps or answers a page saved in place of a script: it asks the host', async () => {
    await (await caches.open('precache')).put(`${ORIGIN}/assets/index-b.js`, file('<!doctype html>', 'text/html; charset=utf-8'))
    await install()
    expect(caches.stores.get('kept-assets').size).toBe(0)
    expect(await (await ask('/assets/index-b.js')).response.text()).toBe('from the host')
  })

  // Sentry X-THREAD-DRAFT-TOOL-7: the admin file was in no saved copy, and the next deploy removed it from the host.
  describe('files that load later', () => {
    const LATER_FILES = { all: ['/assets/monitoringClients-a.js'], admin: ['/assets/AdminLayout-a.js', '/assets/AdminLayout-a.css'] }
    const saved = () => [...(caches.stores.get('later-assets')?.keys() ?? [])]
    const host = (user, assets = {}) => async (path) => {
      if (path === '/api/auth/me') return Response.json({ user })
      return assets[path]?.() ?? file(path)
    }

    it.each([
      ['the admin', { role: 'admin' }, [...LATER_FILES.all, ...LATER_FILES.admin]],
      ['another person', { role: 'user' }, LATER_FILES.all],
      ['nobody signed in', null, LATER_FILES.all]
    ])('saves them for %s', async (_who, user, files) => {
      self.LATER_FILES = LATER_FILES
      network.mockImplementation(host(user))
      await install()
      expect(saved()).toEqual(files.map((path) => ORIGIN + path))
      expect(network.mock.calls.flat().filter((path) => /AdminLayout/.test(path)).length > 0).toBe(user?.role === 'admin')
    })

    it('answers the admin file of the old build after the next build is installed and the host dropped it', async () => {
      self.LATER_FILES = LATER_FILES
      network.mockImplementation(host({ role: 'admin' }))
      await install()
      self.LATER_FILES = { admin: ['/assets/AdminLayout-b.js'] }
      await install()
      network.mockClear()
      for (const name of ['a', 'b']) expect(await (await ask(`/assets/AdminLayout-${name}.js`)).response.text()).toBe(`/assets/AdminLayout-${name}.js`)
      expect(network).not.toHaveBeenCalled()
      expect(saved()).toEqual([`${ORIGIN}/assets/AdminLayout-b.js`])
    })

    it('installs without the files that are blocked, gone, or answered with the page', async () => {
      self.LATER_FILES = LATER_FILES
      network.mockImplementation(host({ role: 'admin' }, {
        '/assets/monitoringClients-a.js': () => Promise.reject(new TypeError('Failed to fetch')),
        '/assets/AdminLayout-a.css': () => file('<!doctype html>', 'text/html'),
        '/assets/AdminLayout-a.js': () => new Response('gone', { status: 404 })
      }))
      await expect(install()).resolves.toBeUndefined()
      expect(saved()).toEqual([])
    })
  })

  it('drops kept files after a week', async () => {
    const kept = await caches.open('kept-assets')
    const at = (age) => new Response('x', { headers: { 'content-type': 'text/javascript', 'x-kept-at': String(Date.now() - age) } })
    await kept.put(`${ORIGIN}/assets/week.js`, at(8 * DAY))
    await kept.put(`${ORIGIN}/assets/recent.js`, at(6 * DAY))
    await install()
    expect([...caches.stores.get('kept-assets').keys()]).toEqual([`${ORIGIN}/assets/recent.js`])
  })

  it('installs even when nothing can be saved, and leaves every other request alone', async () => {
    caches.open = () => Promise.reject(new Error('QuotaExceededError'))
    await expect(install()).resolves.toBeUndefined()
    for (const [path, method] of [['/', 'GET'], ['/api/drafts', 'GET'], ['/assets/a.js', 'POST']]) {
      const { event, response } = await ask(path, method)
      expect(response, path).toBeNull()
      expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
    }
  })
})
