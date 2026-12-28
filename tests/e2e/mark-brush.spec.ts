// The finger brush of mark mode (docs/plans/draft-marks-brush.md Tasks 3 and 4) and the slim header (#1022), against the local API and the built app.
// Flags, drafts and sign-in: draft-marks-kit.ts. The rest of mark mode: draft-marks.spec.ts. `mark_brush` is on there too, so its taps also prove that taps
// still work with the brush. This file is apart from it so that the two run in different E2E shards (#576): each must run in one worker, in order.

import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import path from 'node:path'
import {
  adminHeaders,
  api,
  box,
  BRUSH_POSTS,
  brushDraftId,
  clearMarks,
  marksOn,
  noSidewaysScroll,
  open,
  type OpenOptions,
  OUT,
  setNamedFlag,
  standStill,
  useMarks,
  writesFromAppOrigin
} from './draft-marks-kit'

useMarks()

// The brush plan's Task 3: the finger brush in mark mode, on the brush draft at 390 x 664 with real touch input (CDP `Input.dispatchTouchEvent`, which goes
// through the browser's touch-action and scrolling as a finger does; whether iOS Safari does the same is not checked here: the phone checks of the plan's Handoff).
const brushOffsets = (post: number, quote: string) => {
  const start = BRUSH_POSTS[post - 1].text.indexOf(quote)
  expect(start, `"${quote}" is in post ${post}`).toBeGreaterThanOrEqual(0)
  return { start, end: start + quote.length }
}
const brushSpan = (page: Page, post: number, word: string) => {
  const { start, end } = brushOffsets(post, word)
  return page.locator('.marked-text').nth(post - 1).locator(`span[data-start="${start}"][data-end="${end}"]`).filter({ hasText: word }).first()
}
// The quote from the first word to the last word of a run of words in one post.
const runOf = (post: number, first: string, last: string) => {
  const { start } = brushOffsets(post, first)
  const { end } = brushOffsets(post, last)
  return { start, end, quote: BRUSH_POSTS[post - 1].text.slice(start, end) }
}
const brushSummary = async () => (await marksOn(brushDraftId)).map((mark) => [mark.kind, mark.quote, mark.start, mark.end, mark.note])
const centre = async (locator: Locator) => {
  const found = await box(locator)
  return { x: found.x + found.width / 2, y: found.y + found.height / 2 }
}
type Point = { x: number; y: number }
// Points from `from` to `to`, a few pixels apart, as a finger sliding.
const slide = (from: Point, to: Point, step = 6): Point[] => {
  const count = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / step))
  return Array.from({ length: count + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / count, y: from.y + ((to.y - from.y) * i) / count }))
}
async function touchDown(page: Page, points: Point[]) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]] })
  for (const point of points.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] })
  return { lift: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }), cancel: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }) }
}
const touchStroke = async (page: Page, points: Point[]) => (await touchDown(page, points)).lift()
// A stroke from the middle of one word to the middle of another, in one post.
async function strokeWords(page: Page, post: number, from: string, to: string) {
  await touchStroke(page, slide(await centre(brushSpan(page, post, from)), await centre(brushSpan(page, post, to))))
}
const openBrush = async (browser: Browser, kind: string, options: OpenOptions = {}) => {
  await clearMarks(brushDraftId)
  const opened = await open(browser, 390, { id: brushDraftId, mode: 'mark', touch: true, kind, ...options })
  await writesFromAppOrigin(opened.context)
  await opened.page.getByRole('group', { name: 'Mark colour' }).waitFor()
  return opened
}
const scrollY = (page: Page) => page.evaluate(() => window.scrollY)

