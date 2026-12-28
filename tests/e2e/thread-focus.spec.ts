import AxeBuilder from '@axe-core/playwright'
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
const body = ['The train left before sunrise.', 'הגענו לים מוקדם. A map and a compass.', 'At the next bend the path divided.', 'We took the lower trail.', 'A final note.']

async function openThread(browser: Browser, request: APIRequestContext, width: number, embed = false) {
  const login = await request.post(`${BASE}/api/dev/token`, { data: { login: `post-focus-${Date.now()}` } })
  expect(login.ok()).toBeTruthy()
  const headers = { authorization: `Bearer ${(await login.json()).token}` }
  const posts = body.map((text, i) => ({
    id: `q${i + 1}`, text, images: [], embeddedTweet: embed && !i ? 'https://x.com/example/status/100' : null
  }))
  const created = await request.post(`${BASE}/api/drafts`, { headers, data: { title: 'Notes from the trail', posts } })
  expect(created.ok()).toBeTruthy()
  const { draft } = await created.json()
  const mobile = width < 768
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 664 : 800 }, serviceWorkers: 'block', hasTouch: mobile, isMobile: mobile
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(BASE).origin) return route.abort()
    return url.pathname.startsWith('/api/') ? route.continue({ headers: { ...route.request().headers(), ...headers } }) : route.continue()
  })
  const page = await context.newPage()
  if (embed) await page.addInitScript(() => {
    Object.assign(window, {
      twttr: { widgets: { createTweet: (_id: string, host: HTMLElement) => new Promise((resolve) => {
        Object.assign(window, { resolvePost: () => {
          const block = document.createElement('div')
          block.textContent = 'Loaded example'
          block.style.height = '160px'
          host.append(block)
          resolve(block)
        } })
      }) } }
    })
  })
  if (width === 320) await page.addInitScript(() => localStorage.setItem('xt-theme', 'dark'))
  await page.goto(`${BASE}/draft/${draft.id}`)
  await page.getByLabel('Post 1 text').waitFor()
  if (width === 320) await page.evaluate(() => { document.documentElement.dir = 'rtl' })
  return { context, page, url: page.url(), read: async () => (await (await request.get(`${BASE}/api/drafts/${draft.id}`, { headers })).json()).draft }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const texts = (page: Page) => page.locator('textarea.post-textarea').evaluateAll((fields: HTMLTextAreaElement[]) => fields.map((field) => field.value))
const selection = (page: Page, number: number) => page.getByLabel(`Post ${number} text`).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.selectionDirection])

for (const width of [320, 390, 768, 1280]) {
  test(`focus and return keep the mounted post, backward selection and one save at ${width}px`, async ({ browser, request }) => {
    const { page, context, url, read } = await openThread(browser, request, width)
    try {
      const patches: string[] = []
      page.on('request', (req) => { if (req.method() === 'PATCH') patches.push(req.url()) })
      const outline = page.getByRole('navigation', { name: 'Post outline' })
      if (width === 1280) {
        await button(page, 'Go to post 2').click()
        await expect(page.getByLabel('Post 2 text')).toBeFocused()
      } else await expect(outline).toHaveCount(0)
      const field = page.getByLabel('Post 2 text')
      const node = await field.elementHandle()
      await field.fill(body[1] + ' Edited.')
      const before = await field.evaluate((el: HTMLTextAreaElement) => {
        el.setSelectionRange(3, 11, 'backward')
        window.scrollBy(0, el.getBoundingClientRect().top - 330)
        return el.getBoundingClientRect().top
      })
      const focus = button(page, 'Focus post 2')
      if (width < 768) await focus.tap()
      else await focus.click()
      await expect(page.getByRole('heading', { name: 'Post 2 of 5' })).toBeVisible()
      await expect(page.locator('textarea.post-textarea:visible')).toHaveCount(1)
      await expect(page.locator('textarea.post-textarea')).toHaveCount(body.length)
      await expect(page).toHaveURL(url)
      await expect(field).toBeFocused()
      expect(await selection(page, 2)).toEqual([3, 11, 'backward'])
      await button(page, 'Next post').click()
      await expect(page.getByLabel('Post 3 text')).toBeVisible()
      await button(page, 'Previous post').click()
      await expect(page.getByLabel('Post 2 text')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      await button(page, 'Return to draft').click()
      await expect(field).toBeFocused()
      expect(await field.evaluate((el, saved) => el === saved, node)).toBe(true)
      expect(await selection(page, 2)).toEqual([3, 11, 'backward'])
      expect(Math.abs(await field.evaluate((el) => el.getBoundingClientRect().top) - before)).toBeLessThanOrEqual(1)
      await expect.poll(async () => (await read()).posts[1].text).toBe(body[1] + ' Edited.')
      expect(patches).toHaveLength(1)
      await expect(page).toHaveURL(url)
    } finally {
      await context.close()
    }
  })
}

test('pointer reorder keeps the same selection on the same post when focused again', async ({ browser, request }) => {
  const { page, context } = await openThread(browser, request, 1280)
  try {
    const field = page.getByLabel('Post 1 text')
    const node = await field.elementHandle()
    await field.focus()
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 7, 'forward'))
    const first = button(page, 'Drag to reorder post 1')
    const second = button(page, 'Drag to reorder post 2')
    const target = await second.evaluate((el): [number, number] => {
      const rect = el.getBoundingClientRect()
      return [rect.x + rect.width / 2, rect.y + rect.height / 2]
    })
    await first.hover()
    await page.mouse.down()
    await page.mouse.move(...target, { steps: 6 })
    await expect(first).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[aria-live]').filter({ hasText: 'moved over droppable area q2' })).toHaveCount(1)
    await page.mouse.up()
    await expect.poll(() => texts(page)).toEqual([body[1], body[0], ...body.slice(2)])
    await button(page, 'Focus post 2').click()
    expect(await page.getByLabel('Post 2 text').evaluate((el, saved) => el === saved, node)).toBe(true)
    expect(await selection(page, 2)).toEqual([2, 7, 'forward'])
  } finally {
    await context.close()
  }
})

