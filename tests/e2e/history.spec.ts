// The History panel (E273 task H9): list, compare, restore, right-to-left text, keyboard only. No network outside the local app.
// Revisions merge when the same actor writes twice within 2 minutes, so the edits alternate: the editor (cookie session) and the API (token).

import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
// The dev API checks the Origin of writes against its own address; the preview is proxied to it.
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN

let api: APIRequestContext
let bearer = ''
let cookie = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const login = `history-${Date.now()}`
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

const post = (id: string, text: string) => ({ id, text, images: [], embeddedTweet: null })

async function createDraft(posts: ReturnType<typeof post>[]) {
  const created = await api.post('/api/drafts', { headers: { authorization: bearer }, data: { title: 'History check', posts } })
  expect(created.ok()).toBeTruthy()
  return (await created.json()).draft.id as string
}

async function openEditor(browser: Browser, id: string, width = 1280, blockLiveCheck = false) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  await context.addCookies([{ name: 'xt_session', value: cookie, url: BASE }])
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    // The editor's live check (GET with If-None-Match) answers 304: this tab never learns of an edit made elsewhere, like a stale tab.
    if (blockLiveCheck && route.request().method() === 'GET' && route.request().headers()['if-none-match']) return route.fulfill({ status: 304 })
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    await route.fulfill({ response })
  })
  const page = await context.newPage()
  await page.goto(`${BASE}/draft/${id}`)
  await page.getByLabel('Draft title').waitFor()
  return { context, page }
}

// Revision 1: the draft as created (API token). Revision 2: the editor types. Revision 3: the API changes post 2.
async function threeRevisions(browser: Browser, posts: ReturnType<typeof post>[], typed: string, blockLiveCheck = false) {
  const id = await createDraft(posts)
  const first = await openEditor(browser, id)
  await first.page.locator('textarea.post-textarea').first().fill(`${posts[0].text}${typed}`)
  // The autosave runs 1 s later: wait until the server has the text.
  await expect
    .poll(async () => (await (await api.get(`/api/drafts/${id}`, { headers: { authorization: bearer } })).json()).draft.posts[0].text, { timeout: 10000 })
    .toBe(`${posts[0].text}${typed}`)
  await first.context.close()
  const current = (await (await api.get(`/api/drafts/${id}`, { headers: { authorization: bearer } })).json()).draft
  const edited = await api.patch(`/api/drafts/${id}`, {
    headers: { authorization: bearer, 'if-match': `"${current.version}"` },
    data: { posts: [current.posts[0], { ...current.posts[1], text: `${current.posts[1].text} by the app` }] }
  })
  expect(edited.ok()).toBeTruthy()
  return openEditor(browser, id, 1280, blockLiveCheck).then((opened) => ({ ...opened, id }))
}

const openHistory = async (page: Page) => {
  await page.getByRole('button', { name: 'History' }).click()
  await expect(page.getByRole('dialog', { name: 'History' })).toBeVisible()
}

test('edit twice, compare shows the word change, restore brings the text back and History has 4 rows', async ({ browser }) => {
  const { context, page } = await threeRevisions(browser, [post('h1', 'Post one'), post('h2', 'Post two')], ' and more')
  const boxes = page.locator('textarea.post-textarea')
  await expect(boxes.nth(0)).toHaveValue('Post one and more')
  await openHistory(page)
  const panel = page.getByRole('dialog', { name: 'History' })
  await expect(panel.getByRole('listitem')).toHaveCount(3)

  await panel.getByRole('button', { name: 'Open revision 1' }).click()
  // Compared with the current text: the words typed since are struck through (the revision does not have them).
  await expect(panel.locator('del', { hasText: 'and more' })).toBeVisible()
  await panel.getByRole('button', { name: 'Restore this version' }).click()
  await page.getByRole('dialog', { name: 'Restore this version' }).getByRole('button', { name: 'Restore this version' }).click()

  await expect(boxes.nth(0)).toHaveValue('Post one')
  await expect(boxes.nth(1)).toHaveValue('Post two')
  await expect(panel.getByRole('listitem')).toHaveCount(4)
  await expect(panel.getByText('Restored revision 1')).toBeVisible()
  await context.close()
})

