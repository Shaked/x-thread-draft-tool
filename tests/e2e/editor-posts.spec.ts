// The thread editor's post controls (plan Task 9, docs/plans/ui-design-system.md): keyboard reorder, add, insert
// between posts, remove, copy, the counter's over-limit state and Hebrew direction. Runs in the required `chromium`
// project: playwright.config.ts starts the local API and the built app. Signed in with a dev API token.

import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const DESKTOP = { width: 1280, height: 800 }

// Two tests here read the system clipboard, which is shared between workers, so this file runs in one worker, in order.
test.describe.configure({ mode: 'serial' })

let api: APIRequestContext
let token = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const signedIn = await api.post('/api/dev/token', { data: { login: `editor-posts-${Date.now()}` } })
  expect(signedIn.ok()).toBeTruthy()
  token = (await signedIn.json()).token as string
})

test.afterAll(async () => {
  await api.dispose()
})

// Each test gets its own draft with three posts (one Hebrew), so the tests can run in parallel and edit freely.
async function openEditor(browser: Browser) {
  const created = await api.post('/api/drafts', {
    headers: { authorization: `Bearer ${token}` },
    data: {
      title: 'Editor posts check',
      posts: [
        { id: 'q1', text: 'First post', images: [], embeddedTweet: null },
        { id: 'q2', text: 'Second post', images: [], embeddedTweet: null },
        { id: 'q3', text: 'שלישי בעברית', images: [], embeddedTweet: null }
      ]
    }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const context: BrowserContext = await browser.newContext({ viewport: DESKTOP, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] })
  const bearer = `Bearer ${token}`
  await context.route(`${ORIGIN}/**`, (route) => {
    if (new URL(route.request().url()).pathname.startsWith('/api/')) {
      return route.continue({ headers: { ...route.request().headers(), authorization: bearer } })
    }
    return route.continue()
  })
  const page: Page = await context.newPage()
  await page.goto(`${BASE}/draft/${id}`)
  await page.getByLabel('Draft title').waitFor()
  return { context, page }
}

// The text of each post, in order, read from the post textareas.
async function postTexts(page: Page): Promise<string[]> {
  return page.locator('textarea.post-textarea').evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value))
}

test('the posts are numbered inside a bidi isolate and the composer has its title', async ({ browser }) => {
  const { context, page } = await openEditor(browser)
  try {
    await expect(page.getByRole('heading', { name: 'Compose thread', level: 2 })).toBeVisible()
    await expect(page.locator('bdi', { hasText: /^1\/3$/ })).toBeVisible()
    await expect(page.locator('bdi', { hasText: /^3\/3$/ })).toBeVisible()
    // dnd-kit's keyboard instructions stay linked to the drag handle (the handle's own describedby must not replace them).
    await expect(page.getByRole('button', { name: 'Drag to reorder post 1' })).toHaveAttribute('aria-describedby', /.+/)
  } finally {
    await context.close()
  }
})

test('keyboard reorder: Space picks a post up, the arrow key moves it, Space drops it', async ({ browser }) => {
  const { context, page } = await openEditor(browser)
  try {
    expect(await postTexts(page)).toEqual(['First post', 'Second post', 'שלישי בעברית'])
    await page.getByRole('button', { name: 'Drag to reorder post 1' }).focus()
    await page.keyboard.press('Space')
    // dnd-kit announces each step in a live region. Wait for the pick-up before the arrow key, and for the move before the drop.
    await expect(page.locator('[aria-live]').filter({ hasText: 'moved over droppable area q1' })).toHaveCount(1)
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[aria-live]').filter({ hasText: 'moved over droppable area q2' })).toHaveCount(1)
    await page.keyboard.press('Space')
    await expect.poll(() => postTexts(page)).toEqual(['Second post', 'First post', 'שלישי בעברית'])
  } finally {
    await context.close()
  }
})

