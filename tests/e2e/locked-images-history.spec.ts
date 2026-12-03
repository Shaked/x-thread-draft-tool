// Locked drafts in the editor, part 2 (#398), against the local API with a test passphrase: lock a draft, attach an image
// (sealed in the browser), see it drawn from the opened file, download the plain file, reload and unlock, see it again, edit, then History: the list,
// Compare (opened and diffed in the browser) and Restore. The run checks every request body the page sends: no plain image
// and no marker text; the upload is ciphertext. No browser storage holds the plain text.

import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
// The dev API checks the Origin of writes against its own address; the preview is proxied to it.
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
// A test passphrase for a throwaway local user: not a secret.
const PASSPHRASE = 'locked images test passphrase 398'
const SUFFIX = `${Date.now()}`
const CREATED = `ibexcreated${SUFFIX}`
const TYPED = `okapityped${SUFFIX}`
const TITLE = `tapirtitle${SUFFIX}`
// A 1x1 PNG. The editor redraws it on a canvas, so the upload would start with the same PNG signature if it were plain.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

let api: APIRequestContext
let bearer = ''
let cookie = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const login = `locked-img-${SUFFIX}`
  const token = await api.post('/api/dev/token', { data: { login } })
  expect(token.ok()).toBeTruthy()
  bearer = `Bearer ${(await token.json()).token as string}`
  const session = await api.post('/api/dev/session', { data: { login } })
  expect(session.ok()).toBeTruthy()
  cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1] ?? ''
  expect(cookie).toBeTruthy()
})

test.afterAll(async () => {
  await api.dispose()
})

// Every request the page sends, with its body as bytes, for the leak checks at the end.
const sent: { method: string; url: string; body: Buffer }[] = []

async function newContext(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true })
  await context.addCookies([{ name: 'xt_session', value: cookie, url: BASE }])
  context.on('request', (req) => sent.push({ method: req.method(), url: req.url(), body: req.postDataBuffer() ?? Buffer.alloc(0) }))
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    await route.fulfill({ response })
  })
  // The dev API keeps files on its own port (production reads them through /api/images on the page's origin): let the page read them.
  await context.route('http://127.0.0.1:8787/dev-blob/**', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': ORIGIN } })
  })
  return context
}

async function unlockWith(page: Page, passphrase: string) {
  await page.getByLabel('Passphrase').fill(passphrase)
  await page.getByRole('button', { name: 'Unlock' }).click()
}

// Every key and value of localStorage, sessionStorage, every IndexedDB store and Cache Storage of the page, as one string.
async function allStorage(page: Page) {
  return page.evaluate(async () => {
    const out: string[] = []
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) { const k = store.key(i) as string; out.push(k, store.getItem(k) ?? '') }
    }
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open(info.name as string); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
      for (const name of Array.from(db.objectStoreNames)) {
        const entries = await new Promise<unknown[]>((resolve, reject) => {
          const tx = db.transaction(name, 'readonly').objectStore(name)
          const keys = tx.getAllKeys(); const values = tx.getAll()
          values.onsuccess = () => resolve([keys.result, values.result]); values.onerror = () => reject(values.error)
        })
        out.push(info.name, name, JSON.stringify(entries))
      }
      db.close()
    }
    // Cache Storage too: every cached response's bytes, read as Latin-1 so binary image bytes keep their signature.
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const req of await cache.keys()) {
        const res = await cache.match(req)
        const bytes = new Uint8Array(res ? await res.arrayBuffer() : new ArrayBuffer(0))
        out.push(name, req.url, Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
      }
    }
    return out.join('\n')
  })
}

// The draft as the server holds it (sealed), read with the session.
async function serverDraft(id: string) {
  return (await (await api.get(`/api/drafts/${id}`, { headers: { cookie: `xt_session=${cookie}` } })).json()).draft
}

// The image is opened in the browser and drawn on a canvas: no address of it is in the page.
async function expectOpenedImage(page: Page) {
  const img = page.getByRole('img', { name: 'Preview 1' })
  await expect(img).toBeVisible({ timeout: 20_000 })
  expect(await img.evaluate((el) => el.tagName)).toBe('CANVAS')
  await expect.poll(() => img.evaluate((el: HTMLCanvasElement) => el.width > 0 && el.height > 0), { timeout: 20_000 }).toBe(true)
}

