import { expect, test } from '@playwright/test'
import { adminHeaders, api, box, marksOn, noSidewaysScroll, open, useMarks, writesFromAppOrigin } from './draft-marks-kit'

useMarks()

for (const width of [390, 1280]) {
  test(`mark the X count without moving the thread at ${width}px`, async ({ browser }) => {
    const posts = ['שלום 👋 https://example.org/longer-than-twenty-three', 'a'.repeat(280), 'b'.repeat(285)]
      .map((text, index) => ({ id: 'p' + index, text, images: [], embeddedTweet: null }))
    const created = await api.post('/api/drafts', { headers: adminHeaders(), data: { title: 'Count as X does', posts, allow_long: true } })
    expect(created.ok(), await created.text()).toBeTruthy()
    const id = (await created.json()).draft.id
    const { context, page } = await open(browser, width, { id, mode: 'mark', touch: width < 768 })
    await writesFromAppOrigin(context)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const first = button('Mark length of post 1, 31/280')
    const edit = button('Edit length of post 1, 31/280')
    const request = page.getByLabel('Length request')
    await expect(first).toBeEnabled()
    const next = page.locator('.marked-text').nth(1)
    const y = (await box(next)).y
    if (width < 768) await first.tap()
    else await first.press('Enter')
    await expect(request).not.toBeFocused()
    await expect(button('Mark length')).toBeDisabled()
    await request.fill('להוסיף חמישה תווים')
    await button('Mark length').click()
    await expect.poll(() => marksOn(id)).toMatchObject([{ post_id: 'p0', target: 'post', kind: 'post_length', quote: '', note: 'להוסיף חמישה תווים' }])
    expect((await box(next)).y).toBe(y)
    await edit.click()
    await expect(request).toHaveValue('להוסיף חמישה תווים')
    await button('Use Show more').click()
    await button('Save').click()
    await expect.poll(() => marksOn(id)).toMatchObject([{ post_id: 'p0', note: expect.stringContaining('Show more') }])
    await page.reload()
    await edit.click()
    await expect(request).toHaveValue(/Show more/)
    await button('Clear').click()
    await expect(first).toBeFocused()
    await expect.poll(() => marksOn(id)).toEqual([])
    await button('Mark length of post 2, 280/280').click()
    await expect(page.getByRole('heading', { name: 'Post 2 · 0 left' })).toBeVisible()
    await page.keyboard.press('Escape')
    await button('Mark length of post 3, 285/280').click()
    await expect(page.getByRole('heading', { name: 'Post 3 · 5 over' })).toBeVisible()
    await button('Fit in 280').click()
    await button('Mark length').click()
    await expect.poll(() => marksOn(id)).toMatchObject([{ post_id: 'p2', note: expect.stringContaining('280') }])
    await button('Undo last mark').click()
    await expect.poll(() => marksOn(id)).toEqual([])
    expect(await noSidewaysScroll(page)).toBe(true)
    await context.close()
  })
}
