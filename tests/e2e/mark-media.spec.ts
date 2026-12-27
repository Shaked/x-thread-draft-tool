// Marks on images, the embedded post and whole posts in mark mode (docs/plans/mark-media.md Task 1, #1147), against the local API and the built
// app. Flags (with `mark_media`), sign-in and the turn this file takes with the other mark files: draft-marks-kit.ts. The images are served by the test (route), and the X widget script is refused, so the embedded post shows its error box.

import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import { adminHeaders, api, marksOn, noSidewaysScroll, open, OUT, useMarks, writesFromAppOrigin } from './draft-marks-kit'

useMarks(['mark_media'])

const IMAGE_A = 'https://images.example.test/one.png'
const IMAGE_B = 'https://images.example.test/two.png'
const EMBED = 'https://x.com/someone/status/1234567890'
const MEDIA_POSTS = [
  { id: 'm1', text: 'פוסט עם שתי תמונות ופוסט מוטמע.', images: [IMAGE_A, { url: IMAGE_B }], embeddedTweet: EMBED },
  { id: 'm2', text: 'A post with no media at all.', images: [], embeddedTweet: null }
]
const PICTURE = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${fill}"/></svg>`
let mediaDraftId = ''

test.beforeAll(async () => {
  const made = await api.post('/api/drafts', { headers: adminHeaders(), data: { title: 'מדיה', posts: MEDIA_POSTS } })
  expect(made.ok(), await made.text()).toBeTruthy()
  mediaDraftId = (await made.json()).draft.id as string
})

async function openMedia(browser: Parameters<typeof open>[0], width: number) {
  const opened = await open(browser, width, { id: mediaDraftId, mode: 'mark', touch: width < 768, kind: 'hebrew' })
  await opened.context.route('https://images.example.test/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE(route.request().url().endsWith('one.png') ? '#7c3aed' : '#0ea5e9') }))
  await opened.context.route('https://platform.twitter.com/**', (route) => route.abort())
  await writesFromAppOrigin(opened.context)
  // The routes come after `open` loaded the page, so the page loads again to take the images from them.
  await opened.page.reload()
  await opened.page.getByRole('group', { name: 'Mark colour' }).waitFor()
  await expect.poll(() => opened.page.locator('.mark-media__picture').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  return opened
}
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name })
const summary = async () => (await marksOn(mediaDraftId)).map((mark) => {
  const { target, kind, quote, note, options } = mark as unknown as Record<string, unknown>
  return [target, kind, quote, note, options]
})

test('mark an image, the embedded post and a whole post, then change and clear them (390 px, touch)', async ({ browser }) => {
  const { context, page } = await openMedia(browser, 390)
  await expect(page.getByRole('list', { name: 'Images of post 1' }).getByRole('button')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Mark embedded post of post 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add request to post 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark embedded post of post 2' })).toHaveCount(0)
  expect(await noSidewaysScroll(page)).toBe(true)

  // An image: ask to remove it.
  await page.getByRole('button', { name: 'Mark image 2 of post 1' }).tap()
  let sheet = dialog(page, 'Mark image')
  await expect(sheet.getByRole('img', { name: 'The image' })).toBeVisible()
  await sheet.getByText('Remove it', { exact: true }).tap()
  await sheet.getByRole('button', { name: 'Save' }).tap()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Image 2 of post 1, marked: Remove it' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove, Remove it: Image 2' })).toBeVisible()
  await page.screenshot({ path: path.join(OUT, 'mark-media-image-390.png'), fullPage: true })

  // The embedded post: a note.
  await page.getByRole('button', { name: 'Mark embedded post of post 1' }).tap()
  sheet = dialog(page, 'Mark embedded post')
  await expect(sheet.getByText(EMBED)).toBeVisible()
  await sheet.getByRole('textbox', { name: 'Note' }).fill('להחליף בפוסט חדש יותר')
  await sheet.getByRole('button', { name: 'Save' }).tap()
  await expect(sheet).toHaveCount(0)

  // A request on the post with no media: a diagram in Hebrew, right to left.
  await page.getByRole('button', { name: 'Add request to post 2' }).tap()
  sheet = dialog(page, 'Request')
  await sheet.getByText('Make a diagram', { exact: true }).tap()
  await sheet.getByRole('group', { name: 'Words in' }).getByText('Hebrew', { exact: true }).tap()
  await sheet.getByLabel('Flow direction').selectOption('rtl')
  await sheet.getByRole('textbox', { name: 'Note' }).fill('the steps from draft to post')
  await page.screenshot({ path: path.join(OUT, 'mark-media-diagram-390.png') })
  await sheet.getByRole('button', { name: 'Save' }).tap()
  await expect(sheet).toHaveCount(0)

  await expect.poll(summary).toEqual([
    ['image', 'remove', IMAGE_B, '', null],
    ['embed', 'note', EMBED, 'להחליף בפוסט חדש יותר', null],
    ['post', 'diagram', '', 'the steps from draft to post', { language: 'he', direction: 'rtl' }]
  ])

  // Reopen the request from its row: make it a search in my X posts (the diagram options go), then clear the image mark.
  await page.getByRole('button', { name: 'Diagram, Make a diagram: Whole post' }).tap()
  sheet = dialog(page, 'Request')
  await expect(sheet.getByLabel('Flow direction')).toHaveValue('rtl')
  await sheet.getByText('Find in my X posts', { exact: true }).tap()
  await sheet.getByRole('button', { name: 'Save' }).tap()
  await expect(sheet).toHaveCount(0)
  await page.getByRole('button', { name: 'Image 2 of post 1, marked: Remove it' }).tap()
  await dialog(page, 'Mark image').getByRole('button', { name: 'Remove mark' }).tap()
  await expect(page.getByRole('button', { name: 'Mark image 2 of post 1' })).toBeVisible()

  await expect.poll(summary).toEqual([
    ['embed', 'note', EMBED, 'להחליף בפוסט חדש יותר', null],
    ['post', 'find_mine', '', 'the steps from draft to post', null]
  ])
  // Words still mark as before, and the media marks are not drawn on the text.
  await expect(page.locator('.marked-text mark')).toHaveCount(0)
  await context.close()
})

test('an image the post no longer holds: "Image removed" in the list, and the desktop layout (1280 px)', async ({ browser }) => {
  const made = await api.post(`/api/drafts/${mediaDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'm1', target: 'image', image: IMAGE_A, kind: 'diagram' } })
  expect(made.status(), await made.text()).toBe(201)
  const posts = MEDIA_POSTS.map((post) => (post.id === 'm1' ? { ...post, images: [{ url: IMAGE_B }] } : post))
  const saved = await api.patch(`/api/drafts/${mediaDraftId}`, { headers: adminHeaders(), data: { posts } })
  expect(saved.ok(), await saved.text()).toBeTruthy()

  const { context, page } = await openMedia(browser, 1280)
  const row = page.getByRole('button', { name: 'Diagram, Make a diagram: Image' })
  await expect(row.getByText('Image removed')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Images of post 1' }).getByRole('button')).toHaveCount(1)
  await page.screenshot({ path: path.join(OUT, 'mark-media-1280.png'), fullPage: true })
  await row.click()
  await expect(dialog(page, 'Mark image').getByText('This image is no longer in the post.')).toBeVisible()
  await context.close()
})