test('a sideways touch stroke over three words of a Hebrew post marks them as one mark, in both directions, and the page does not scroll', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'hebrew')
  try {
    const run = runOf(1, 'שלום', 'היום')
    const before = await scrollY(page)
    // The first word of a Hebrew line is at the right: this stroke goes to the left.
    expect((await centre(brushSpan(page, 1, 'שלום'))).x, 'Hebrew starts at the right').toBeGreaterThan((await centre(brushSpan(page, 1, 'היום'))).x)
    await strokeWords(page, 1, 'שלום', 'היום')
    await expect(page.locator('mark.mark--hebrew')).toHaveText(run.quote)
    await expect.poll(brushSummary).toEqual([['hebrew', run.quote, run.start, run.end, '']])
    expect(await scrollY(page), 'the page did not scroll').toBe(before)
    expect(await marksOn(brushDraftId), 'one mark').toHaveLength(1)

    // The same three words the other way, to the right: from the third word to the first.
    await clearMarks(brushDraftId)
    await page.reload()
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await expect(page.locator('mark')).toHaveCount(0)
    await strokeWords(page, 1, 'היום', 'שלום')
    await expect(page.locator('mark.mark--hebrew')).toHaveText(run.quote)
    await expect.poll(brushSummary).toEqual([['hebrew', run.quote, run.start, run.end, '']])
    expect(await scrollY(page)).toBe(before)
  } finally {
    await context.close()
  }
})

test('a touch stroke to the right over three words of an English post is one mark', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'voice')
  try {
    const run = runOf(4, 'helps', 'write')
    await page.locator('.marked-text').nth(3).scrollIntoViewIfNeeded()
    await strokeWords(page, 4, 'helps', 'write')
    await expect(page.locator('mark.mark--voice')).toHaveText(run.quote)
    await expect.poll(brushSummary).toEqual([['voice', run.quote, run.start, run.end, '']])
  } finally {
    await context.close()
  }
})

test('a touch stroke of 20 px inside one long word marks that word', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'shorter')
  try {
    await page.locator('.marked-text').nth(3).scrollIntoViewIfNeeded()
    const word = await box(brushSpan(page, 4, 'Internationalization'))
    expect(word.width, 'a word wide enough for a 20 px stroke').toBeGreaterThan(60)
    const from = { x: word.x + 10, y: word.y + word.height / 2 }
    await touchStroke(page, slide(from, { x: from.x + 20, y: from.y }, 4))
    const { start, end } = brushOffsets(4, 'Internationalization')
    await expect.poll(brushSummary).toEqual([['shorter', 'Internationalization', start, end, '']])
  } finally {
    await context.close()
  }
})

test('a tap on a word still makes a one-word mark, with the brush on', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'voice')
  try {
    await brushSpan(page, 1, 'היום').tap()
    const { start, end } = brushOffsets(1, 'היום')
    await expect.poll(brushSummary).toEqual([['voice', 'היום', start, end, '']])
  } finally {
    await context.close()
  }
})

test('a vertical touch swipe that starts on a word scrolls the page and saves no mark', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'hebrew')
  try {
    const before = await scrollY(page)
    expect(before).toBe(0)
    const word = await centre(brushSpan(page, 3, 'מקווה'))
    // Up from the third post's word, 150 px (the finger moves up, the page goes down).
    await touchStroke(page, slide(word, { x: word.x, y: Math.max(40, word.y - 150) }, 10))
    await expect.poll(() => scrollY(page), { message: 'the page scrolled' }).toBeGreaterThan(before)
    await expect(page.locator('mark')).toHaveCount(0)
    expect(await marksOn(brushDraftId)).toEqual([])
  } finally {
    await context.close()
  }
})

test('a touch that starts diagonally paints nothing and writes nothing', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'hebrew')
  try {
    const word = await centre(brushSpan(page, 1, 'שלום'))
    // 15 px sideways and 12 px down in the first 12 px or more: less than twice as far sideways as down.
    const held = await touchDown(page, slide(word, { x: word.x - 14, y: word.y + 12 }, 3))
    await expect(page.locator('mark')).toHaveCount(0)
    await held.lift()
    await page.waitForTimeout(600)
    await expect(page.locator('mark')).toHaveCount(0)
    expect(await marksOn(brushDraftId)).toEqual([])
  } finally {
    await context.close()
  }
})