test('rapid keyboard moves commit once, cancellation keeps the order and the handle stays usable', async ({ browser, request }) => {
  const { page, context } = await openThread(browser, request, 1280)
  try {
    await button(page, 'Drag to reorder post 1').focus()
    for (const key of ['Space', 'ArrowDown', 'ArrowDown', 'Space']) await page.keyboard.press(key)
    await expect.poll(() => texts(page)).toEqual([body[1], body[2], body[0], body[3], body[4]])
    await expect(button(page, 'Drag to reorder post 3')).toBeFocused()
    for (const key of ['Enter', 'ArrowUp', 'ArrowUp']) await page.keyboard.press(key)
    await expect(button(page, 'Drag to reorder post 3')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(button(page, 'Drag to reorder post 3')).not.toHaveAttribute('aria-pressed')
    expect(await texts(page)).toEqual([body[1], body[2], body[0], body[3], body[4]])
    for (const key of ['Space', 'ArrowUp', 'ArrowUp', 'Space']) await page.keyboard.press(key)
    await expect.poll(() => texts(page)).toEqual(body)
  } finally {
    await context.close()
  }
})

test('a refused save keeps the editor, field selection and text through Escape and another edit', async ({ browser, request }) => {
  const { page, context, read } = await openThread(browser, request, 390)
  try {
    let refuse = true
    await page.route('**/api/drafts/*', (route) => {
      if (refuse && route.request().method() === 'PATCH') {
        refuse = false
        return route.fulfill({ status: 400, json: { error: 'Fixture refused this revision.' } })
      }
      return route.fallback()
    })
    await button(page, 'Focus post 1').click()
    await expect(button(page, 'Previous post')).toBeDisabled()
    const text = page.getByLabel('Post 1 text')
    await text.fill('This is unsaved')
    await text.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 8, 'forward'))
    await expect(page.getByText(/Fixture refused this revision/)).toBeVisible()
    await expect(text).toBeFocused()
    expect(await selection(page, 1)).toEqual([2, 8, 'forward'])
    await page.keyboard.press('Escape')
    await expect(button(page, 'Focus post 1')).toBeVisible()
    await expect(text).toBeFocused()
    await expect(text).toHaveValue('This is unsaved')
    expect(await selection(page, 1)).toEqual([2, 8, 'forward'])
    await text.fill('This is saved')
    await expect.poll(async () => (await read()).posts[0].text).toBe('This is saved')
  } finally {
    await context.close()
  }
})

