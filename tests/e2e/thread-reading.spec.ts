import { expect, request as playwrightRequest, test, type APIRequestContext, type Page } from '@playwright/test'
import path from 'node:path'

test.describe.configure({ mode: 'default' })

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const posts = [
  { id: 'one', text: 'The first sentence makes a promise. The rest of the thread has to keep it.', images: [], embeddedTweet: null },
  { id: 'two', text: 'מה למדנו אחרי שבוע עם הכלי החדש?\nכתבנו פחות, וקראנו כל משפט פעמיים.', images: [], embeddedTweet: null },
  { id: 'three', text: 'One last edit · שינוי קטן\nStart with the detail you remember.', images: [], embeddedTweet: null }
]
let api: APIRequestContext
let headers: { authorization: string }
let draftId: string
let uploadDraft: string
let sharePath: string
let uploadPath: string

const share = async (one_time = false) => {
  const answer = await api.post(`/api/drafts/${draftId}/share-tokens`, { headers, data: { one_time, expires_in: 3600 } })
  expect(answer.status()).toBe(201)
  return (await answer.json()).token
}

const create = async (title: string, data: typeof posts) => {
  const res = await api.post('/api/drafts', { headers, data: { title, posts: data } })
  expect(res.ok()).toBeTruthy()
  return (await res.json()).draft.id
}

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const signedIn = await api.post('/api/dev/token', { data: { login: `reader-${Date.now().toString(36)}` } })
  expect(signedIn.ok()).toBeTruthy()
  headers = { authorization: `Bearer ${(await signedIn.json()).token}` }
  draftId = await create('A week of shorter drafts', posts)
  uploadDraft = await create('Never show this title', posts)
  sharePath = `/x-thread-preview/${await share()}`
  const made = await api.post(`/api/drafts/${uploadDraft}/posts/two/upload-links`, { headers, data: {} })
  expect(made.status()).toBe(201)
  const url = new URL((await made.json()).url)
  uploadPath = url.pathname + url.hash
})

test.afterAll(async () => {
  for (const id of [draftId, uploadDraft]) {
    if (id) await api.delete(`/api/drafts/${id}`, { headers })
  }
  await api.dispose()
})

const shot = (page: Page, name: string) => page.screenshot({ path: path.join('test-results', 'thread-reading', name + '.png'), animations: 'disabled' })

for (const width of [320, 390, 768, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`read and upload at ${width} px in ${theme} mode`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width, height: width < 768 ? 664 : 800 }, serviceWorkers: 'block', hasTouch: width < 768, deviceScaleFactor: 2, colorScheme: theme
      })
      const page = await context.newPage()
      await page.addInitScript((value) => localStorage.setItem('xt-theme', value), theme)
      await page.goto(BASE + sharePath)
      const frame = page.frameLocator('iframe[title="Thread preview"]')
      await expect(page.getByText('Read only')).toBeVisible()
      await expect(page.locator('iframe')).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox')
      await expect(page.getByRole('button')).toHaveCount(0)
      await expect(frame.getByRole('heading', { name: 'A week of shorter drafts' })).toBeVisible()
      await expect(frame.locator('.x-post')).toHaveCount(3)
      await expect(frame.locator('.reading-position')).toHaveText(['1 / 3', '2 / 3', '3 / 3'])
      await expect(frame.locator('button, input, textarea, .x-actions:visible, .x-verified:visible')).toHaveCount(0)
      await expect(frame.locator('html')).toHaveAttribute('data-theme', theme)
      const counters = await frame.locator('.reading-position').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().x))
      expect(new Set(counters).size).toBe(1)
      await expect(frame.locator('.x-text').first()).toHaveCSS('font-size', '18px')
      await expect(frame.locator('.x-text').nth(1)).toHaveCSS('direction', 'rtl')
      await expect(frame.locator('.x-text').last()).toHaveCSS('direction', 'ltr')
      expect(await frame.locator('.x-app').evaluate((node) => node.clientWidth)).toBeLessThanOrEqual(640)
      expect(await frame.locator('html').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      await expect(frame.locator('.x-post').nth(1)).toContainText('מה למדנו')
      await shot(page, `reader-${width}-${theme}`)
      if (width === 390) {
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        const brand = page.getByRole('link', { name: 'X Thread Draft Tool' })
        expect(await brand.evaluate((el) => el.getBoundingClientRect().bottom <= el.parentElement!.getBoundingClientRect().bottom)).toBe(true)
        await frame.locator('html').evaluate((el) => { el.style.fontSize = '200%' })
        expect(await frame.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      }
      await page.goto(BASE + uploadPath)
      await expect(page.getByRole('heading', { name: 'Add up to 4 images to post 2' })).toBeVisible()
      await expect(page.getByText('Never show this title')).toHaveCount(0)
      await expect(page.getByText('One-time link · Expires')).toBeVisible()
      await expect(page.getByText('4 slots left')).toBeVisible()
      await expect(page.getByText(posts[0].text)).toHaveCount(0)
      await expect(page.getByRole('link')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await shot(page, `upload-${width}-${theme}`)
      await page.keyboard.press('Tab')
      const button = page.getByRole('button', { name: 'Add images' })
      await expect(button).toBeFocused()
      expect(await button.evaluate((node) => node.matches(':focus-visible') && node.getBoundingClientRect().height >= 44)).toBe(true)
      await context.close()
    })
  }
}

