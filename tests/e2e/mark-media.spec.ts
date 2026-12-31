import { expect, test, type Locator, type Page, type Request } from '@playwright/test'
import path from 'node:path'
import { adminHeaders, api, BASE, box, marksOn, noSidewaysScroll, open, OUT, standStill, useMarks, writesFromAppOrigin } from './draft-marks-kit'

useMarks(['mark_media'])

const IMAGE_A = 'https://images.example.test/one.png'
const IMAGE_B = 'https://images.example.test/two.png'
const EMBED = 'https://x.com/someone/status/1234567890'
const MEDIA_POSTS = [
  { id: 'm1', text: 'שבוע אחרי ההשקה, כך נראית הצמיחה שלנו.', images: [IMAGE_A, { url: IMAGE_B }], embeddedTweet: EMBED },
  { id: 'm2', text: 'From first sketch to launch in three steps.', images: [], embeddedTweet: null }
]
const PICTURE = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="${fill}"/>
  <g font-family="sans-serif" fill="white"><text x="48" y="62" font-size="22">First week</text>
  <text x="48" y="126" font-size="52" font-weight="bold">1,246</text><text x="206" y="126" font-size="24">readers</text></g>
  <g stroke="white" stroke-opacity=".22"><path d="M48 194H592M48 248H592M48 302H592"/></g>
  <path fill="#ffffff" fill-opacity=".16" d="M48 287L140 263L232 265L324 215L416 226L508 149L592 86V302H48Z"/>
  <path fill="none" stroke="white" stroke-width="6" stroke-linecap="round" d="M48 287L140 263L232 265L324 215L416 226L508 149L592 86"/>
  <circle cx="592" cy="86" r="12" fill="#ffe49a"/>
