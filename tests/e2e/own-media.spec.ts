// The writer's own images and GIFs in Edit and in Mark mode (#1169 Task 1): several at once, their order, one replaced or removed, the
// questions before a limit, a failed upload tried again after a mode switch, and a GIF that keeps its frames. None of it makes an AI request.
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { adminHeaders, api, BASE, marksOn, noSidewaysScroll, open, OUT, useMarks, writesFromAppOrigin, type OpenOptions } from './draft-marks-kit'

useMarks(['mark_media'])

const GIF = { name: 'wave.gif', mimeType: 'image/gif', buffer: readFileSync(new URL('./fixtures/three-frames.gif', import.meta.url)) }
const FRAME = Buffer.from([0x21, 0xf9, 0x04])

function png(name: string, width: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(180, 4)
  head.set([8, 2], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([(width * 7) % 200, (width * 13) % 200, 160]))])
  const buffer = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(180).fill(row)))), chunk('IEND', Buffer.alloc(0))])
  return { name, mimeType: 'image/png', buffer }
}
// Each picture has its own width, so the order of what was saved can be read back from the files.
const [one, two, three, four, five] = [301, 302, 303, 304, 305].map((width) => png(`${width}.png`, width))

let id = ''
test.beforeEach(async () => {
  const made = await api.post('/api/drafts', { headers: adminHeaders(), data: { title: 'My pictures', posts: [
    { id: 'o1', text: 'שבוע אחרי ההשקה, אלה התמונות שלי.', images: [], embeddedTweet: null },
    { id: 'o2', text: 'A post that waits for a GIF.', images: [], embeddedTweet: null }
  ] } })
  expect(made.ok(), await made.text()).toBeTruthy()
  id = (await made.json()).draft.id as string
})

async function show(browser: Parameters<typeof open>[0], width: number, options: OpenOptions) {
  const opened = await open(browser, width, { touch: width < 768, ...options })
  await writesFromAppOrigin(opened.context)
  await opened.page.goto(`${BASE}/draft/${id}`)
  if (options.mode === 'mark') await opened.page.getByRole('group', { name: 'Mark colour' }).waitFor()
  else await opened.page.getByLabel('Post 1 text').waitFor()
  return opened
}

async function choose(page: Page, button: ReturnType<Page['getByRole']>, files: (typeof one)[], press = false) {
  const picker = page.waitForEvent('filechooser')
  await (press ? button.press('Enter') : button.click())
  await (await picker).setFiles(files)
}

const imagesOf = async (post: number) => {
  const { draft } = await (await api.get(`/api/drafts/${id}`, { headers: adminHeaders() })).json()
  return (draft.posts[post - 1].images as { url: string }[]).map((image) => image.url)
}
const bytesOf = async (url: string) => (await api.get(url, { headers: adminHeaders() })).body()
const widths = async (post: number) => Promise.all((await imagesOf(post)).map(async (url) => (await bytesOf(url)).readUInt32BE(16)))
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `own-media-${name}.png`), animations: 'disabled' })

for (const [width, theme] of [[390, 'light'], [1280, 'dark']] as const) {
  test(`Edit mode takes several files in order, asks before one is dropped, and replaces or removes one at ${width} px`, async ({ browser }) => {
    const { page, context } = await show(browser, width, { mode: 'edit', theme })
    try {
      const post = page.locator('[data-thread-post="o1"]')
      await choose(page, post.getByRole('button', { name: 'Add image' }), [one, two, three])
      await expect(post.getByText('3 of 4')).toBeVisible()
      await expect.poll(() => widths(1)).toEqual([301, 302, 303])

      await choose(page, post.getByRole('button', { name: 'Add another image' }), [four, five], true)
      await expect(post.getByRole('alert')).toContainText('This post has room for 1 more image. You chose 2.')
      await expect(post.getByRole('button', { name: 'Add the first one' })).toBeInViewport()
      await shot(page, `question-${width}`)
      expect(await widths(1)).toEqual([301, 302, 303])
      await post.getByRole('button', { name: 'Add the first one' }).click()
      await expect(post.getByText('4 of 4')).toBeVisible()
      await expect(post.getByRole('button', { name: 'Add another image' })).toHaveCount(0)

      await post.getByRole('button', { name: 'Image 2', exact: true }).click()
      await choose(page, post.getByRole('button', { name: 'Replace image' }), [five])
      await expect.poll(() => widths(1)).toEqual([301, 305, 303, 304])
      await post.getByRole('button', { name: 'Image 1', exact: true }).click()
      await post.getByRole('button', { name: 'Remove image' }).click()
      await expect.poll(() => widths(1)).toEqual([305, 303, 304])
      await noSidewaysScroll(page)
      await post.getByText('3 of 4').scrollIntoViewIfNeeded()
      await shot(page, `edit-${width}`)
      await page.reload()
      await expect(post.getByText('3 of 4')).toBeVisible()
      expect(await marksOn(id)).toEqual([])
    } finally {
      await context.close()
    }
  })
}