test('a locked draft: sealed image upload, show and download, then History list, compare and restore', async ({ browser }) => {
  test.setTimeout(150_000)
  const context = await newContext(browser)
  const page = await context.newPage()

  // 1. Turn on private drafts with the test passphrase, then an app creates a locked draft (sealed by the server).
  await page.goto(`${BASE}/settings/privacy`)
  await page.getByText('Type my own').click()
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE)
  await page.getByLabel('Repeat passphrase').fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Turn on private drafts' }).click()
  await page.getByRole('checkbox', { name: 'I saved it' }).check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Private drafts are on.')).toBeVisible({ timeout: 20_000 })
  const created = await api.post('/api/drafts', {
    headers: { authorization: bearer },
    data: { locked: true, title: TITLE, posts: [{ id: 'p1', text: `first ${CREATED}` }, { id: 'p2', text: 'second post' }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string

  // 2. Unlock and attach an image to post 1: the browser seals it; the image shows from a blob: address.
  await page.goto(`${BASE}/draft/${id}`)
  await unlockWith(page, PASSPHRASE)
  await expect(page.getByLabel('Draft title')).toHaveValue(TITLE, { timeout: 20_000 })
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: PNG })
  await expectOpenedImage(page)
  await expect.poll(async () => (await serverDraft(id)).posts[0].images.length, { timeout: 10_000 }).toBe(1)

  // 3. Download image gives the plain file.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download image' }).click()])
  expect(download.suggestedFilename()).toBe('image-1.png')
  expect((await readFile((await download.path()) as string)).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)

  // 4. Reload: unlock again, the image opens again.
  await page.reload()
  await unlockWith(page, PASSPHRASE)
  await expect(page.getByLabel('Post 1 text')).toHaveValue(`first ${CREATED}`, { timeout: 20_000 })
  await expectOpenedImage(page)

  // 5. Edit post 1, then History: the list, Compare with the first revision (opened and diffed here), Restore.
  const before = (await serverDraft(id)).version
  await page.getByLabel('Post 1 text').fill(`first ${CREATED} ${TYPED}`)
  await expect.poll(async () => (await serverDraft(id)).version, { timeout: 10_000 }).toBeGreaterThan(before)
  await page.getByRole('button', { name: 'History' }).click()
  const panel = page.getByRole('dialog', { name: 'History' })
  await expect(panel.getByRole('button', { name: 'Open revision 1' })).toBeVisible()
  expect(await panel.getByRole('listitem').count()).toBeGreaterThanOrEqual(2)
  await panel.getByRole('button', { name: 'Open revision 1' }).click()
  await expect(panel.locator('del', { hasText: TYPED })).toBeVisible({ timeout: 20_000 })
  await panel.getByRole('button', { name: 'Restore this version' }).click()
  await page.getByRole('dialog', { name: 'Restore this version' }).getByRole('button', { name: 'Restore this version' }).click()
  await expect(page.getByLabel('Post 1 text')).toHaveValue(`first ${CREATED}`, { timeout: 20_000 })
  await expect(panel.getByText('Restored revision 1')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Preview 1' })).toHaveCount(0) // revision 1 had no image

  // 6. The upload was ciphertext only; no request body holds a plain image or the draft's plain text; no storage holds it.
  const uploads = sent.filter((r) => r.method === 'POST' && new URL(r.url).pathname === '/api/images')
  expect(uploads.length).toBe(1)
  expect(new URL(uploads[0].url).searchParams.get('fileId')).toMatch(/^[0-9a-f-]{36}$/)
  expect(uploads[0].body[0]).toBe(0x04)
  for (const request of sent) {
    expect(request.body.includes(PNG_SIGNATURE), request.url).toBe(false)
    expect(request.body.includes(Buffer.from('IHDR')), request.url).toBe(false)
    for (const marker of [CREATED, TYPED, TITLE]) expect(request.body.includes(Buffer.from(marker)), request.url).toBe(false)
  }
  // No decrypted image either: no PNG signature, no IHDR chunk, no base64 PNG.
  const stored = await allStorage(page)
  for (const marker of [CREATED, TYPED, TITLE, PNG_SIGNATURE.toString('latin1'), 'IHDR', 'iVBOR']) expect(stored).not.toContain(marker)
  await context.close()
})
