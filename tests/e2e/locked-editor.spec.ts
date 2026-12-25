// Locked drafts in the editor (#398 part 1), against the local API with a test passphrase: set up the key, lock a draft,
// reload (the key is forgotten), a wrong passphrase shows the error, unlock, edit, save, reload and unlock again, export.
// The run checks that no request body from the page holds the draft's plain text, and that no browser storage holds it.

import { expect, request as playwrightRequest, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFile } from 'node:fs/promises'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
// The dev API checks the Origin of writes against its own address; the preview is proxied to it.
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
// A test passphrase for a throwaway local user: not a secret.
const PASSPHRASE = 'locked editor test passphrase 398'
const SUFFIX = `${Date.now()}`
const CREATED = `zebracreated${SUFFIX}` // text an app put in the draft (sealed by the server)
const TYPED = `quokkatyped${SUFFIX}` // text typed in the browser
const TITLE = `walrustitle${SUFFIX}`

let api: APIRequestContext
let bearer = ''
let cookie = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const login = `locked-${SUFFIX}`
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

// Every request body the page sends, for the leak check at the end.
const bodies: string[] = []

async function newContext(browser: import('@playwright/test').Browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true })
  await context.addCookies([{ name: 'xt_session', value: cookie, url: BASE }])
  context.on('request', (req) => bodies.push(req.postData() ?? ''))
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    await route.fulfill({ response })
  })
  return context
}

async function unlockWith(page: Page, passphrase: string) {
  await page.getByLabel('Passphrase').fill(passphrase)
  await page.getByRole('button', { name: 'Unlock' }).click()
}

// Every key and value of localStorage, sessionStorage and every IndexedDB store of the page, as one string.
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
    return out.join('\n')
  })
}

// The same axe rules as the UI audit (tests/e2e/ui-audit-cases.ts): no serious or critical issue.
async function noSeriousAxe(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([])
}

async function sealedPosts(id: string) {
  const res = await api.get(`/api/drafts/${id}`, { headers: { cookie: `xt_session=${cookie}` } })
  return (await res.json()).draft
}