test('a Hebrew draft compares right to left', async ({ browser }) => {
  const { context, page } = await threeRevisions(browser, [post('he1', 'שלום עולם'), post('he2', 'פוסט שני')], ' ומה נשמע')
  await openHistory(page)
  const panel = page.getByRole('dialog', { name: 'History' })
  await panel.getByRole('button', { name: 'Open revision 1' }).click()
  const text = panel.locator('.history-post__text').first()
  await expect(text).toHaveAttribute('dir', 'auto')
  await expect(text).toContainText('ומה נשמע')
  await expect(text).toHaveCSS('direction', 'rtl')
  await context.close()
})

test('keyboard only: open, move, restore', async ({ browser }) => {
  const { context, page } = await threeRevisions(browser, [post('k1', 'Post one'), post('k2', 'Post two')], ' typed')
  const boxes = page.locator('textarea.post-textarea')
  await page.getByRole('button', { name: 'History' }).focus()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: 'History' })
  await expect(panel.getByRole('button', { name: 'Open revision 3' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(panel.getByRole('button', { name: 'Open revision 1' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('button', { name: '← All revisions' })).toBeFocused()
  // The dialog moves focus through each control in order: the three views, then Restore.
  const restore = panel.getByRole('button', { name: 'Restore this version' })
  for (let i = 0; i < 6 && !(await restore.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(restore).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(boxes.nth(0)).toHaveValue('Post one')
  await expect(boxes.nth(1)).toHaveValue('Post two')
  await context.close()
})

test('a stale tab cannot restore over another app: the restore gets 412, the conflict banner shows and nothing is written', async ({ browser }) => {
  // Revisions: 1 created, 2 typed in the editor, 3 the API changes post 2. The editor then opens with its live check blocked.
  const { context, page, id } = await threeRevisions(browser, [post('s1', 'Stale one'), post('s2', 'Stale two')], ' typed', true)
  await expect(page.locator('textarea.post-textarea').nth(1)).toHaveValue('Stale two by the app')
  // Another app edits the draft again: the open editor does not see it.
  const current = (await (await api.get(`/api/drafts/${id}`, { headers: { authorization: bearer } })).json()).draft
  const edited = await api.patch(`/api/drafts/${id}`, {
    headers: { authorization: bearer, 'if-match': `"${current.version}"` },
    data: { posts: [current.posts[0], { ...current.posts[1], text: 'Stale two, by the other app' }] }
  })
  expect(edited.ok()).toBeTruthy()
  const stored = async () => (await (await api.get(`/api/drafts/${id}`, { headers: { authorization: bearer } })).json()).draft
  const before = await stored()

  let restoreStatus = 0
  page.on('response', (response) => {
    if (response.url().endsWith('/restore')) restoreStatus = response.status()
  })
  await openHistory(page)
  const panel = page.getByRole('dialog', { name: 'History' })
  await panel.getByRole('button', { name: 'Open revision 1' }).click()
  await panel.getByRole('button', { name: 'Restore this version' }).click()
  await page.getByRole('dialog', { name: 'Restore this version' }).getByRole('button', { name: 'Restore this version' }).click()

  await expect(page.getByRole('button', { name: 'Show their changes' })).toBeVisible({ timeout: 10000 })
  expect(restoreStatus).toBe(412)
  // Nothing was written: same version, same text, no new revision.
  const after = await stored()
  expect(after.version).toBe(before.version)
  expect(after.posts.map((p: { text: string }) => p.text)).toEqual(['Stale one typed', 'Stale two, by the other app'])
  await page.getByRole('button', { name: 'Show their changes' }).click()
  await expect(page.locator('textarea.post-textarea').nth(1)).toHaveValue('Stale two, by the other app')
  await context.close()
})