</svg>`
let mediaDraftId = ''

test.beforeEach(async () => {
  const made = await api.post('/api/drafts', { headers: adminHeaders(), data: { title: 'Launch week', posts: MEDIA_POSTS } })
  expect(made.ok(), await made.text()).toBeTruthy()
  mediaDraftId = (await made.json()).draft.id as string
})

async function openMedia(browser: Parameters<typeof open>[0], width: number, theme: 'light' | 'dark' = 'light') {
  const opened = await open(browser, width, { mode: 'mark', touch: width < 768, kind: 'hebrew', theme })
  const { context, page } = opened
  await context.route('https://images.example.test/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE(route.request().url().endsWith('one.png') ? '#6741b8' : '#13675b') }))
  await context.route('https://platform.twitter.com/**', (route) => route.abort())
  await writesFromAppOrigin(context)
  await page.goto(`${BASE}/draft/${mediaDraftId}`)
  await page.getByRole('group', { name: 'Mark colour' }).waitFor()
  await expect.poll(() => page.getByRole('img', { name: 'Image 1 of post 1' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  return opened
}

const summary = async () => (await marksOn(mediaDraftId)).map((mark) => {
  const { target, kind, quote, note, options } = mark as unknown as Record<string, unknown>
  return [target, kind, quote, note, options]
})
const post = (page: Page, n: number) => page.locator('.mark-view__post').nth(n - 1)
const request = (page: Page, n: number, name: RegExp) => post(page, n).getByRole('listitem', { name })
async function shot(page: Page, name: string, target: Locator) {
  await target.evaluate((element) => {
    const bar = document.querySelector('.ui-page-header--sticky')
    window.scrollBy(0, element.getBoundingClientRect().top - (bar?.getBoundingClientRect().bottom ?? 0) - 12)
  })
  await standStill(target)
  await page.screenshot({ path: path.join(OUT, `mark-media-${name}.png`), animations: 'disabled' })
}
const position = (locator: Locator) => locator.evaluate((element) => element.getBoundingClientRect().top + window.scrollY)

async function caption(locator: Locator, text: string) {
  await locator.fill(text)
  await locator.blur()
}

for (const width of [390, 1280]) {
  test(`combine independent requests, edit and clear just one without dialogs (${width} px)`, async ({ browser }) => {
    const { context, page } = await openMedia(browser, width)
    const tap = async (locator: Locator) => {
      if (width < 768) await locator.tap()
      else await locator.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
    }
    const choose = (name: string | RegExp) => tap(page.getByRole('button', { name }))
    const first = post(page, 1)
    const second = post(page, 2)
    const words = second.locator('.marked-text')
    await expect(first.getByRole('list', { name: 'Images of post 1' }).getByRole('button')).toHaveCount(2)
    await expect(first.getByText(EMBED, { exact: true })).toBeVisible()
    await expect(first.locator('.tweet-embed-error')).toBeVisible()
    await expect(second.getByRole('button', { name: 'Add an image on post 2' })).toBeVisible()
    await expect(second.getByRole('group', { name: /Mark embedded post/ })).toHaveCount(0)
    expect(await noSidewaysScroll(page)).toBe(true)
    const original = await position(words)
    await choose('View image 2 of post 1')
    const view = first.getByRole('img', { name: 'Image 2 of post 1' })
    await expect(view).toHaveAttribute('src', IMAGE_B)
    expect((await box(view)).width).toBeGreaterThan(290)
    await choose('Remove it · image 2 of post 1')
    await expect(first.getByRole('button', { name: /Undo removal/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(view).toHaveAttribute('src', IMAGE_B)
    await expect(first.getByRole('button', { name: 'Review 1 request on post 1' })).toBeVisible()
    await shot(page, `image-${width}`, view)
    const image = first.getByRole('button', { name: /Add an image on post 1/ })
    await image.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    const y = (await box(image)).y
    await tap(image)
    await expect(image).toHaveAccessibleName(/Add another image/)
    await tap(image)
    await expect(image).toHaveAccessibleName(/2 requested/)
    await choose(/Find in my X posts on post 1/)
    await choose('Embed a post on post 1')
    await expect(first.getByText('AI will find and embed one of my posts.')).toBeVisible()
    expect((await box(image)).y).toBeCloseTo(y, 0)
    expect(await position(words)).toBeCloseTo(original, 0)
    await expect(first.getByRole('textbox')).toHaveCount(0)
    await expect.poll(async () => (await marksOn(mediaDraftId)).length).toBe(5)
    await shot(page, `linked-${width}`, first.locator('.mark-media__title'))
    await choose('Review 5 requests on post 1')
    const images = first.getByRole('textbox', { name: /Note for Add an image/ })
    await expect(images).toHaveCount(2)
    await caption(images.first(), 'Launch photo')
    await caption(images.last(), 'הצוות במשרד')
    await caption(first.getByRole('textbox', { name: /Note for Find in my X posts/ }), 'My launch post')
    await expect.poll(summary).toEqual([
      ['image', 'remove', IMAGE_B, '', null],
      ['post', 'add_image', '', 'Launch photo', null],
      ['post', 'add_image', '', 'הצוות במשרד', null],
      ['post', 'find_mine', '', 'My launch post', null],
      ['post', 'add_embed', '', '', null]
    ])
    await shot(page, `review-${width}`, request(page, 1, /Add an image/).first())
    await page.reload()
    await choose('Review 5 requests on post 1')
    await expect(images.first()).toHaveValue('Launch photo')
    await expect(images.last()).toHaveValue('הצוות במשרד')
    await choose('Clear Add an image · Whole post · request 2')
    await expect(images).toHaveCount(1)
    await expect(images).toHaveValue('הצוות במשרד')
    await choose('Note on embedded post of post 1')
    await caption(first.getByRole('textbox', { name: 'Note on embedded post of post 1' }), 'להחליף בפוסט חדש יותר')
    await expect.poll(summary).toEqual([
      ['image', 'remove', IMAGE_B, '', null],
      ['embed', 'note', EMBED, 'להחליף בפוסט חדש יותר', null],
      ['post', 'add_image', '', 'הצוות במשרד', null],
      ['post', 'find_mine', '', 'My launch post', null],
      ['post', 'add_embed', '', '', null]
    ])
    await expect(page.locator('.marked-text mark')).toHaveCount(0)
    expect(await noSidewaysScroll(page)).toBe(true)
    await context.close()
  })

  test(`keyboard access, diagram defaults and Hebrew details without media (${width} px, dark)`, async ({ browser }) => {
    const { page, context } = await openMedia(browser, width, 'dark')
    const second = post(page, 2)
    const image = second.getByRole('button', { name: /Add an image/ })
    await image.focus()
    await page.keyboard.press('Enter')
    await expect(image).toBeFocused()
    await second.getByRole('button', { name: 'Make a diagram on post 2' }).press('Space')
    await expect(second.getByText('AI will add an image and a diagram.')).toBeVisible()
    await expect.poll(summary).toEqual([
      ['post', 'add_image', '', '', null],
      ['post', 'diagram', '', '', { language: 'post', direction: 'reading' }]
    ])
    await second.getByRole('button', { name: 'Review 2 requests on post 2' }).press('Enter')
    const diagram = request(page, 2, /Make a diagram/)
    await expect(diagram.getByLabel('Language')).toHaveValue('post')
    await expect(diagram.getByLabel('Flow direction')).toHaveValue('reading')
    await expect(request(page, 2, /Add an image/).getByLabel('Language')).toHaveCount(0)
    await diagram.getByLabel('Language').selectOption('he')
    await diagram.getByLabel('Flow direction').selectOption('rtl')
    await caption(diagram.getByRole('textbox'), 'רעיון, סקיצה, השקה')
    await expect.poll(summary).toEqual([
      ['post', 'add_image', '', '', null],
      ['post', 'diagram', '', 'רעיון, סקיצה, השקה', { language: 'he', direction: 'rtl' }]
    ])
    await shot(page, `diagram-${width}`, diagram)
    await page.reload()
    await second.getByRole('button', { name: 'Review 2 requests on post 2' }).press('Enter')
    await expect(diagram.getByLabel('Flow direction')).toHaveValue('rtl')
    await diagram.getByLabel('2 · Whole post').selectOption('find_mine')
    await expect.poll(summary).toEqual([
      ['post', 'add_image', '', '', null],
      ['post', 'find_mine', '', 'רעיון, סקיצה, השקה', null]
    ])
    await expect(second.getByLabel('Flow direction')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await noSidewaysScroll(page)).toBe(true)
    await context.close()
  })
}

test('Undo cancels a pending media request or clears a confirmed one without moving the next line', async ({ browser }) => {
  const { page, context } = await openMedia(browser, 390, 'dark')
  const first = post(page, 1)
  const words = post(page, 2).locator('.marked-text')
  const undo = page.getByRole('button', { name: 'Undo last mark' })
  const embed = first.getByRole('button', { name: 'Embed a post on post 1' })
  const diagram = first.getByRole('button', { name: 'Make a diagram on post 1' })
  const initial = await position(words)
  await expect(undo).toBeDisabled()
  await embed.tap()
  const saved = [['post', 'add_embed', '', '', null]]
  await expect.poll(summary).toEqual(saved)
  let release!: () => void
  let cleared!: Promise<Request>
  const waiting = new Promise<void>(resolve => { release = resolve })
  await page.route(`**/api/drafts/${mediaDraftId}/marks`, async route => {
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: adminHeaders().origin } })
    await waiting
    await route.fulfill({ response })
  }, { times: 1 })
  try {
    await diagram.tap()
    await expect.poll(summary).toHaveLength(2)
    await expect(page.getByRole('button', { name: 'Review 2 marks' })).toBeEnabled()
    cleared = page.waitForRequest(request => request.url().endsWith('/marks/resolve'))
    await undo.tap()
    await expect(undo).toBeDisabled()
    expect(Math.abs(await position(words) - initial)).toBeLessThanOrEqual(1)
  } finally {
    release()
  }
  // #1170: the history of cleared marks must not count an undone request as dismissed or resolved.
  expect((await cleared).postDataJSON()).toMatchObject({ as: 'cleanup' })
  await expect.poll(summary).toEqual(saved)
  await expect(embed).toHaveAttribute('aria-pressed', 'true')
  await expect(diagram).toHaveAttribute('aria-pressed', 'false')
  await diagram.tap()
  await expect.poll(summary).toHaveLength(2)
  await page.getByRole('button', { name: 'Review 2 marks' }).tap()
  const panel = page.getByRole('complementary', { name: 'Review marks' })
  await expect(panel.getByLabel('Language')).toHaveValue('post')
  await panel.getByRole('button', { name: 'Back to thread' }).tap()
  await undo.tap()
  await expect.poll(summary).toEqual(saved)
  expect(Math.abs(await position(words) - initial)).toBeLessThanOrEqual(1)
  await page.reload()
  await expect(embed).toHaveAttribute('aria-pressed', 'true')
  await expect(diagram).toHaveAttribute('aria-pressed', 'false')
  await context.close()
})

test('a lost create response and failed note save can both be retried without duplicates', async ({ browser }) => {
  const { page, context } = await openMedia(browser, 390)
  const second = post(page, 2)
  const path = `**/api/drafts/${mediaDraftId}/marks`
  await page.route(path, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: adminHeaders().origin } })
    expect(response.status()).toBe(201)
    await route.abort()
  }, { times: 1 })
  await second.getByRole('button', { name: /Add an image/ }).tap()
  await second.getByRole('button', { name: 'Retry saving' }).tap()
  await expect(second.getByRole('button', { name: /Review 1 request/ })).toBeVisible()
  await second.getByRole('button', { name: /Review 1 request/ }).tap()
  await page.route(`${path}/*`, (route) => route.abort(), { times: 1 })
  await caption(second.getByRole('textbox'), 'Keep this description')
  await expect(second.getByRole('button', { name: 'Retry saving' })).toBeVisible()
  await expect(second.getByRole('textbox')).toHaveValue('Keep this description')
  await second.getByRole('button', { name: 'Retry saving' }).tap()
  await expect.poll(summary).toEqual([['post', 'add_image', '', 'Keep this description', null]])
  await page.reload()
  await expect(second.getByRole('button', { name: /Review 1 request/ })).toBeVisible()
  await context.close()
})

test('an image keeps its removal, diagram and comment when reordered and marks become stale on replacement', async ({ browser }) => {
  const { context, page } = await openMedia(browser, 390)
  const first = post(page, 1)
  await first.getByRole('button', { name: 'View image 2 of post 1' }).tap()
  await first.getByRole('button', { name: 'Remove it · image 2 of post 1' }).tap()
  await first.getByRole('button', { name: 'Note on image 2 of post 1' }).tap()
  await caption(first.getByRole('textbox'), 'Check the scale')
  await first.getByRole('button', { name: 'Redraw image 2 of post 1 as a diagram' }).tap()
  await first.getByRole('button', { name: 'Remove it · embedded post of post 1' }).tap()
  await expect.poll(async () => (await marksOn(mediaDraftId)).length).toBe(4)
  const update = async (images: string[], embeddedTweet: string) => {
    const posts = MEDIA_POSTS.map((post) => post.id === 'm1' ? { ...post, images, embeddedTweet } : post)
    const saved = await api.patch(`/api/drafts/${mediaDraftId}`, { headers: adminHeaders(), data: { posts } })
    expect(saved.ok(), await saved.text()).toBeTruthy()
    await page.reload()
  }
  await update([IMAGE_B, IMAGE_A], EMBED)
  await expect(first.getByRole('button', { name: 'Undo removal of image 1 of post 1' })).toBeVisible()
  await first.getByRole('button', { name: /Review 4 requests/ }).tap()
  await expect(request(page, 1, /Make a diagram · Image 1/).getByLabel('Language')).toHaveValue('post')
  await expect(request(page, 1, /My note · Image 1/).getByRole('textbox')).toHaveValue('Check the scale')
  await update([IMAGE_A], EMBED + '1')
  await expect(first.getByText('Image removed')).toBeVisible()
  await expect(first.getByRole('button', { name: 'Remove it · image 1 of post 1' })).toHaveAttribute('aria-pressed', 'false')
  await first.getByRole('button', { name: /Review 4 requests/ }).tap()
  await expect(first.locator('.ui-badge').filter({ hasText: 'Image removed' })).toHaveCount(3)
  await expect(first.getByText('Embed changed')).toBeVisible()
  await expect(first.getByRole('img', { name: 'Image 1 of post 1' })).toHaveAttribute('src', IMAGE_A)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await noSidewaysScroll(page)).toBe(true)
  await context.close()
})

test('narrow touch screen keeps actions and the next line still across check, undo and comments', async ({ browser }) => {
  const { page, context } = await openMedia(browser, 320)
  const first = post(page, 1)
  const words = post(page, 2).locator('.marked-text')
  const original = await position(words)
  const choices = first.getByRole('group', { name: 'Ask AI about post 1' })
  await expect(choices.getByRole('button')).toHaveCount(4)
  for (const choice of await choices.getByRole('button').all()) {
    const bounds = await box(choice)
    expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(44)
  }
  const select = first.getByRole('button', { name: 'Embed a post on post 1' })
  await select.tap()
  await expect(select).toHaveAttribute('aria-pressed', 'true')
  await select.tap()
  await expect(select).toHaveAttribute('aria-pressed', 'false')
  expect(await position(words)).toBeCloseTo(original, 0)
  await first.getByRole('button', { name: 'Note on post 1' }).tap()
  expect(await position(words)).toBeCloseTo(original, 0)
  const field = first.getByRole('textbox')
  await expect(field).toBeFocused()
  await field.fill('Keep this with the post')
  await field.press('Enter')
  await expect.poll(summary).toEqual([['post', 'note', '', 'Keep this with the post', null]])
  expect(await position(words)).toBeCloseTo(original, 0)
  await first.getByRole('button', { name: 'Make a diagram on post 1' }).tap()
  await first.getByRole('button', { name: /Review 2 requests/ }).tap()
  await expect(first.getByLabel('Flow direction')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await noSidewaysScroll(page)).toBe(true)
  await shot(page, 'requests-320', first.locator('.mark-media__title'))
  const comment = request(page, 1, /My note/)
  await comment.getByRole('textbox').fill('')
  await comment.getByLabel('1 · Whole post').selectOption('add_image')
  await expect.poll(summary).toContainEqual(['post', 'add_image', '', '', null])
  await page.reload()
  await first.getByRole('button', { name: /Review 2 requests/ }).tap()
  await expect(request(page, 1, /Add an image/).getByRole('textbox')).toHaveValue('')
  await context.close()
})