test('a locked draft: unlock screen, wrong passphrase, unlock, edit and save, no plain text sent or stored', async ({ browser }) => {
  test.setTimeout(120_000)
  const context = await newContext(browser)
  const page = await context.newPage()

  // 1. Turn on private drafts with the test passphrase (the browser makes the key).
  await page.goto(`${BASE}/settings/privacy`)
  await page.getByText('Type my own').click()
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE)
  await page.getByLabel('Repeat passphrase').fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Turn on private drafts' }).click()
  await page.getByRole('checkbox', { name: 'I saved it' }).check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Private drafts are on.')).toBeVisible({ timeout: 20_000 })

  // 2. Lock a draft: an app (API token) creates it; the server seals it to the stored public key.
  const created = await api.post('/api/drafts', {
    headers: { authorization: bearer },
    data: { locked: true, title: TITLE, posts: [{ id: 'p1', text: `first ${CREATED}` }, { id: 'p2', text: 'second post' }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const before = await sealedPosts(id)

  // 3. A new page (the key lives only in a tab's memory): the unlock screen, with nothing of the draft.
  await page.goto(`${BASE}/draft/${id}`)
  await expect(page.getByRole('heading', { name: 'This draft is locked' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText(CREATED)
  await expect(page.locator('body')).not.toContainText(before.posts[0].sealed.c.slice(0, 16))
  await noSeriousAxe(page)

  // 4. A wrong passphrase shows the error and opens nothing.
  await unlockWith(page, 'a wrong passphrase for this test')
  await expect(page.getByRole('alert')).toContainText('That passphrase did not open your key.', { timeout: 20_000 })
  await expect(page.getByLabel('Draft title')).toHaveCount(0)

  // 5. The right one: the editor shows the plain title and posts, the lock sentence, and History.
  await unlockWith(page, PASSPHRASE)
  await expect(page.getByLabel('Draft title')).toHaveValue(TITLE, { timeout: 20_000 })
  await expect(page.getByLabel('Post 1 text')).toHaveValue(`first ${CREATED}`)
  await expect(page.getByText(/Locked: your browser encrypts this draft/)).toBeVisible()
  await page.getByRole('button', { name: 'Details' }).click()
  await expect(page.getByText(/only your passphrase or recovery code can open/)).toBeVisible()
  // Part 2: History works for a locked draft (tests/e2e/locked-images-history.spec.ts).
  await expect(page.getByRole('button', { name: 'History' })).not.toHaveAttribute('aria-disabled', 'true')
  await noSeriousAxe(page)

  // 6. Edit post 1 and save: only post 1 gets a new ciphertext; post 2 keeps its stored one.
  await page.getByLabel('Post 1 text').fill(`first ${CREATED} ${TYPED}`)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect.poll(async () => (await sealedPosts(id)).version, { timeout: 10_000 }).toBeGreaterThan(before.version)
  const after = await sealedPosts(id)
  expect(after.posts[0].sealed).not.toEqual(before.posts[0].sealed)
  expect(after.posts[1].sealed).toEqual(before.posts[1].sealed)
  expect(after.title).toEqual(before.title)

  // 7. Export JSON is made in this browser and holds the plain text.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export' }).click().then(() => page.getByRole('menuitem', { name: 'Download JSON' }).click())
  ])
  expect(await readFile((await download.path()) as string, 'utf8')).toContain(TYPED)

  // 8. Reload: the key is gone, unlock again, the saved text opens.
  // The flag `writing_rules` is on for this page alone: the real one is for the whole API, and another spec sets it.
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const { user } = await response.json()
    await route.fulfill({ response, json: { user: { ...user, flags: { ...user.flags, writing_rules: 'on' } } } })
  })
  const rule = { id: 'r1', default_key: null, title: 'No animals', description: '', enabled: true, category: 'vocabulary', scope: 'post', severity: 'warning', check_type: 'deterministic', config: { matcher: 'banned_words', words: [TYPED, 'second'], match: 'word', hebrew_prefixes: false } }
  await page.route('**/api/writing-rules', (route) => route.fulfill({ json: { rules: [rule], presets: [{ name: 'Default', rules: 1, default: true }] } }))
  // The browser asks only which preset the draft has: that request carries no text of the draft.
  await page.route('**/api/drafts/*/rule-check/preset', (route) => route.fulfill({ json: { preset: 'Default' } }))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'This draft is locked' })).toBeVisible()
  await unlockWith(page, PASSPHRASE)
  await expect(page.getByLabel('Post 1 text')).toHaveValue(`first ${CREATED} ${TYPED}`, { timeout: 20_000 })

  // The rule check of a locked draft runs in the browser: it finds the word and never asks the server to check the draft.
  const asked: string[] = []
  page.on('request', (req) => asked.push(new URL(req.url()).pathname))
  await page.getByRole('button', { name: 'Check rules' }).click()
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Post 1' }).getByRole('button', { name: 'No animals' })).toBeVisible()
  // On a phone, a tap leads to the words, in sight between the tall header of a locked draft and the bar below.
  await page.setViewportSize({ width: 390, height: 664 })
  await page.getByRole('dialog').getByRole('region', { name: 'Post 2' }).getByRole('button', { name: 'No animals' }).click()
  await expect(page.getByLabel('Post 2 text')).toBeFocused()
  const sight = await page.evaluate(() => {
    const words = (document.activeElement as HTMLElement).getBoundingClientRect().top
    return { words, header: document.querySelector('.ui-page-header--sticky')!.getBoundingClientRect().bottom }
  })
  expect(sight.words).toBeGreaterThanOrEqual(sight.header)
  expect(sight.words).toBeLessThan(500)
  await page.setViewportSize({ width: 1280, height: 900 })
  expect(asked).toContain('/api/writing-rules')
  expect(asked.filter((path) => path.includes('rule-check') && !path.endsWith('/rule-check/preset'))).toEqual([])

  // 9. The home list shows a locked draft by its name only.
  await page.goto(`${BASE}/`)
  await expect(page.getByRole('link', { name: 'Locked draft' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText(TITLE)

  // 10. Nothing of the draft's plain text in any storage of the page, and in no request body the page sent.
  const stored = await allStorage(page)
  for (const marker of [CREATED, TYPED, TITLE]) expect(stored).not.toContain(marker)
  expect(bodies.length).toBeGreaterThan(0)
  for (const marker of [CREATED, TYPED, TITLE]) expect(bodies.filter((body) => body.includes(marker))).toEqual([])
  await (context as BrowserContext).close()
})
