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
  return { open, keys: async () => [...stores.keys()], stores }
}

let caches, listeners, network
beforeEach(() => {
  caches = memoryCaches()
  listeners = {}
  network = vi.fn(async () => file('from the host'))
  const self = { location: { origin: ORIGIN }, addEventListener: (type, fn) => { listeners[type] = fn } }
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
