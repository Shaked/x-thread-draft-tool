import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }

const WIDGET_STUB = `window.twttr={widgets:{createTweet(id,el){const f=document.createElement('iframe');f.style.cssText='display:block;width:550px;min-width:250px;max-width:550px;height:400px';el.appendChild(f);return Promise.resolve(f)}}}`

let api: APIRequestContext
let token = ''
let draftId = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const signedIn = await api.post('/api/dev/token', { data: { login: `editor-width-${Date.now()}` } })
  expect(signedIn.ok()).toBeTruthy()
  token = (await signedIn.json()).token as string

  const posts = [
    { id: 'p1', text: 'פוסט ראשון בשרשור עם ציוץ מוטמע לבדיקת הרוחב.', images: [], embeddedTweet: 'https://x.com/a/status/123' },
    { id: 'p2', text: 'פוסט שני בשרשור לבדיקת הרוחב במסך טלפון.', images: [], embeddedTweet: null },
    { id: 'p3', text: 'פוסט שלישי ואחרון בשרשור.', images: [], embeddedTweet: null }
  ]
  const created = await api.post('/api/drafts', {
    headers: { authorization: `Bearer ${token}` },
    data: { title: 'Editor width check', posts }
  })
  expect(created.ok()).toBeTruthy()
  draftId = (await created.json()).draft.id as string
})

test.afterAll(async () => {
  await api.dispose()
})

async function openEditor(browser: Browser, viewport: { width: number; height: number }, id = draftId, legacy?: string) {
  const context: BrowserContext = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' })
  const bearer = `Bearer ${token}`
  await context.route(`${ORIGIN}/**`, (route) => {
    if (new URL(route.request().url()).pathname.startsWith('/api/')) {
      return route.continue({ headers: { ...route.request().headers(), authorization: bearer } })
    }
    return route.continue()
  })
  await context.route('https://platform.twitter.com/widgets.js', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: WIDGET_STUB })
  )
  const page: Page = await context.newPage()
  if (legacy) {
    await page.route(`${BASE}/api/drafts/${id}`, async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      const res = await route.fetch({ headers: { authorization: bearer } })
      if (res.status() !== 200) return route.fulfill({ response: res })
      const data = await res.json()
      data.draft.posts[0].embeddedTweet = legacy
      return route.fulfill({ response: res, json: data })
    })
  }
  await page.goto(`${BASE}/draft/${id}`)
  await page.getByLabel('Draft title').waitFor()
  return { context, page }
}

async function scrollWidth(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth)
}

test('a bad link stays out of autosave and a corrected link can be saved and cleared', async ({ browser }) => {
  const headers = { authorization: `Bearer ${token}` }
  const created = await api.post('/api/drafts', {
    headers,
    data: { title: 'Embed check', posts: [{ id: 'link1', text: 'קישור', images: [], embeddedTweet: null }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const { context, page } = await openEditor(browser, { width: 320, height: 680 }, id)
  const path = `/api/drafts/${id}`
  const save = async (change: () => Promise<void>, link: string | null) => {
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'PATCH')
    await change()
    const response = await saved
    expect(response.ok()).toBeTruthy()
    expect(response.request().postData()).not.toContain('elsewhere.example')
    const stored = await api.get(path, { headers })
    expect((await stored.json()).draft.posts[0].embeddedTweet).toBe(link)
  }
  try {
    const url = 'https://twitter.com/example/status/123'
    const input = page.getByRole('textbox', { name: 'Tweet URL' })
    await page.getByRole('button', { name: 'Embed tweet', exact: true }).click()
    await input.fill('https://elsewhere.example/example/status/123')
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('a[href*="elsewhere.example"]')).toHaveCount(0)
    expect(await scrollWidth(page)).toBeLessThanOrEqual(320)
    await save(() => page.getByLabel('Draft title').fill('Still saves'), null)
    await save(() => input.fill(url), url)
    await expect(input).not.toHaveAttribute('aria-invalid', 'true')
    await page.reload()
    await expect(page.locator('.tweet-embed iframe')).toBeVisible()
    await save(() => page.getByRole('button', { name: 'Remove embed' }).click(), null)
    await page.reload()
    await page.getByLabel('Draft title').waitFor()
    await expect(page.locator('.embedded-tweet-container')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('a legacy embed stays inert without blocking unrelated draft edits', async ({ browser }) => {
  const headers = { authorization: `Bearer ${token}` }
  const created = await api.post('/api/drafts', {
    headers,
    data: { title: 'Legacy link', posts: [{ id: 'legacy', text: 'Post one' }, { id: 'other', text: 'Post two' }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const { context, page } = await openEditor(browser, PHONE, id, 'https://x.com/alice/status/123?s=20')
  try {
    await expect(page.getByText('Invalid tweet URL')).toBeVisible()
    await expect(page.locator('.tweet-embed-error a')).toHaveCount(0)
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/drafts/' + id))
    await page.getByLabel('Draft title').fill('Title saved')
    const response = await saved
    expect(response.ok()).toBeTruthy()
    expect(response.request().postDataJSON().posts[0]).not.toHaveProperty('embeddedTweet')
    const stored = await api.get(`/api/drafts/${id}`, { headers })
    expect((await stored.json()).draft.title).toBe('Title saved')
  } finally {
    await context.close()
  }
})

test('the post counter counts a URL as 23 characters', async ({ browser }) => {
  const created = await api.post('/api/drafts', {
    headers: { authorization: `Bearer ${token}` },
    data: { title: 'Counter check', posts: [{ id: 'c1', text: `see https://example.com/${'a'.repeat(200)}`, images: [], embeddedTweet: null }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const { context, page } = await openEditor(browser, DESKTOP, id)
  try {
    await expect(page.locator('.char-counter').first()).toHaveText('27/280')
  } finally {
    await context.close()
  }
})

test.describe('editor width', () => {
  test('on a 390 px phone the page does not scroll sideways once the embed loads', async ({ browser }) => {
    const { context, page } = await openEditor(browser, PHONE)
    try {
      await page.locator('.embedded-tweet-container').scrollIntoViewIfNeeded()
      await page.locator('.tweet-embed iframe').waitFor()

      expect(await scrollWidth(page)).toBeLessThanOrEqual(PHONE.width)

      const header = await page.locator('.ui-page-header').boundingBox()
      expect(header, 'header has a box').not.toBeNull()
      expect(header!.x).toBeGreaterThanOrEqual(0)
      expect(header!.x + header!.width).toBeLessThanOrEqual(PHONE.width)

      const post = await page.locator('.post-box').first().boundingBox()
      expect(post, 'post has a box').not.toBeNull()
      expect(post!.width).toBeGreaterThanOrEqual(0.92 * PHONE.width)

      const iframe = await page.locator('.tweet-embed iframe').boundingBox()
      expect(iframe, 'iframe has a box').not.toBeNull()
      expect(iframe!.x + iframe!.width).toBeLessThanOrEqual(PHONE.width)
    } finally {
      await context.close()
    }
  })

  test('on a 1280 px screen the header and composer show and the page does not overflow', async ({ browser }) => {
    const { context, page } = await openEditor(browser, DESKTOP)
    try {
      await page.locator('.embedded-tweet-container').scrollIntoViewIfNeeded()
      await page.locator('.tweet-embed iframe').waitFor()

      await expect(page.locator('.ui-page-header')).toBeVisible()
      await expect(page.locator('.thread-composer')).toBeVisible()
      expect(await scrollWidth(page)).toBeLessThanOrEqual(DESKTOP.width)
    } finally {
      await context.close()
    }
  })
})