test('keyboard entry and a shorter viewport keep the selected text above the fixed bar', async ({ browser, request }) => {
  const { page, context } = await openThread(browser, request, 390)
  try {
    const focus = button(page, 'Focus post 2')
    await focus.press('Enter')
    await expect(button(page, 'Return to draft')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(focus).toBeFocused()
    await focus.press('Space')
    const field = page.getByLabel('Post 2 text')
    await field.focus()
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 8, 'forward'))
    for (const size of [{ width: 390, height: 400 }, { width: 320, height: 436 }, { width: 768, height: 490 }]) {
      await page.setViewportSize(size)
      await expect.poll(() => field.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const heading = document.querySelector('.thread-focus')!.getBoundingClientRect()
        const bar = document.querySelector('.app-bar')!
        const bottom = getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : innerHeight
        return rect.top >= heading.bottom - 1 && rect.bottom <= bottom + 1
      })).toBe(true)
      expect(await selection(page, 2)).toEqual([2, 8, 'forward'])
      await expect(field).toBeFocused()
    }
  } finally {
    await context.close()
  }
})

test('the outline follows a newly focused post, supports removal and stays accessible', async ({ browser, request }) => {
  const { page, context } = await openThread(browser, request, 1280)
  try {
    await button(page, 'Focus post 1').click()
    const outline = page.getByRole('navigation', { name: 'Post outline' })
    await outline.getByRole('button', { name: 'Focus post 5' }).click()
    await expect(button(page, 'Next post')).toBeDisabled()
    await button(page, 'Add post').click()
    await expect(page.getByLabel('Post 6 text')).toBeFocused()
    await expect(outline.getByRole('button', { name: 'Focus post 6' })).toHaveAttribute('aria-current', 'step')
    await button(page, 'Remove post 6').click()
    await expect(page.getByLabel('Post 5 text')).toBeVisible()
    const audit = await new AxeBuilder({ page }).include('.thread-composer').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
    expect(audit.passes.length).toBeGreaterThan(0)
    expect(audit.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? '')).map((v) => v.id)).toEqual([])
  } finally {
    await context.close()
  }
})

test('an explicit add or file drag reveals the upload area and a late image keeps newer edits', async ({ browser, request }) => {
  const { page, context } = await openThread(browser, request, 390)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  try {
    const first = page.locator('[data-thread-post="q1"] .post-box')
    await expect(page.locator('.image-upload-area')).toHaveCount(0)
    const files = await page.evaluateHandle(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['not an image'], 'notes.txt', { type: 'text/plain' }))
      return transfer
    })
    const top = await page.getByLabel('Post 2 text').evaluate((el) => el.getBoundingClientRect().top)
    await first.dispatchEvent('dragenter', { dataTransfer: files })
    await expect(first.locator('.image-upload-area')).toBeVisible()
    expect(await page.getByLabel('Post 2 text').evaluate((el) => el.getBoundingClientRect().top)).toBe(top)
    await first.dispatchEvent('drop', { dataTransfer: files })
    await expect(first.getByRole('alert')).toContainText('Only image files are allowed')
    await expect(first.locator('.image-upload-area')).toHaveCount(0)
    await page.route('**/api/images?*', async (route) => { await gate; await route.fallback() })
    const picker = page.waitForEvent('filechooser')
    await first.getByRole('button', { name: 'Add image' }).click()
    await expect(first.locator('.image-upload-area')).toBeVisible()
    await (await picker).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
    await expect(first.getByText('Uploading…')).toBeVisible()
    await page.getByLabel('Post 1 text').fill('New words while uploading')
    await button(page, 'Focus post 1').click()
    await button(page, 'Next post').click()
    release()
    await button(page, 'Previous post').click()
    await expect(first.getByRole('img', { name: 'Preview 1' })).toBeVisible()
    await expect(first.locator('.image-upload-area')).toHaveCount(0)
    await expect(page.getByLabel('Post 1 text')).toHaveValue('New words while uploading')
  } finally {
    release()
    await context.close()
  }
})

test('a delayed embed uses the reserved area without shifting the next post', async ({ browser, request }) => {
  const { page, context } = await openThread(browser, request, 1280, true)
  try {
    await page.waitForFunction(() => 'resolvePost' in window)
    const field = page.getByLabel('Post 2 text')
    const top = await field.evaluate((el) => el.getBoundingClientRect().top)
    await page.evaluate(() => (window as Window & { resolvePost: () => void }).resolvePost())
    await expect(page.getByText('Loaded example')).toBeVisible()
    expect(await field.evaluate((el) => el.getBoundingClientRect().top)).toBe(top)
  } finally {
    await context.close()
  }
})
