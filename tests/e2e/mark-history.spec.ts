// #1170: the owner reviews cleared marks and opens one again, on a phone and on a desktop, with words, an image and a whole post.
import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import { addMark, adminHeaders, api, BASE, clearMarks, hebrewDraftId, HEBREW_POSTS, marksOn, noSidewaysScroll, open, OUT, useMarks, wordSpan, writesFromAppOrigin } from './draft-marks-kit'

useMarks(['mark_kinds', 'mark_media'])

const IMAGE = 'https://img.test/one.png'
const url = (tail: string) => `/api/drafts/${hebrewDraftId}${tail}`
const history = async () => (await (await api.get(url('/marks/history?limit=100'), { headers: adminHeaders() })).json()).marks as { id: string; quote: string }[]
const setPosts = async (posts: unknown[]) => {
  const { draft } = await (await api.get(url(''), { headers: adminHeaders() })).json()
  const saved = await api.patch(url(''), { headers: { ...adminHeaders(), 'if-match': `"${draft.version}"` }, data: { posts } })
  expect(saved.ok(), await saved.text()).toBeTruthy()
}
const clear = async (as: string) => {
  const marks = await marksOn() as unknown as { id: string; revision: string }[]
  const cleared = await api.post(url('/marks/resolve'), { headers: adminHeaders(), data: { ids: marks.map((mark) => `${mark.id}@${mark.revision}`), as } })
  expect(cleared.ok(), await cleared.text()).toBeTruthy()
}
const panel = (page: Page) => page.getByRole('complementary', { name: 'Review marks' })
async function openHistory(page: Page) {
  await page.getByRole('button', { name: /^Review \d+ marks?$/ }).click()
  await panel(page).getByText('History', { exact: true }).click()
}

test.beforeEach(async () => {
  await clearMarks()
  await setPosts(HEBREW_POSTS)
})

for (const [width, theme] of [[390, 'light'], [1280, 'dark']] as const) {
  test(`reviews how marks were cleared and opens them again (${width} px)`, async ({ browser }) => {
    await addMark(1, 'הכלי', 'note', 'מילה אחרת')
    await clear('resolved')
    await addMark(2, 'שרשורים', 'shorter')
    await clear('dismissed')
    const { context, page } = await open(browser, width, { id: hebrewDraftId, mode: 'mark', theme, touch: width < 768 })
    await writesFromAppOrigin(context)
    try {
      await page.getByRole('button', { name: 'Review 0 marks' }).click()
      await expect(panel(page).getByText('No open marks')).toBeVisible()
      await panel(page).getByText('History', { exact: true }).click()
      const fixed = panel(page).getByRole('listitem', { name: 'My note, Post 1' }).first()
      await expect(fixed).toContainText('Fixed')
      await expect(fixed).toContainText('מילה אחרת')
      await expect(panel(page).getByRole('listitem', { name: 'Make it shorter, Post 2' }).first()).toContainText('Dismissed')
      expect(await noSidewaysScroll(page)).toBe(true)
      await page.screenshot({ path: path.join(OUT, `mark-history-${width}.png`) })
      const kept = (await history()).length
      await fixed.getByRole('button', { name: 'Reopen My note, Post 1' }).press('Enter')
      await expect.poll(async () => (await marksOn()).map((mark) => [mark.kind, mark.quote, mark.note])).toEqual([['note', 'הכלי', 'מילה אחרת']])
      expect(await history()).toHaveLength(kept - 1)
      await expect(page.getByRole('group', { name: 'Cleared marks' })).toBeFocused()
      await panel(page).getByRole('button', { name: 'Back to thread' }).click()
      await expect(page.locator('mark.mark--note')).toHaveText('הכלי')
      await page.reload()
      await expect(page.locator('mark.mark--note')).toHaveText('הכלי')
    } finally {
      await context.close()
    }
  })
}

test('asks for new words when the old ones changed, and Cancel changes nothing (390 px)', async ({ browser }) => {
  await addMark(1, 'שלום', 'clearer')
  await clear('dismissed')
  await setPosts([{ ...HEBREW_POSTS[0], text: 'היי לכולם, היום אני רוצה לספר לכם על הכלי החדש שבניתי.' }, ...HEBREW_POSTS.slice(1)])
  const { context, page } = await open(browser, 390, { id: hebrewDraftId, mode: 'mark', touch: true })
  await writesFromAppOrigin(context)
  try {
    const choose = panel(page).getByRole('button', { name: 'Choose new words for Make it clearer, Post 1' }).first()
    await openHistory(page)
    await expect(panel(page).getByText('The words changed').first()).toBeVisible()
    await choose.click()
    await expect(page.getByText('Tap new words', { exact: true })).toBeVisible()
    await expect(page.getByText('Tap new words: Make it clearer')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(await marksOn()).toEqual([])
    await openHistory(page)
    await choose.press('Enter')
    await page.keyboard.press('Escape')
    await expect(page.getByText('Tap new words', { exact: true })).toHaveCount(0)
    await openHistory(page)
    await choose.click()
    await page.screenshot({ path: path.join(OUT, 'mark-history-place-390.png') })
    await wordSpan(page, 2, 'שרשורים').tap()
    await expect.poll(async () => (await marksOn()).map((mark) => [mark.kind, mark.post_id, mark.quote])).toEqual([['clearer', 'h2', 'שרשורים']])
    await expect(page.locator('mark.mark--clearer')).toHaveText('שרשורים')
  } finally {
    await context.close()
  }
})

test('moves a request to another image when its image is gone (320 px)', async ({ browser }) => {
  await setPosts([{ ...HEBREW_POSTS[0], images: [{ url: 'https://img.test/old.png' }] }, { ...HEBREW_POSTS[1], images: [{ url: IMAGE }] }, HEBREW_POSTS[2]])
  const made = await api.post(url('/marks'), { headers: adminHeaders(), data: { post_id: 'h1', target: 'image', image: 'https://img.test/old.png', kind: 'remove' } })
  expect(made.status(), await made.text()).toBe(201)
  await clear('dismissed')
  await setPosts([HEBREW_POSTS[0], { ...HEBREW_POSTS[1], images: [{ url: IMAGE }] }, HEBREW_POSTS[2]])
  const { context, page } = await open(browser, 320, { id: hebrewDraftId, mode: 'mark', touch: true })
  await writesFromAppOrigin(context)
  try {
    await openHistory(page)
    const row = panel(page).getByRole('listitem', { name: 'Remove it, Post 1, an image' })
    await expect(row).toContainText('The image was removed')
    await expect(row.getByLabel('New place')).toContainText('Post 2, image 1')
    expect(await noSidewaysScroll(page)).toBe(true)
    await page.screenshot({ path: path.join(OUT, 'mark-history-320.png') })
    await row.getByRole('button', { name: /^Reopen/ }).click()
    await expect.poll(async () => (await marksOn()).map((mark) => [mark.kind, mark.post_id, mark.quote])).toEqual([['remove', 'h2', IMAGE]])
  } finally {
    await context.close()
  }
})