test('a second stroke next to the first joins it: still one mark, longer', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'hebrew')
  try {
    const first = runOf(1, 'שלום', 'לכולם')
    await strokeWords(page, 1, 'שלום', 'לכולם')
    await expect.poll(brushSummary).toEqual([['hebrew', first.quote, first.start, first.end, '']])
    const id = (await marksOn(brushDraftId))[0].id
    const joined = runOf(1, 'שלום', 'אני')
    await strokeWords(page, 1, 'היום', 'אני')
    await expect(page.locator('mark.mark--hebrew')).toHaveText(joined.quote)
    await expect.poll(brushSummary).toEqual([['hebrew', joined.quote, joined.start, joined.end, '']])
    expect((await marksOn(brushDraftId))[0].id, 'the same mark grew').toBe(id)
    await page.getByRole('button', { name: 'Undo last mark' }).tap()
    await expect.poll(brushSummary).toEqual([['hebrew', first.quote, first.start, first.end, '']])
    expect((await marksOn(brushDraftId))[0].id).toBe(id)
  } finally {
    await context.close()
  }
})

test('a stroke that bridges two marks of the chosen kind makes one mark and clears the other', async ({ browser }) => {
  await clearMarks(brushDraftId)
  for (const word of ['שלום', 'היום']) {
    const made = await api.post(`/api/drafts/${brushDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'h1', ...brushOffsets(1, word), quote: word, kind: 'hebrew', note: '' } })
    expect(made.status(), await made.text()).toBe(201)
  }
  const { context, page } = await open(browser, 390, { id: brushDraftId, mode: 'mark', touch: true, kind: 'hebrew' })
  await writesFromAppOrigin(context)
  try {
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await expect(page.locator('mark.mark--hebrew')).toHaveCount(2)
    const original = await brushSummary()
    const run = runOf(1, 'שלום', 'היום')
    const middle = await box(brushSpan(page, 1, 'לכולם'))
    const from = { x: middle.x + 8, y: middle.y + middle.height / 2 }
    await touchStroke(page, slide(from, { x: from.x + 20, y: from.y }, 4))
    await expect(page.locator('mark.mark--hebrew')).toHaveCount(1)
    await expect(page.locator('mark.mark--hebrew')).toHaveText(run.quote)
    await expect.poll(brushSummary).toEqual([['hebrew', run.quote, run.start, run.end, '']])
    const undo = page.getByRole('button', { name: 'Undo last mark' })
    let resume!: () => void
    const delayed = new Promise<void>(resolve => { resume = resolve })
    await page.route(`**/api/drafts/${brushDraftId}/marks/*`, async route => {
      const response = await route.fetch({ headers: { ...route.request().headers(), origin: adminHeaders().origin } })
      expect(response.status()).toBe(200)
      await delayed
      await route.fulfill({ response })
    }, { times: 1 })
    try {
      await undo.tap()
      await expect.poll(brushSummary).toEqual(original)
      await brushSpan(page, 1, 'אני').tap()
      await expect(page.locator('mark.mark--hebrew')).toHaveText(run.quote)
      await brushSpan(page, 2, 'שרשורים').tap()
      await expect.poll(brushSummary).toHaveLength(3)
      await strokeWords(page, 1, 'היום', 'אני')
      await expect(page.locator('.marked-text').first().locator('mark')).toHaveText(run.quote)
    } finally {
      resume()
    }
    const extra = runOf(2, 'שרשורים', 'שרשורים')
    await expect.poll(brushSummary).toEqual([...original, ['hebrew', extra.quote, extra.start, extra.end, '']])
    await undo.tap()
    await expect.poll(brushSummary).toEqual(original)
    await expect(page.locator('mark.mark--hebrew')).toHaveCount(2)
    await brushSpan(page, 1, 'אני').tap()
    const grown = runOf(1, 'היום', 'אני')
    await expect.poll(brushSummary).toEqual([original[0], ['hebrew', grown.quote, grown.start, grown.end, '']])
    await expect(page.locator('mark.mark--hebrew')).toHaveText(['שלום', grown.quote])
  } finally {
    await context.close()
  }
})

test('a mouse drag at 1280 x 800 over three words is one mark', async ({ browser }) => {
  await clearMarks(brushDraftId)
  const { context, page } = await open(browser, 1280, { id: brushDraftId, mode: 'mark', kind: 'clearer' })
  await writesFromAppOrigin(context)
  try {
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    const run = runOf(1, 'שלום', 'היום')
    const from = await centre(brushSpan(page, 1, 'שלום'))
    const to = await centre(brushSpan(page, 1, 'היום'))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (const point of slide(from, to).slice(1)) await page.mouse.move(point.x, point.y)
    await page.mouse.up()
    await expect(page.locator('mark.mark--clearer')).toHaveText(run.quote)
    await expect.poll(brushSummary).toEqual([['clearer', run.quote, run.start, run.end, '']])
  } finally {
    await context.close()
  }
})

test('a mouse drag in My note opens the dialog with the stroke’s quote and keeps it open; Cancel leaves no mark and no paint', async ({ browser }) => {
  await clearMarks(brushDraftId)
  const { context, page } = await open(browser, 1280, { id: brushDraftId, mode: 'mark', kind: 'note' })
  await writesFromAppOrigin(context)
  try {
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    const run = runOf(1, 'שלום', 'היום')
    const from = await centre(brushSpan(page, 1, 'שלום'))
    const to = await centre(brushSpan(page, 1, 'היום'))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (const point of slide(from, to).slice(1)) await page.mouse.move(point.x, point.y)
    await page.mouse.up()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('blockquote')).toHaveText(run.quote)
    // The click that follows a drag lands on the view's root, not on the scrim: the dialog stays open.
    await page.waitForTimeout(500)
    await expect(dialog).toBeVisible()
    expect(await marksOn(brushDraftId), 'nothing is saved before Save').toEqual([])
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('mark')).toHaveCount(0)
    expect(await marksOn(brushDraftId)).toEqual([])
  } finally {
    await context.close()
  }
})

test('with the flag off the text keeps touch-action manipulation and a stroke marks nothing', async ({ browser }) => {
  await setNamedFlag('mark_brush', 'off')
  try {
    const { context, page } = await openBrush(browser, 'hebrew')
    try {
      expect(await page.locator('.marked-text').first().evaluate((el) => getComputedStyle(el).touchAction)).toBe('manipulation')
      await expect(page.getByText('Tap words: Fix the Hebrew')).toBeVisible()
      await expect(page.getByText(/Swipe/)).toHaveCount(0)
      await strokeWords(page, 1, 'שלום', 'היום')
      await page.waitForTimeout(600)
      expect(await marksOn(brushDraftId)).toEqual([])
    } finally {
      await context.close()
    }
  } finally {
    await setNamedFlag('mark_brush', 'on')
  }
})

const HINT_KINDS: [string, string][] = [['hebrew', 'Fix the Hebrew'], ['voice', 'Rephrase like me'], ['shorter', 'Make it shorter'], ['clearer', 'Make it clearer'], ['note', 'My note']]
for (const width of [390, 375, 320]) {
  test(`the hint fits one line at ${width} px with every colour, the text is 32 px from each edge and nothing scrolls sideways`, async ({ browser }) => {
    await clearMarks(brushDraftId)
    const { context, page } = await open(browser, width, { id: brushDraftId, mode: 'mark', touch: true })
    try {
      await page.getByRole('group', { name: 'Mark colour' }).waitFor()
      for (const [kind, label] of HINT_KINDS) {
        await page.locator('.ui-swatch__option').nth(HINT_KINDS.findIndex(([id]) => id === kind)).click()
        const hint = page.locator('.mark-toolbar__hint')
        await expect(hint).toHaveText(`Swipe or tap words: ${label}`)
        const lines = await hint.evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
        })
        expect(lines, `the hint is one line (${label})`).toBe(1)
      }
      expect(await noSidewaysScroll(page)).toBe(true)
      if (width === 390) {
        for (const text of await page.locator('.marked-text').all()) {
          const found = await box(text)
          expect(found.x, 'at least 32 px from the left edge').toBeGreaterThanOrEqual(32)
          expect(found.x + found.width, 'at least 32 px from the right edge').toBeLessThanOrEqual(390 - 32)
        }
      }
    } finally {
      await context.close()
    }
  })
}

test('the stroke’s preview is the saved look: pictures during a stroke, light and dark, right to left; a cancel saves nothing', async ({ browser }) => {
  for (const theme of ['light', 'dark'] as const) {
    const { context, page } = await openBrush(browser, 'hebrew', { theme })
    try {
      await page.evaluate(() => {
        document.documentElement.setAttribute('dir', 'rtl')
        document.documentElement.setAttribute('lang', 'he')
      })
      const held = await touchDown(page, slide(await centre(brushSpan(page, 1, 'שלום')), await centre(brushSpan(page, 1, 'היום'))))
      await expect(page.locator('mark[data-mark="preview"]')).toHaveText(runOf(1, 'שלום', 'היום').quote)
      await page.screenshot({ path: path.join(OUT, `brush-stroke-390-${theme}-rtl.png`) })
      await held.cancel()
      await expect(page.locator('mark')).toHaveCount(0)
      await page.waitForTimeout(600)
      expect(await marksOn(brushDraftId), 'a cancelled stroke writes nothing').toEqual([])
    } finally {
      await context.close()
    }
  }
})

// The page layout bug found in Task 2: a long quote in a marks list made the page wider than the phone (a `1fr` grid track never gets narrower than its
// content). The list row cuts a long quote with an ellipsis, so the page keeps the screen's width, in mark mode and in edit mode.
for (const width of [390, 320]) {
  for (const mode of ['mark', 'edit'] as const) {
    test(`a mark with a long quote does not widen the page at ${width} px, in ${mode} mode`, async ({ browser }) => {
      await clearMarks(brushDraftId)
      const quotes = [['שלום', 'רוצה', 'hebrew'], ['שלום', 'לכם', 'voice'], ['שלום', 'שבניתי', 'shorter']] // about 25, 34 and 55 characters
      for (const [first, last, kind] of quotes) {
        const start = brushOffsets(1, first).start
        const end = brushOffsets(1, last).end
        const made = await api.post(`/api/drafts/${brushDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'h1', start, end, quote: BRUSH_POSTS[0].text.slice(start, end), kind, note: '' } })
        expect(made.status(), await made.text()).toBe(201)
      }
      const longEnglish = brushOffsets(4, 'Internationalization')
      const english = await api.post(`/api/drafts/${brushDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'h4', start: longEnglish.start, end: longEnglish.start + 70, quote: BRUSH_POSTS[3].text.slice(longEnglish.start, longEnglish.start + 70), kind: 'clearer', note: '' } })
      expect(english.status(), await english.text()).toBe(201)
      const { context, page } = await open(browser, width, { id: brushDraftId, mode, touch: true })
      try {
        await page.locator('.post-marks__row').first().waitFor()
        await expect(page.locator('.post-marks__row')).toHaveCount(4)
        expect(await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])).toEqual([width, width])
        for (const row of await page.locator('.post-marks__row').all()) expect((await box(row)).x + (await box(row)).width, 'a row ends inside the screen').toBeLessThanOrEqual(width)
        if (mode === 'mark' && width === 390) await page.screenshot({ path: path.join(OUT, 'marks-long-quote-390.png') })
      } finally {
        await context.close()
      }
    })
  }
}

// The brush plan's Task 4: "Remove word" in the mark dialog, opened by a tap on a word, on the brush draft at 390 x 664.
const tapDialog = (page: Page) => page.getByRole('dialog', { name: 'Mark' })
const byStart = (rows: (string | number)[][]) => [...rows].sort((a, b) => Number(a[2]) - Number(b[2]))

test('Remove word: a stroke over four words, a tap on the third, "Remove word" makes two marks with the same colour and note; then the last word of the left one goes', async ({ browser }) => {
  const { context, page } = await openBrush(browser, 'voice')
  try {
    const run = runOf(1, 'שלום', 'אני')
    await strokeWords(page, 1, 'שלום', 'אני')
    await expect.poll(brushSummary).toEqual([['voice', run.quote, run.start, run.end, '']])
    await brushSpan(page, 1, 'היום').tap()
    const dialog = tapDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('blockquote strong')).toHaveText('היום')
    await dialog.getByLabel('Note', { exact: true }).fill('לפשט')
    await page.getByRole('button', { name: 'Remove word: היום' }).tap()
    await expect(page.getByText('Word removed')).toBeVisible()
    await expect(dialog).toHaveCount(0)
    const left = runOf(1, 'שלום', 'לכולם')
    const right = brushOffsets(1, 'אני')
    await expect.poll(async () => byStart(await brushSummary())).toEqual([
      ['voice', left.quote, left.start, left.end, 'לפשט'],
      ['voice', 'אני', right.start, right.end, 'לפשט']
    ])
    await expect(page.locator('mark.mark--voice')).toHaveCount(2)

    // The last word of the left part: the mark is one word shorter (a trim, one PATCH).
    await brushSpan(page, 1, 'לכולם').tap()
    await expect(dialog.locator('blockquote strong')).toHaveText('לכולם')
    await page.getByRole('button', { name: 'Remove word: לכולם' }).tap()
    await expect(dialog).toHaveCount(0)
    const first = brushOffsets(1, 'שלום')
    await expect.poll(async () => byStart(await brushSummary())).toEqual([
      ['voice', 'שלום', first.start, first.end, 'לפשט'],
      ['voice', 'אני', right.start, right.end, 'לפשט']
    ])
  } finally {
    await context.close()
  }
})

test('Remove word is not offered from a row of the marks list, or for a mark of one word', async ({ browser }) => {
  await clearMarks(brushDraftId)
  const run = runOf(1, 'שלום', 'היום')
  const made = await api.post(`/api/drafts/${brushDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'h1', start: run.start, end: run.end, quote: run.quote, kind: 'hebrew', note: '' } })
  expect(made.status(), await made.text()).toBe(201)
  const { context, page } = await open(browser, 390, { id: brushDraftId, mode: 'mark', touch: true, kind: 'hebrew' })
  await writesFromAppOrigin(context)
  try {
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await page.locator('.post-marks__row').first().tap()
    await expect(tapDialog(page)).toBeVisible()
    await expect(tapDialog(page).getByRole('button', { name: /^Remove word/ })).toHaveCount(0)
    await expect(tapDialog(page).locator('blockquote strong')).toHaveCount(0)
    await page.getByRole('button', { name: 'Cancel' }).tap()
    await brushSpan(page, 1, 'היום').tap()
    await expect(tapDialog(page).getByRole('button', { name: 'Remove word: היום' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).tap()
  } finally {
    await context.close()
  }
  await clearMarks(brushDraftId)
  const one = brushOffsets(1, 'לכולם')
  const single = await api.post(`/api/drafts/${brushDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'h1', ...one, quote: 'לכולם', kind: 'hebrew', note: '' } })
  expect(single.status(), await single.text()).toBe(201)
  const again = await open(browser, 390, { id: brushDraftId, mode: 'mark', touch: true, kind: 'hebrew' })
  try {
    await again.page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await brushSpan(again.page, 1, 'לכולם').tap()
    await expect(tapDialog(again.page)).toBeVisible()
    await expect(tapDialog(again.page).getByRole('button', { name: /^Remove word/ })).toHaveCount(0)
  } finally {
    await again.context.close()
  }
})

for (const theme of ['light', 'dark'] as const) {
  test(`the sheet with four actions and a two-line quote keeps every action on the screen at 390 x 664 and the quote whole, ${theme}`, async ({ browser }) => {
    await clearMarks(brushDraftId)
    const run = runOf(1, 'שלום', 'שבניתי')
    expect(run.quote.length, 'a long Hebrew mark').toBeGreaterThan(50)
    const made = await api.post(`/api/drafts/${brushDraftId}/marks`, { headers: adminHeaders(), data: { post_id: 'h1', start: run.start, end: run.end, quote: run.quote, kind: 'voice', note: '' } })
    expect(made.status(), await made.text()).toBe(201)
    const { context, page } = await open(browser, 390, { id: brushDraftId, mode: 'mark', touch: true, kind: 'voice', theme })
    await writesFromAppOrigin(context)
    try {
      await page.getByRole('group', { name: 'Mark colour' }).waitFor()
      await brushSpan(page, 1, 'לספר').tap()
      const dialog = tapDialog(page)
      await expect(dialog).toBeVisible()
      await standStill(dialog)
      const names = ['Remove mark', 'Remove word: לספר', 'Cancel', 'Save']
      const actions = dialog.locator('.ui-dialog__actions button')
      await expect(actions).toHaveCount(4)
      for (const name of names) {
        const found = await box(dialog.getByRole('button', { name }))
        expect(found.y, `${name} is on the screen`).toBeGreaterThanOrEqual(0)
        expect(found.y + found.height, `${name} ends inside the screen`).toBeLessThanOrEqual(664)
        expect(found.height, `${name} is a 44 px target`).toBeGreaterThanOrEqual(44)
      }
      const quote = dialog.locator('blockquote')
      // Exactly two lines: the quote is not squeezed by the capped sheet (its second line would lose its descenders).
      const quoteSize = await quote.evaluate((el) => ({ height: el.clientHeight, line: parseFloat(getComputedStyle(el).lineHeight) }))
      expect(quoteSize.height, 'the quote is exactly two lines high').toBe(2 * quoteSize.line)
      const bold = await box(dialog.locator('blockquote strong'))
      const quoteBox = await box(quote)
      expect(bold.y + bold.height, 'the bold word is inside the clipped quote').toBeLessThanOrEqual(quoteBox.y + quoteBox.height + 1)
      // The panel is capped at the screen's height (`max-block-size: 100dvh`), and its height without the cap is measured too: the sheet is full height and
      // may scroll by a few pixels (the plan's fallback, 3.7), which is only recorded.
      const panel = await dialog.evaluate((el) => {
        el.style.maxBlockSize = 'none'
        const natural = el.getBoundingClientRect().height
        el.style.maxBlockSize = ''
        el.scrollTop = 50
        const scrolled = el.scrollTop
        el.scrollTop = 0
        return { natural, scrolled }
      })
      const sheet = await box(dialog)
      const last = await box(dialog.getByRole('button', { name: 'Remove mark' }))
      test.info().annotations.push({ type: 'sheet', description: `${theme}: the sheet is ${sheet.height} px of 664; without the screen cap it would be ${panel.natural} px; it scrolls ${panel.scrolled} px; the last action ends at ${last.y + last.height} px` })
      console.log(`sheet ${theme}: ${sheet.height} px of 664 (uncapped ${panel.natural}), scrolls ${panel.scrolled} px, last action ends at ${last.y + last.height}`)
      expect(sheet.y).toBeGreaterThanOrEqual(0)
      await page.screenshot({ path: path.join(OUT, `mark-dialog-remove-word-390-${theme}.png`), animations: 'disabled' })
      // Remove word is a secondary button: a border, not the red text of Remove mark.
      await expect(dialog.getByRole('button', { name: 'Remove word: לספר' })).toHaveClass(/ui-button--secondary/)
    } finally {
      await context.close()
      await clearMarks(brushDraftId)
    }
  })
}

// The flag `slim_header` (#1022 Task 1): off is the header the tests above see; on, it is shorter in both modes at every phone width.
for (const width of [390, 320]) {
  test(`the slim header at ${width} px is shorter in both modes, keeps Edit on the screen and nothing scrolls sideways`, async ({ browser }) => {
    const heights = async (mode: 'mark' | 'edit') => {
      const { context, page } = await open(browser, width, { mode })
      try {
        const slim = (await page.locator('.ui-page-header__bar .ui-badge').count()) === 1
        if (mode === 'mark') {
          const back = await box(page.getByRole('button', { name: slim ? 'Edit' : 'Done' }))
          expect(back.x + back.width).toBeLessThanOrEqual(width)
        }
        expect(await noSidewaysScroll(page)).toBe(true)
        return { slim, height: (await box(page.locator('.ui-page-header'))).height }
      } finally {
        await context.close()
      }
    }
    const off = { mark: await heights('mark'), edit: await heights('edit') }
    await setNamedFlag('slim_header', 'on')
    try {
      const on = { mark: await heights('mark'), edit: await heights('edit') }
      expect([off.mark.slim, off.edit.slim, on.mark.slim, on.edit.slim]).toEqual([false, false, true, true])
      expect(off.mark.height - on.mark.height).toBeGreaterThanOrEqual(80)
      expect(off.edit.height - on.edit.height).toBeGreaterThanOrEqual(30)
    } finally {
      await setNamedFlag('slim_header', 'off')
    }
  })
}