test('a file that fails stays to be tried again in the other mode, and the rest and the open request are kept', async ({ browser }) => {
  const asked = await api.post(`/api/drafts/${id}/marks`, { headers: adminHeaders(), data: { post_id: 'o1', target: 'post', kind: 'add_image', note: 'A sunny one' } })
  expect(asked.ok(), await asked.text()).toBeTruthy()
  const { page, context } = await show(browser, 390, { mode: 'edit' })
  try {
    let refused = 0
    await page.route('**/api/images?*', async (route) => {
      if (refused === 0 && route.request().postDataBuffer()?.readUInt32BE(16) === 302) {
        refused += 1
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"The store is busy. Try again."}' })
      }
      return route.fallback()
    })
    await choose(page, page.locator('[data-thread-post="o1"]').getByRole('button', { name: 'Add image' }), [one, two, three])
    await expect(page.getByRole('list', { name: 'Files not added' })).toContainText('302.png: The store is busy. Try again.')
    await shot(page, 'failed-390')
    await expect.poll(() => widths(1)).toEqual([301, 303])
    await page.getByRole('button', { name: 'Mark words' }).click()
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await page.getByRole('button', { name: 'Retry 302.png' }).click()
    await expect.poll(() => widths(1)).toEqual([301, 303, 302])
    await expect(page.getByRole('list', { name: 'Files not added' })).toHaveCount(0)
    expect((await marksOn(id)).map((mark) => mark.note)).toEqual(['A sunny one'])
  } finally {
    await context.close()
  }
})

for (const [width, theme] of [[390, 'light'], [320, 'dark'], [1280, 'light']] as const) {
  test(`Mark mode puts my GIF on a post with its frames and makes no AI request at ${width} px`, async ({ browser }) => {
    const { page, context } = await show(browser, width, { mode: 'mark', theme })
    try {
      const post = page.locator('.mark-view__post').nth(1)
      await shot(page, `mark-empty-${width}`)
      await choose(page, post.getByRole('button', { name: 'Add my image or GIF to post 2' }), [GIF])
      await expect(post.getByRole('img', { name: 'Image 1 of post 2' })).toBeVisible()
      await expect.poll(async () => (await imagesOf(2)).length).toBe(1)
      const saved = await bytesOf((await imagesOf(2))[0])
      expect(saved.toString('latin1').split(FRAME.toString('latin1')).length - 1).toBe(3)

      const more = post.getByRole('button', { name: 'Add more of my images to post 2' })
      await choose(page, more, [one])
      await expect(post.getByRole('alert')).toContainText('X shows a GIF only when it is alone in a post')
      // The question comes into view by itself, with nothing over its buttons.
      expect(await post.getByRole('button', { name: 'Cancel' }).evaluate((node) => {
        const box = node.getBoundingClientRect()
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })).toBe(true)
      await shot(page, `mark-gif-${width}`)
      await post.getByRole('button', { name: 'Cancel' }).click()
      expect(await imagesOf(2)).toHaveLength(1)

      await choose(page, post.getByRole('button', { name: 'Replace image 1 of post 2 with my file' }), [one])
      await expect.poll(async () => (await imagesOf(2))[0]).toMatch(/\.png/)
      await noSidewaysScroll(page)
      await post.getByRole('button', { name: 'Take image 1 of post 2 out now' }).click()
      await expect.poll(() => imagesOf(2)).toEqual([])
      expect(await marksOn(id)).toEqual([])
    } finally {
      await context.close()
    }
  })
}

for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
  test(`asks AI for a GIF from Edit without losing the cursor, and from Mark mode with a note and Undo at ${width} px`, async ({ browser }) => {
    const { page, context } = await show(browser, width, { mode: 'edit', theme })
    const asked = async () => (await marksOn(id)).map((mark) => [mark.post_id, mark.kind, mark.note])
    try {
      const text = page.getByLabel('Post 2 text')
      await text.click()
      await text.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 6))
      const ask = page.getByRole('button', { name: 'Ask AI for a GIF on post 2' })
      await ask.click()
      await expect(ask).toHaveAttribute('aria-pressed', 'true')
      await expect(text).toBeFocused()
      expect(await text.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])).toEqual([2, 6])
      await expect(page.locator('[data-thread-post="o2"]').getByText('AI will add a GIF.')).toBeVisible()
      await expect.poll(asked).toEqual([['o2', 'add_gif', '']])
      await noSidewaysScroll(page)
      await shot(page, `ask-edit-${width}`)

      await page.getByRole('button', { name: 'Mark words' }).click()
      await page.getByRole('group', { name: 'Mark colour' }).waitFor()
      const post = page.locator('.mark-view__post')
      await expect(post.nth(1).getByRole('button', { name: 'Add a GIF on post 2' })).toHaveAttribute('aria-pressed', 'true')
      await post.nth(0).getByRole('button', { name: 'Add a GIF on post 1' }).click()
      await expect.poll(asked).toHaveLength(2)
      await page.getByRole('button', { name: 'Undo last mark' }).click()
      await expect.poll(asked).toEqual([['o2', 'add_gif', '']])
      await post.nth(1).getByRole('button', { name: 'Review 1 request on post 2' }).click()
      const note = post.nth(1).getByRole('textbox', { name: /Note for Add a GIF/ })
      await note.fill('חתול מוחא כפיים')
      await note.blur()
      await expect.poll(asked).toEqual([['o2', 'add_gif', 'חתול מוחא כפיים']])
      await noSidewaysScroll(page)
      await shot(page, `ask-mark-${width}`)
      expect(await imagesOf(2)).toEqual([])
    } finally {
      await context.close()
    }
  })
}