test('revoked and consumed shares never expose the thread again', async ({ page }) => {
  const token = await share()
  expect((await api.delete(`/api/drafts/${draftId}/share-tokens/${token}`, { headers })).ok()).toBeTruthy()
  await page.goto(`${BASE}/x-thread-preview/${token}`)
  await expect(page.getByRole('alert')).toContainText('revoked')
  await expect(page.locator('iframe')).toHaveCount(0)
  await page.goto(`${BASE}/x-thread-preview/${await share(true)}`)
  await expect(page.frameLocator('iframe').locator('article')).toHaveCount(3)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('already used')
  await expect(page.locator('iframe')).toHaveCount(0)
})

const png = {
  name: 'dot.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
}

async function pasteImage(page: Page) {
  await page.evaluate((base64) => {
    const data = new DataTransfer()
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    data.items.add(new File([bytes], 'dot.png', { type: 'image/png' }))
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data }))
  }, png.buffer.toString('base64'))
}

test('partial uploads retain confirmed thumbnails when a link expires', async ({ page }) => {
  let sent = 0
  let exposed = false
  page.on('request', (req) => {
    if (req.url().includes(uploadPath.split('#')[1])) exposed = true
  })
  await page.clock.install()
  await page.context().route('**/api/upload-links/images', (route) => ++sent === 2 ? route.abort() : route.continue())
  await page.goto(BASE + uploadPath)
  await page.getByLabel('Choose images').setInputFiles([png, png])
  await expect(page.getByRole('alert')).toContainText('Could not confirm')
  await expect(page.getByRole('button', { name: 'Add images' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Check link' }).click()
  await expect(page.getByText(/number of free slots has not changed/)).toBeVisible()
  await expect(page.getByText('1 uploaded (3 left)')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Uploaded' })).toHaveCount(1)
  await page.clock.fastForward(31 * 60 * 1000)
  await expect(page.getByRole('alert')).toContainText('expired')
  await expect(page.getByRole('img', { name: 'Uploaded' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Add images' })).toHaveCount(0)
  await expect(page.getByText('Done.', { exact: false })).toHaveCount(0)
  expect(exposed).toBe(false)
  expect(sent).toBe(2)
})

test('a lost reply requires checking the slots and never sends the same file again', async ({ page }) => {
  const made = await api.post(`/api/drafts/${uploadDraft}/posts/three/upload-links`, { headers, data: {} })
  expect(made.status()).toBe(201)
  const url = new URL((await made.json()).url)
  let sent = 0
  await page.context().route('**/api/upload-links/images', async route => {
    sent++
    if (sent % 2 === 1) return route.continue()
    const result = await route.fetch()
    expect(result.status()).toBe(201)
    await route.abort()
  })
  await page.goto(BASE + url.pathname + url.hash)
  const inputs = page.getByLabel('Choose images')
  const check = page.getByRole('button', { name: 'Check link' })
  const preview = page.getByRole('img', { name: 'Uploaded' })
  await inputs.setInputFiles({ ...png, buffer: Buffer.from('not an image') })
  await expect(page.getByRole('alert')).toContainText('Could not read this image')
  expect(sent).toBe(0)
  await inputs.setInputFiles([png, png, png])
  await expect(check).toBeVisible()
  await expect(inputs).toHaveCount(0)
  await expect(preview).toHaveCount(1)
  await pasteImage(page)
  await page.context().route('**/api/upload-links', route => route.abort(), { times: 1 })
  await check.click()
  await expect(page.getByRole('alert')).toContainText('Could not check')
  await expect(inputs).toHaveCount(0)
  await check.click()
  await expect(page.getByText(/Another slot was used/)).toBeVisible()
  await expect(page.getByText('1 uploaded (2 left)')).toBeVisible()
  await expect(preview).toHaveJSProperty('complete', true)
  expect(await preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  expect(sent).toBe(2)
  await inputs.setInputFiles([png, png])
  await check.click()
  await expect(page.getByRole('alert')).toContainText('expired or was already used')
  await expect(page.getByText('Done.', { exact: false })).toHaveCount(0)
  await expect(preview).toHaveCount(2)
  await expect(inputs).toHaveCount(0)
  expect(sent).toBe(4)
})

test('a link check can be retried and a new fragment clears the upload state', async ({ page }) => {
  await page.context().route('**/api/upload-links', (route) => route.abort(), { times: 1 })
  await page.goto(BASE + uploadPath)
  await expect(page.getByRole('alert')).toContainText('Could not check')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('One-time link · Expires')).toBeVisible()
  await page.goto(BASE + '/upload#' + 'B'.repeat(43))
  await expect(page.getByRole('alert')).toContainText('expired')
  await expect(page.getByText('One-time link · Expires')).toHaveCount(0)
  await expect(page.getByLabel('Choose images')).toHaveCount(0)
})

test('account destinations share a reading column and keep their own links at double text size', async ({ page }) => {
  const session = await page.request.post(BASE + '/api/dev/session', {
    data: { login: `account-${Date.now().toString(36)}` }, headers: { origin: new URL(BASE).origin }
  })
  expect(session.ok()).toBe(true)
  await page.setViewportSize({ width: 320, height: 664 })
  for (const [route, title] of [
    ['/about', 'About'], ['/settings/tokens', 'API tokens'], ['/settings/apps', 'Connected apps'], ['/settings/privacy', 'Private drafts']
  ]) {
    await page.goto(BASE + route)
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to drafts' })).toHaveAttribute('href', '/')
    await expect(page.locator('main')).toHaveCSS('max-width', '640px')
    const credit = page.locator('p[lang="he"] a[href="https://rareui.com"]')
    if (route === '/about') {
      const lines = await credit.evaluate(link => {
        const range = document.createRange()
        range.selectNodeContents(link)
        return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size
      })
      expect(lines).toBe(1)
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(320)
    if (route === '/about') {
      await credit.evaluate(link => { link.style.fontFamily = 'Arial, sans-serif' })
      expect(await credit.evaluate(link => link.scrollWidth <= link.clientWidth)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    }
  }
  await page.goto(BASE + '/settings/tokens')
  await page.evaluate(() => { document.documentElement.dir = 'rtl' })
  await expect(page.getByLabel('Expires after')).toHaveCSS('direction', 'ltr')
  await page.getByLabel('Token name').fill('כלי טיוטות')
  await expect(page.getByLabel('Token name')).toHaveCSS('direction', 'rtl')
  const connected = page.getByRole('link', { name: 'Connected apps' })
  await connected.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Connected apps', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: 'API tokens' })).toHaveAttribute('href', '/settings/tokens')
})

test('the picker and a paste share progress until all slots are filled', async ({ page }) => {
  const made = await api.post(`/api/drafts/${uploadDraft}/posts/one/upload-links`, { headers, data: {} })
  expect(made.status()).toBe(201)
  const url = new URL((await made.json()).url)
  await page.goto(BASE + url.pathname + url.hash)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add images' }).click()
  await (await chooser).setFiles([png, png, png])
  await expect(page.getByText('3 uploaded (1 left)')).toBeVisible()
  await pasteImage(page)
  await expect(page.getByText('Done.', { exact: false })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Uploaded' })).toHaveCount(4)
  await expect(page.getByRole('button', { name: 'Add images' })).toHaveCount(0)
  await expect(page.getByText('One-time link · Expires')).toHaveCount(0)
})