test('insert, add and remove change the number of posts; the last post cannot be removed', async ({ browser }) => {
  const { context, page } = await openEditor(browser)
  try {
    await page.getByRole('button', { name: 'Insert post here' }).nth(1).click()
    await expect(page.locator('textarea.post-textarea')).toHaveCount(4)
    expect((await postTexts(page))[1]).toBe('')

    await page.getByRole('button', { name: 'Add post' }).click()
    await expect(page.locator('textarea.post-textarea')).toHaveCount(5)

    await page.getByRole('button', { name: 'Remove post 2' }).click()
    await expect(page.locator('textarea.post-textarea')).toHaveCount(4)

    // Remove is hidden when only one post is left.
    for (let i = 0; i < 3; i += 1) {
      await page.getByRole('button', { name: /^Remove post/ }).first().click()
    }
    await expect(page.locator('textarea.post-textarea')).toHaveCount(1)
    await expect(page.getByRole('button', { name: /^Remove post/ })).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('a post with only text is copied at once, and its button says Copied for a moment', async ({ browser }) => {
  const { context, page } = await openEditor(browser)
  try {
    const post = page.locator('.post-box').first()
    await post.getByRole('button', { name: 'Copy post 1' }).click()
    await expect(post.getByRole('button', { name: 'Copied' })).toBeVisible()
    await expect(page.getByRole('menu')).toHaveCount(0)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('First post')
  } finally {
    await context.close()
  }
})

test('the counter shows the over-limit state, and Hebrew text is right to left', async ({ browser }) => {
  const { context, page } = await openEditor(browser)
  try {
    const first = page.getByLabel('Post 1 text')
    await first.fill('a'.repeat(281))
    await expect(page.locator('.char-counter').first()).toHaveText('281/280 (1 over)')
    await expect(page.locator('.char-counter.over-limit').first()).toBeVisible()

    await expect(page.getByLabel('Post 3 text')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByLabel('Post 1 text')).toHaveAttribute('dir', 'ltr')
  } finally {
    await context.close()
  }
})

// Copy image, Copy link and Copy post (#662). The picture is a data URL so the test needs no upload.
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

test('Copy image, Copy link and Copy all put the picture, the link, and text with image tags on the clipboard', async ({ browser }) => {
  const created = await api.post('/api/drafts', {
    headers: { authorization: `Bearer ${token}` },
    data: { title: 'Copy buttons', posts: [{ id: 'c1', text: 'Hello copy', images: [PIXEL], embeddedTweet: 'https://x.com/jack/status/20' }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const context = await browser.newContext({ viewport: DESKTOP, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] })
  await context.route(`${ORIGIN}/**`, (route) => {
    if (new URL(route.request().url()).pathname.startsWith('/api/')) {
      return route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } })
    }
    return route.continue()
  })
  const page = await context.newPage()
  try {
    await page.goto(`${BASE}/draft/${id}`)
    await page.getByLabel('Draft title').waitFor()
    const post = page.locator('.post-box').first()

    // The system clipboard is shared by the tests that run at the same time, so each check clicks again until it reads its own value.
    const readTypes = () => page.evaluate(async () => (await navigator.clipboard.read())[0].types).catch(() => [] as string[])
    const readPost = () => page.evaluate(async () => {
      const item = (await navigator.clipboard.read())[0]
      return { plain: await (await item.getType('text/plain')).text(), html: await (await item.getType('text/html')).text() }
    }).catch((e) => ({ plain: String(e), html: '' }))

    // Click the item, then wait for its tick: the write is done by then, so the read below sees this copy. The menu stays open.
    await post.getByRole('button', { name: 'Copy post 1' }).click()
    const copyFromMenu = async (item: string, done: string) => {
      await post.getByRole('menuitem', { name: item }).click()
      await expect(post.getByRole('menuitem', { name: done, exact: true })).toBeVisible()
    }

    await expect(async () => {
      await copyFromMenu('Copy image 1', 'Copied image 1')
      expect(await readTypes()).toContain('image/png')
    }).toPass()

    await expect(async () => {
      await copyFromMenu('Copy link', 'Copied link')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://x.com/jack/status/20')
    }).toPass()

    await expect(async () => {
      await copyFromMenu('Copy all', 'Copied post')
      const copied = await readPost()
      expect(copied.plain).toBe('Hello copy\n\nhttps://x.com/jack/status/20')
      expect(copied.html).toContain('Hello copy')
      expect(copied.html).toContain('https://x.com/jack/status/20')
      expect(copied.html).toContain(`<img src="${PIXEL}"`)
    }).toPass()
  } finally {
    await context.close()
  }
})

// The carousel's Copy image and Remove image are icon buttons over the picture (#681 Task 4): both keep their names,
// and together they are at most 96 px wide on a phone.
test('carousel Copy image and Remove image are icon buttons, 96 px together or less at 390 px', async ({ browser }) => {
  const created = await api.post('/api/drafts', {
    headers: { authorization: `Bearer ${token}` },
    data: { title: 'Carousel buttons', posts: [{ id: 'k1', text: 'Carousel', images: [PIXEL, PIXEL] }] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: 'block' })
  await context.route(`${ORIGIN}/**`, (route) => {
    if (new URL(route.request().url()).pathname.startsWith('/api/')) {
      return route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } })
    }
    return route.continue()
  })
  const page = await context.newPage()
  try {
    await page.goto(`${BASE}/draft/${id}`)
    await page.getByLabel('Draft title').waitFor()
    const copy = page.getByRole('button', { name: 'Copy image' })
    const remove = page.getByRole('button', { name: 'Remove image' })
    await expect(copy).toBeVisible()
    await expect(remove).toBeVisible()
    const [a, b] = await Promise.all([copy.boundingBox(), remove.boundingBox()])
    expect(a && b).toBeTruthy()
    const width = Math.max(a!.x + a!.width, b!.x + b!.width) - Math.min(a!.x, b!.x)
    expect(width).toBeLessThanOrEqual(96)

    // On hover the picture's buttons take the strong overlay, and the icon stays white (the accent-soft hover must not win).
    const restBg = await copy.evaluate((el) => getComputedStyle(el).backgroundColor)
    await copy.hover()
    await expect.poll(() => copy.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(restBg)
    expect(await copy.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)')
  } finally {
    await context.close()
  }
})

// The Copy menu on a phone: next to its button (never at the bottom of the screen), on the side where it fits, open after a
// copy so the next part can be copied, and never under a message.
test('on a phone the Copy menu opens next to its button, stays open after a copy, and no message covers a menu', async ({ browser }) => {
  const full = (id: string) => ({ id, text: 'Hello copy', images: [PIXEL, PIXEL], embeddedTweet: 'https://x.com/jack/status/20' })
  const created = await api.post('/api/drafts', {
    headers: { authorization: `Bearer ${token}` },
    data: { title: 'Copy on a phone', posts: [full('p1'), full('p2')] }
  })
  expect(created.ok()).toBeTruthy()
  const id = (await created.json()).draft.id as string
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] })
  await context.route(`${ORIGIN}/**`, (route) => {
    if (new URL(route.request().url()).pathname.startsWith('/api/')) {
      return route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } })
    }
    return route.continue()
  })
  // A post from X that arrives late changes the height of the page and moves the button between the scroll and the tap.
  await context.route('https://platform.twitter.com/**', (route) => route.abort())
  const page = await context.newPage()
  try {
    await page.goto(`${BASE}/draft/${id}`)
    await page.getByLabel('Draft title').waitFor()
    const button = page.getByRole('button', { name: 'Copy post 2' })
    await button.scrollIntoViewIfNeeded() // the second post asks for its post from X only near the screen
    await expect(page.locator('.tweet-embed-error')).toHaveCount(2)
    const menu = page.getByRole('menu', { name: 'Copy post 2' })
    const panel = page.locator('.ui-menu__panel')
    // Puts the button's top edge at `top`, opens the menu and gives both boxes.
    const openAt = async (top: number) => {
      await button.evaluate((el, y) => window.scrollBy({ top: el.getBoundingClientRect().top - y, behavior: 'instant' }), top)
      await button.tap()
      await expect(menu).toBeVisible()
      return { b: (await button.boundingBox())!, p: (await panel.boundingBox())! }
    }

    const high = await openAt(200)
    expect(high.p.y - (high.b.y + high.b.height)).toBeGreaterThanOrEqual(0)
    expect(high.p.y - (high.b.y + high.b.height)).toBeLessThanOrEqual(12)

    await menu.getByRole('menuitem', { name: 'Copy text' }).tap()
    await expect(menu.getByRole('menuitem', { name: 'Copied text' })).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Copy link' }).tap()
    await expect(menu.getByRole('menuitem', { name: 'Copied link' })).toBeVisible()
    await expect(page.locator('.ui-toast, .ui-rare-toast')).toHaveCount(0)
    await button.tap()
    await expect(menu).toHaveCount(0)

    const low = await openAt(520)
    expect(low.b.y - (low.p.y + low.p.height)).toBeGreaterThanOrEqual(0)
    expect(low.b.y - (low.p.y + low.p.height)).toBeLessThanOrEqual(12)
    expect(low.p.y).toBeGreaterThanOrEqual(0)
    await button.tap()

    // The Export menu keeps its place above the bottom bar; the message of the copy before goes when it opens again.
    await page.getByRole('button', { name: 'Export' }).tap()
    await page.getByRole('menuitem', { name: 'Copy all text' }).tap()
    const message = page.locator('.ui-toast, .ui-rare-toast')
    await expect(message).toBeVisible()
    await page.getByRole('button', { name: 'Export' }).tap()
    await expect(page.getByRole('menuitem', { name: 'Download JSON' })).toBeVisible()
    await expect(message).toHaveCount(0, { timeout: 1500 })
  } finally {
    await context.close()
  }
})
