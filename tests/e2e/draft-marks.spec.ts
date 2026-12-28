// Mark mode on the draft screen and the mark counts of the draft list (docs/plans/draft-marks.md Tasks 4 to 8). Runs in the required `chromium` project against the local API and the built app.
// Flags, drafts and sign-in: draft-marks-kit.ts. The finger brush, "Remove word" and the slim header: mark-brush.spec.ts.
// Task 5 (tap to mark, the mark dialog) runs on its own Hebrew draft at 390 x 664 with touch taps, and reads what the API holds after each tap.
// Task 6 (the marks list under each post, in both modes, and the word buttons of the dialog) runs on the same draft.
// Task 7 (mark selected text in edit mode) runs on drafts of its own, so the Hebrew draft keeps its text.
// Task 8 (mark counts in the draft list) opens the list `/` as the admin, with drafts of its own.

import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import path from 'node:path'
import {
  addMark,
  adminCookie,
  adminHeaders,
  api,
  BASE,
  box,
  clearMarks,
  enter,
  HEBREW_POSTS,
  hebrewDraftId,
  marksOn,
  noSidewaysScroll,
  offsetsOf,
  open,
  openHebrew,
  OUT,
  plainDraftId,
  setFlag,
  standStill,
  summary,
  useMarks,
  wordSpan,
  writesFromAppOrigin
} from './draft-marks-kit'

useMarks()

test('enters mark mode with the button beside Lock, and Done leaves it; the mode is remembered per device', async ({ browser }) => {
  const { context, page, marksRequests } = await open(browser, 390)
  try {
    const mark = page.getByRole('button', { name: 'Mark words' })
    const lock = page.getByRole('button', { name: 'Lock this draft' })
    const markBox = await box(mark)
    const lockBox = await box(lock)
    expect(Math.abs(markBox.y - lockBox.y), 'one row').toBeLessThanOrEqual(2)
    expect(markBox.height, 'a 44 px target').toBeGreaterThanOrEqual(44)
    await expect(page.locator('textarea.post-textarea')).toHaveCount(4)

    await enter(page)
    await expect(page.locator('textarea')).toHaveCount(0)
    await expect(lock).toHaveCount(0)
    await expect(page.locator('.marked-text')).toHaveCount(4)
    expect(await page.evaluate(() => localStorage.getItem('xt-draft-mode'))).toBe('mark')

    await page.reload()
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await expect(page.locator('textarea')).toHaveCount(0)

    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.locator('textarea.post-textarea')).toHaveCount(4)
    expect(await page.evaluate(() => localStorage.getItem('xt-draft-mode'))).toBe('edit')
    // Entering and leaving mark mode writes no mark: the only marks requests are reads.
    expect(marksRequests.length, 'the marks are read').toBeGreaterThan(0)
    expect(marksRequests.filter((line) => !line.startsWith('GET ')), 'no mark is written').toEqual([])
  } finally {
    await context.close()
  }
})

test('review and undo leave the next post in place, then return to the same focused editor and selection', async ({ browser }) => {
  await clearMarks()
  const { context, page } = await open(browser, 390, { id: hebrewDraftId, touch: true, mode: 'edit', kind: 'hebrew' })
  await writesFromAppOrigin(context)
  try {
    const field = page.getByLabel('Post 1 text')
    await page.getByRole('button', { name: 'Focus post 1', exact: true }).tap()
    const node = await field.elementHandle()
    await field.focus()
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 6, 'backward'))
    await enter(page)
    const next = page.locator('.marked-text').nth(1)
    const top = (await box(next)).y
    const samePlace = async () => expect(Math.abs((await box(next)).y - top)).toBeLessThanOrEqual(1)
    await wordSpan(page, 1, 'היום').tap()
    await expect.poll(summary).toHaveLength(1)
    await samePlace()
    await page.getByRole('button', { name: 'Review 1 mark', exact: true }).tap()
    const review = page.getByRole('complementary', { name: 'Review marks' })
    await expect(review).toContainText('היום')
    await samePlace()
    await review.getByRole('button', { name: 'Back to thread' }).tap()
    await page.getByRole('button', { name: 'Undo last mark' }).tap()
    await expect.poll(summary).toEqual([])
    await samePlace()
    await page.getByRole('button', { name: 'Done', exact: true }).tap()
    await expect(field).toBeFocused()
    expect(await field.evaluate((el, previous) => el === previous, node)).toBe(true)
    expect(await field.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.selectionDirection])).toEqual([1, 6, 'backward'])
    await expect(page.getByLabel('Post 2 text')).toBeHidden()
  } finally {
    await context.close()
  }
})

test('the header with the toolbar and the bottom bar leave room to read at 390 x 664', async ({ browser }) => {
  const { context, page } = await open(browser, 390)
  try {
    await enter(page)
    // Scrolled a little, so the sticky header is at the top of the screen (at the very top of the page it has the page padding above it).
    await page.evaluate(() => window.scrollTo(0, 100))
    const header = await box(page.locator('.ui-page-header'))
    const bar = await box(page.locator('.app-bar'))
    expect(header.y).toBe(0)
    expect(header.height, 'header with the toolbar, about 255 px in the plan').toBeLessThanOrEqual(270)
    expect(bar.y + bar.height, 'the bottom bar ends at the screen bottom').toBeLessThanOrEqual(664)
    expect(bar.y - (header.y + header.height), 'room for text between the header and the bottom bar, about 350 px in the plan').toBeGreaterThanOrEqual(340)
    // The first post's first words are on the first screen.
    await page.evaluate(() => window.scrollTo(0, 0))
    const firstWord = await box(page.locator('.marked-text').first().locator('[data-start]').first())
    const top = await box(page.locator('.ui-page-header'))
    expect(firstWord.y).toBeGreaterThanOrEqual(top.y + top.height)
    expect(firstWord.y + firstWord.height).toBeLessThanOrEqual(bar.y)
  } finally {
    await context.close()
  }
})

for (const width of [390, 375, 320]) {
  test(`mark mode at ${width} px: the toolbar sticks with the header, 44 px swatches, nothing scrolls sideways`, async ({ browser }) => {
    const { context, page } = await open(browser, width)
    try {
      await enter(page)
      expect(await noSidewaysScroll(page), 'no sideways scroll').toBe(true)
      const swatches = page.locator('.ui-swatch__option')
      await expect(swatches).toHaveCount(5)
      let previousEnd = -1
      for (let i = 0; i < 5; i += 1) {
        const cell = await box(swatches.nth(i))
        expect(cell.width, `swatch ${i + 1} width`).toBeGreaterThanOrEqual(44)
        expect(cell.height, `swatch ${i + 1} height`).toBeGreaterThanOrEqual(44)
        if (i > 0) expect(Math.abs(cell.x - previousEnd), 'no gap between swatches').toBeLessThanOrEqual(1)
        previousEnd = cell.x + cell.width
      }
      const done = await box(page.getByRole('button', { name: 'Done' }))
      expect(done.height).toBeGreaterThanOrEqual(44)
      expect(done.x + done.width, 'Done is inside the screen').toBeLessThanOrEqual(width)
      expect(done.x, 'Done does not overlap the swatches').toBeGreaterThanOrEqual(previousEnd)
      // Sticks: after a scroll the header, with the toolbar, is still at the top.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      expect((await box(page.locator('.ui-page-header'))).y).toBe(0)
      await expect(page.getByRole('button', { name: 'Done' })).toBeInViewport()
    } finally {
      await context.close()
    }
  })
}

test('a swatch changes the hint line and is remembered on the device', async ({ browser }) => {
  const { context, page } = await open(browser, 390)
  try {
    await enter(page)
    await expect(page.getByText('Swipe or tap words: Fix the Hebrew')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Fix the Hebrew' })).toBeChecked()
    await page.locator('.ui-swatch__option').nth(2).click()
    await expect(page.getByText('Swipe or tap words: Make it shorter')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Make it shorter' })).toBeChecked()
    await page.reload()
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await expect(page.getByText('Swipe or tap words: Make it shorter')).toBeVisible()
    // The keyboard moves between swatches, as in any radio group.
    await page.getByRole('radio', { name: 'Make it shorter' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Make it clearer' })).toBeChecked()
  } finally {
    await context.close()
  }
})

test('the text in mark mode is not selectable, keeps its lines and has no tap delay', async ({ browser }) => {
  const { context, page } = await open(browser, 390)
  try {
    await enter(page)
    const style = await page.locator('.marked-text').first().evaluate((el) => {
      const css = getComputedStyle(el)
      return { select: css.userSelect, wrap: css.whiteSpace, touch: css.touchAction, lineHeight: parseFloat(css.lineHeight) / parseFloat(css.fontSize) }
    })
    // The flag mark_brush is on for this file: a sideways stroke belongs to the page, up and down and pinch-zoom still work (brush plan 3.2).
    expect(style).toEqual({ select: 'none', wrap: 'pre-wrap', touch: 'pan-y pinch-zoom', lineHeight: 2 })
  } finally {
    await context.close()
  }
})

test('a Hebrew post that starts with an English word has the same direction in both modes', async ({ browser }) => {
  const { context, page } = await open(browser, 390)
  try {
    const edit = await page.locator('textarea.post-textarea').first().evaluate((el) => ({ dir: el.getAttribute('dir'), direction: getComputedStyle(el).direction }))
    await enter(page)
    const marked = await page.locator('.marked-text').first().evaluate((el) => ({ dir: el.getAttribute('dir'), direction: getComputedStyle(el).direction }))
    expect(edit).toEqual({ dir: 'rtl', direction: 'rtl' })
    expect(marked).toEqual(edit)
    // The English post stays left to right in both.
    expect(await page.locator('.marked-text').nth(1).evaluate((el) => getComputedStyle(el).direction)).toBe('ltr')
    // The first word is still the English one, drawn at the start edge of the right-to-left line (the right side).
    const first = await box(page.locator('.marked-text').first().locator('[data-start]').first())
    const card = await box(page.locator('.marked-text').first())
    expect(first.x + first.width, 'the English word is at the right edge').toBeGreaterThan(card.x + card.width - 80)
  } finally {
    await context.close()
  }
})

test('words are separate tap targets with the offsets of the text', async ({ browser }) => {
  const { context, page } = await open(browser, 390)
  try {
    await enter(page)
    const words = await page.locator('.marked-text').nth(1).evaluate((p) => {
      const text = p.textContent ?? ''
      return [...p.querySelectorAll<HTMLElement>('[data-start]')].map((el) => [text.slice(Number(el.dataset.start), Number(el.dataset.end)), el.textContent])
    })
    // A span of a word holds its word, and may hold its edge punctuation too; a span of spaces has the offsets of the word before it.
    const ofWords = words.filter(([, shown]) => (shown ?? '').trim() !== '')
    expect(ofWords.every(([word, shown]) => (word ?? '').length > 0 && (shown ?? '').includes(word ?? ''))).toBe(true)
    expect(words.filter(([, shown]) => (shown ?? '').trim() === '').length).toBeGreaterThan(5)
    expect([...new Set(words.map(([word]) => word))]).toEqual(expect.arrayContaining(['This', 'brackets', 'quotes', 'https://example.com/a?b=1']))
    expect(ofWords.find(([, shown]) => shown === '(brackets),')?.[0], 'the brackets and the comma are outside the word').toBe('brackets')
  } finally {
    await context.close()
  }
})

test('shows nothing of marks when the flag is off for the account', async ({ browser }) => {
  const { context, page, marksRequests } = await open(browser, 390, { plain: true, id: plainDraftId, mode: 'mark' })
  try {
    await expect(page.locator('textarea.post-textarea')).toHaveCount(4)
    await expect(page.getByRole('button', { name: /Mark words/ })).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Mark colour' })).toHaveCount(0)
    expect(marksRequests).toEqual([])
  } finally {
    await context.close()
  }
})

test('the stored mark mode opens a draft straight into mark mode at 1280 px', async ({ browser }) => {
  const { context, page } = await open(browser, 1280, { mode: 'mark' })
  try {
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    expect(await noSidewaysScroll(page)).toBe(true)
    await expect(page.locator('textarea')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

for (const theme of ['light', 'dark'] as const) {
  test(`axe: mark mode has no serious or critical accessibility issue, ${theme}`, async ({ browser }) => {
    const { context, page } = await open(browser, 390, { theme, mode: 'mark' })
    try {
      await page.getByRole('group', { name: 'Mark colour' }).waitFor()
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
      expect(axe.passes.length, 'axe rules that passed').toBeGreaterThan(0)
      expect(serious).toEqual([])
    } finally {
      await context.close()
    }
  })
}

// Task 5: tap to mark and the mark dialog, on the Hebrew draft at 390 x 664 with touch taps. Each test starts with no marks.
test('a tap marks a word, and a tap on the next word grows the mark; the API holds what the screen shows', async ({ browser }) => {
  await clearMarks()
  const { context, page } = await openHebrew(browser, 'hebrew')
  try {
    const today = offsetsOf(1, 'היום')
    await wordSpan(page, 1, 'היום').tap()
    await expect(page.locator('mark.mark--hebrew')).toHaveText('היום')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(summary).toEqual([['hebrew', 'היום', today.start, today.end, '']])
    const { id } = (await marksOn())[0]

    await wordSpan(page, 1, 'אני').tap()
    await expect(page.locator('mark.mark--hebrew')).toHaveText('היום אני')
    await expect.poll(summary).toEqual([['hebrew', 'היום אני', today.start, offsetsOf(1, 'אני').end, '']])
    expect((await marksOn())[0].id, 'the same mark grew').toBe(id)

    // A word before the mark grows it too, and the comma between them goes with it.
    await wordSpan(page, 1, 'לכולם').tap()
    await expect(page.locator('mark.mark--hebrew')).toHaveText('לכולם, היום אני')
    await expect.poll(summary).toEqual([['hebrew', 'לכולם, היום אני', offsetsOf(1, 'לכולם').start, offsetsOf(1, 'אני').end, '']])

    // Another colour beside it makes a new mark, it does not grow this one.
    await page.locator('.ui-swatch__option').nth(2).tap()
    await wordSpan(page, 1, 'רוצה').tap()
    await expect(page.locator('mark.mark--shorter')).toHaveText('רוצה')
    await expect.poll(async () => (await marksOn()).length).toBe(2)
  } finally {
    await context.close()
  }
})

test('with My note a tap opens the note pop-up at once and saves nothing; Enter saves the mark with its note, Cancel leaves none', async ({ browser }) => {
  await clearMarks()
  const { context, page } = await openHebrew(browser, 'note')
  try {
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await wordSpan(page, 2, 'שרשורים').tap()
    await expect(dialog).toBeVisible()
    await expect(page.getByLabel('Note', { exact: true })).toBeFocused()
    await expect(dialog.locator('blockquote')).toHaveText('שרשורים')
    expect(await marksOn(), 'nothing is saved before Save').toEqual([])
    await page.getByRole('button', { name: 'Cancel' }).tap()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('mark')).toHaveCount(0)
    expect(await marksOn(), 'Cancel leaves no mark').toEqual([])

    await wordSpan(page, 2, 'שרשורים').tap()
    await expect(page.getByLabel('Note', { exact: true })).toBeFocused()
    await expect(page.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
    await page.getByLabel('Note', { exact: true }).fill('לכתוב את זה בלשון יחיד')
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('mark.mark--note')).toHaveText('שרשורים')
    const words = offsetsOf(2, 'שרשורים')
    expect(await summary()).toEqual([['note', 'שרשורים', words.start, words.end, 'לכתוב את זה בלשון יחיד']])

    // The next word grows the note mark, with no pop-up, across the line break too.
    await wordSpan(page, 2, 'בעברית').tap()
    await wordSpan(page, 2, 'ולסמן').tap()
    await expect(page.locator('mark.mark--note')).toHaveText('שרשורים בעברית\nולסמן')
    await expect(dialog).toHaveCount(0)
    await expect.poll(summary).toEqual([['note', 'שרשורים בעברית\nולסמן', words.start, offsetsOf(2, 'ולסמן').end, 'לכתוב את זה בלשון יחיד']])
  } finally {
    await context.close()
  }
})

test('a tap on a mark opens it with Save focused; Remove mark clears it', async ({ browser }) => {
  await clearMarks()
  await addMark(3, 'מקווה', 'clearer', 'לא ברור')
  const { context, page } = await openHebrew(browser, 'hebrew')
  try {
    await expect(page.locator('mark.mark--clearer')).toHaveText('מקווה')
    await wordSpan(page, 3, 'מקווה').tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save' })).toBeFocused()
    await expect(page.getByLabel('Note', { exact: true })).toHaveValue('לא ברור')
    await expect(page.getByRole('radio', { name: 'Make it clearer' }).last()).toBeChecked()
    await page.getByRole('button', { name: 'Remove mark' }).tap()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Mark removed')).toBeVisible()
    await expect(page.locator('mark')).toHaveCount(0)
    expect(await marksOn()).toEqual([])
  } finally {
    await context.close()
  }
})

test('a mark cleared elsewhere (by an AI app) disappears within 4 s', async ({ browser }) => {
  await clearMarks()
  await addMark(1, 'שלום', 'voice')
  const { context, page } = await openHebrew(browser, 'hebrew')
  try {
    await expect(page.locator('mark.mark--voice')).toHaveText('שלום')
    await clearMarks()
    // 4 s is the poll; the rest is for the request.
    await expect(page.locator('mark')).toHaveCount(0, { timeout: 5_000 })
  } finally {
    await context.close()
  }
})

test('a server failure puts the screen back and shows the toast', async ({ browser }) => {
  await clearMarks()
  const { context, page } = await openHebrew(browser, 'hebrew')
  try {
    const fail = (method: string) => page.route(/\/api\/drafts\/[^/]+\/marks(\/[^/]+)?$/, (route) =>
      route.request().method() === method ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }) : route.fallback())
    await fail('POST')
    await wordSpan(page, 1, 'הכלי').tap()
    await expect(page.getByText('Mark not saved. Check your connection.')).toBeVisible()
    await expect(page.locator('mark')).toHaveCount(0)
    expect(await marksOn()).toEqual([])
    await page.unrouteAll({ behavior: 'wait' })

    // A grow that fails goes back to the mark the server has.
    await wordSpan(page, 1, 'הכלי').tap()
    await expect.poll(async () => (await marksOn()).length).toBe(1)
    await fail('PATCH')
    await wordSpan(page, 1, 'החדש').tap()
    await expect(page.locator('mark.mark--hebrew')).toHaveText('הכלי החדש')
    await expect(page.locator('mark.mark--hebrew')).toHaveText('הכלי')
    expect(await summary()).toEqual([['hebrew', 'הכלי', offsetsOf(1, 'הכלי').start, offsetsOf(1, 'הכלי').end, '']])
  } finally {
    await context.close()
  }
})

test('pictures: a Hebrew draft with 3 marks, right to left, and the note pop-up', async ({ browser }) => {
  await clearMarks()
  await addMark(1, 'שלום לכולם', 'hebrew')
  await addMark(1, 'הכלי החדש', 'note', 'לכתוב את שם הכלי')
  await addMark(2, 'שרשורים', 'shorter')
  const marked = await openHebrew(browser, 'hebrew')
  try {
    const { page } = marked
    await expect(page.locator('mark')).toHaveCount(3)
    await page.screenshot({ path: path.join(OUT, 'marks-390.png') })
    await page.evaluate(() => {
      document.documentElement.setAttribute('dir', 'rtl')
      document.documentElement.setAttribute('lang', 'he')
    })
    expect(await noSidewaysScroll(page)).toBe(true)
    await page.screenshot({ path: path.join(OUT, 'marks-390-rtl.png') })
  } finally {
    await marked.context.close()
  }
  // The note pop-up of a saved mark, a bottom sheet with Save focused.
  const dialogShot = await openHebrew(browser, 'hebrew')
  try {
    const { page } = dialogShot
    await expect(page.locator('mark')).toHaveCount(3)
    await wordSpan(page, 1, 'הכלי').tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    await expect(page.getByLabel('Note', { exact: true })).toHaveValue('לכתוב את שם הכלי')
    // The sheet slides up: wait until it stands still.
    await expect.poll(async () => {
      const before = (await box(dialog)).y
      await page.waitForTimeout(100)
      return (await box(dialog)).y === before
    }).toBe(true)
    const sheet = await box(dialog)
    expect(sheet.y, 'the whole sheet is on the screen').toBeGreaterThanOrEqual(0)
    expect(sheet.y + sheet.height, 'the sheet ends at the screen bottom').toBeLessThanOrEqual(664 + 1)
    await page.screenshot({ path: path.join(OUT, 'mark-dialog-390.png'), animations: 'disabled' })
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), 'the dialog has no serious axe issue').toEqual([])
  } finally {
    await dialogShot.context.close()
    await clearMarks()
  }
})

// Task 6: the marks list under each post and the word buttons, on the Hebrew draft at 390 x 664.
const markRows = (page: Page, post: number) => page.locator('.post-box').nth(post - 1).locator('.post-marks__row')

test('edit mode lists a mark under its post; the row opens the dialog to change the note, and Remove clears it', async ({ browser }) => {
  await clearMarks()
  await addMark(1, 'הכלי החדש', 'voice')
  await addMark(3, 'מקווה', 'note', 'לכתוב בלשון רבים')
  const { context, page } = await open(browser, 390, { id: hebrewDraftId, mode: 'edit', touch: true })
  await writesFromAppOrigin(context)
  try {
    await expect(page.locator('textarea.post-textarea')).toHaveCount(3)
    const row = page.getByRole('button', { name: 'My voice, Rephrase like me: הכלי החדש' })
    await expect(row).toBeVisible()
    await expect(markRows(page, 1)).toHaveCount(1)
    await expect(markRows(page, 2)).toHaveCount(0)
    await expect(markRows(page, 3)).toHaveCount(1)
    await expect(markRows(page, 3).locator('.post-marks__note')).toHaveText('לכתוב בלשון רבים')
    const rowBox = await box(row)
    expect(rowBox.height, 'a 44 px row').toBeGreaterThanOrEqual(44)
    expect(rowBox.x + rowBox.width, 'the row fits the screen').toBeLessThanOrEqual(390)
    expect(await noSidewaysScroll(page), 'no sideways scroll').toBe(true)

    await row.tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save' })).toBeFocused()
    await page.getByLabel('Note', { exact: true }).fill('בלי המילה החדש')
    await page.getByRole('button', { name: 'Save' }).tap()
    await expect(dialog).toHaveCount(0)
    await expect(markRows(page, 1).locator('.post-marks__note')).toHaveText('בלי המילה החדש')
    expect((await summary()).find(([, quote]) => quote === 'הכלי החדש')).toEqual(['voice', 'הכלי החדש', offsetsOf(1, 'הכלי החדש').start, offsetsOf(1, 'הכלי החדש').end, 'בלי המילה החדש'])

    await markRows(page, 1).tap()
    await page.getByRole('button', { name: 'Remove mark' }).tap()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Mark removed')).toBeVisible()
    await expect(markRows(page, 1)).toHaveCount(0)
    expect((await marksOn()).map((mark) => mark.quote)).toEqual(['מקווה'])
  } finally {
    await context.close()
  }
})

test('the dialog’s word buttons grow a mark by one word and stop at the ends of the post', async ({ browser }) => {
  await clearMarks()
  await addMark(3, 'אני', 'shorter')
  const { context, page } = await openHebrew(browser, 'hebrew')
  try {
    // The marks list shows in mark mode too, under the post's text.
    await expect(page.locator('.mark-view__post').nth(2).locator('.post-marks__row')).toHaveCount(1)
    await wordSpan(page, 3, 'אני').tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    const before = page.getByRole('button', { name: 'Add word before' })
    const after = page.getByRole('button', { name: 'Add word after' })
    await expect(before).toHaveAttribute('aria-disabled', 'true')
    await expect(dialog.getByText('Start of the post')).toBeVisible()
    await standStill(dialog)
    expect((await box(after)).height, 'a 44 px button').toBeGreaterThanOrEqual(44)
    await after.tap()
    await after.tap()
    await expect(dialog.locator('blockquote')).toHaveText('אני מקווה שתאהבו')
    await page.getByRole('button', { name: 'Save' }).tap()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('mark.mark--shorter')).toHaveText('אני מקווה שתאהבו')
    const grown = offsetsOf(3, 'אני מקווה שתאהבו')
    expect(await summary()).toEqual([['shorter', 'אני מקווה שתאהבו', grown.start, grown.end, '']])

    // At the end of the post "Add word after" stops: a tap marks the last word, a second tap opens its mark.
    const lastWord = page.locator('.marked-text').nth(2).locator('[data-start]').last()
    await lastWord.tap()
    await expect.poll(async () => (await marksOn()).length).toBe(2)
    await lastWord.tap()
    await expect(dialog).toBeVisible()
    await expect(after).toHaveAttribute('aria-disabled', 'true')
    await expect(dialog.getByText('End of the post')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).tap()
    await expect(dialog).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('pictures: the marks list under the posts in edit mode, 390 x 664', async ({ browser }) => {
  await clearMarks()
  await addMark(1, 'שלום לכולם', 'hebrew')
  await addMark(1, 'הכלי החדש', 'note', 'לכתוב את שם הכלי')
  await addMark(2, 'שרשורים', 'shorter')
  const { context, page } = await open(browser, 390, { id: hebrewDraftId, mode: 'edit' })
  try {
    await expect(page.locator('.post-marks__row')).toHaveCount(3)
    // The first post's text and its marks list right under the sticky header.
    await page.evaluate(() => {
      const header = document.querySelector('.ui-page-header')?.getBoundingClientRect().height ?? 0
      const post = document.querySelector('.post-box')?.getBoundingClientRect().top ?? 0
      window.scrollTo(0, window.scrollY + post - header - 8)
    })
    await page.screenshot({ path: path.join(OUT, 'post-marks-390.png') })
  } finally {
    await context.close()
    await clearMarks()
  }
})

// The pictures of the screen: 390 x 664, light and dark, and right to left (the page root in Hebrew, as ui-shot does with --langs he).
for (const theme of ['light', 'dark'] as const) {
  test(`pictures: mark mode at 390 x 664, ${theme}`, async ({ browser }) => {
    const { context, page } = await open(browser, 390, { theme, mode: 'mark' })
    try {
      await page.getByRole('group', { name: 'Mark colour' }).waitFor()
      await page.screenshot({ path: path.join(OUT, `mark-mode-390-${theme}.png`) })
      await page.locator('.ui-swatch__option').nth(3).click()
      await page.screenshot({ path: path.join(OUT, `mark-mode-390-${theme}-clearer.png`) })
    } finally {
      await context.close()
    }
  })
}

test('pictures: mark mode at 390 x 664, right to left', async ({ browser }) => {
  const { context, page } = await open(browser, 390, { mode: 'mark' })
  try {
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await page.evaluate(() => {
      document.documentElement.setAttribute('dir', 'rtl')
      document.documentElement.setAttribute('lang', 'he')
    })
    expect(await noSidewaysScroll(page)).toBe(true)
    // The swatches start at the right edge, Done is at the left (the inline end).
    const first = await box(page.locator('.ui-swatch__option').first())
    const done = await box(page.getByRole('button', { name: 'Done' }))
    expect(first.x).toBeGreaterThan(done.x)
    await page.screenshot({ path: path.join(OUT, 'mark-mode-390-rtl.png') })
  } finally {
    await context.close()
  }
})

// Task 7: mark selected text in edit mode ("Mark text" under each post), on its own Hebrew draft at 390 x 664 with touch taps.
// The selection is made with setSelectionRange (a real finger selection is a phone check: WebKit and real phones are not run here).
async function makeDraft(title: string, list: typeof HEBREW_POSTS, extra: Record<string, unknown> = {}) {
  const made = await api.post('/api/drafts', { headers: adminHeaders(), data: { title, posts: list, ...extra } })
  expect(made.ok(), await made.text()).toBeTruthy()
  return (await made.json()).draft.id as string
}
const selectIn = (page: Page, post: number, start: number, end: number) =>
  page.locator('textarea.post-textarea').nth(post - 1).evaluate((el: HTMLTextAreaElement, [a, b]) => {
    el.focus()
    el.setSelectionRange(a, b)
  }, [start, end] as const)
const markText = (page: Page, post: number) => page.getByRole('button', { name: `Mark text in post ${post}` })

test('edit mode: type, select part of the text, tap Mark text; the note pop-up opens and Enter saves the exact characters', async ({ browser }) => {
  const id = await makeDraft('סימון טקסט', HEBREW_POSTS)
  const { context, page } = await open(browser, 390, { id, mode: 'edit', touch: true })
  await writesFromAppOrigin(context)
  try {
    const textarea = page.locator('textarea.post-textarea').nth(1)
    // Typed text that is not saved yet: Save waits for the editor's save, so the server checks the quote against it.
    await textarea.click()
    await textarea.press('End')
    await page.keyboard.type(' והמשך מוקלד')
    const text = `${HEBREW_POSTS[1].text} והמשך מוקלד`
    await expect(textarea).toHaveValue(text)
    // A space (trimmed), a typed word and part of the next one: the characters, not whole words.
    const start = text.indexOf(' והמשך')
    const end = text.indexOf('מוקלד') + 3
    await selectIn(page, 2, start, end)
    const button = markText(page, 2)
    expect((await box(button)).height, 'a 44 px target').toBeGreaterThanOrEqual(44)
    await button.tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('blockquote')).toHaveText(text.slice(start + 1, end))
    await expect(page.getByLabel('Note', { exact: true })).toBeFocused()
    await expect(page.getByRole('radio', { name: 'My note' }).last()).toBeChecked()
    expect(await marksOn(id), 'nothing is saved before Save').toEqual([])
    await page.getByLabel('Note', { exact: true }).fill('לכתוב את זה אחרת')
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect.poll(async () => (await marksOn(id)).map((mark) => [mark.post_id, mark.kind, mark.start, mark.end, mark.quote, mark.note])).toEqual([
      ['h2', 'note', start + 1, end, text.slice(start + 1, end), 'לכתוב את זה אחרת']
    ])
    // The typed text was saved first.
    const saved = await api.get(`/api/drafts/${id}`, { headers: adminHeaders() })
    expect((await saved.json()).draft.posts[1].text).toBe(text)
    // The mark is listed under its post.
    await expect(markRows(page, 2)).toHaveCount(1)
    await expect(markRows(page, 2).locator('.post-marks__note')).toHaveText('לכתוב את זה אחרת')
  } finally {
    await context.close()
  }
})

test('edit mode: Mark text with nothing selected says so; Cancel saves nothing; a changed post says to select again', async ({ browser }) => {
  const id = await makeDraft('סימון טקסט 2', HEBREW_POSTS)
  const { context, page } = await open(browser, 390, { id, mode: 'edit', touch: true })
  await writesFromAppOrigin(context)
  try {
    await selectIn(page, 1, 3, 3)
    await markText(page, 1).tap()
    await expect(page.getByText('Select text in the post first.')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await selectIn(page, 1, 0, 4)
    await markText(page, 1).tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog.locator('blockquote')).toHaveText('שלום')
    await page.getByRole('button', { name: 'Cancel' }).tap()
    await expect(dialog).toHaveCount(0)
    expect(await marksOn(id), 'Cancel leaves no mark').toEqual([])

    // The server says the text at those offsets changed (409 stale_text): the toast asks for a new selection.
    await page.route(/\/api\/drafts\/[^/]+\/marks$/, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'The post text changed. Save, then mark again.', code: 'stale_text' }) })
        : route.fallback())
    await selectIn(page, 1, 0, 4)
    await markText(page, 1).tap()
    await page.getByLabel('Note', { exact: true }).fill('הערה')
    await page.keyboard.press('Enter')
    await expect(page.getByText('The post changed. Select the text again.')).toBeVisible()
    expect(await marksOn(id)).toEqual([])
  } finally {
    await context.close()
  }
})

for (const width of [320, 390]) {
  test(`edit mode at ${width} px: the post toolbar with Mark text and a post over the limit wraps, nothing scrolls sideways`, async ({ browser }) => {
    const long = [{ id: 'l1', text: 'מילה '.repeat(60), images: [], embeddedTweet: null }]
    const id = await makeDraft('ארוך', long, { allow_long: true })
    const { context, page } = await open(browser, width, { id, mode: 'edit' })
    try {
      await expect(page.locator('.char-counter.over-limit')).toBeVisible()
      const button = markText(page, 1)
      await expect(button).toBeVisible()
      expect(await noSidewaysScroll(page), 'no sideways scroll').toBe(true)
      const toolbar = await box(page.locator('.post-toolbar').first())
      const counter = await box(page.locator('.char-counter').first())
      const mark = await box(button)
      for (const part of [mark, counter]) expect(part.x + part.width, 'inside the toolbar').toBeLessThanOrEqual(toolbar.x + toolbar.width + 1)
      expect(mark.height).toBeGreaterThanOrEqual(44)
      await page.locator('.post-toolbar').first().evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: path.join(OUT, `mark-text-toolbar-${width}.png`) })
    } finally {
      await context.close()
    }
  })
}

test('pictures: Mark text in edit mode opens the note pop-up on the selected words, 390 x 664', async ({ browser }) => {
  const id = await makeDraft('סימון טקסט 3', HEBREW_POSTS)
  const { context, page } = await open(browser, 390, { id, mode: 'edit', touch: true })
  try {
    const text = HEBREW_POSTS[0].text
    const start = text.indexOf('הכלי החדש')
    await selectIn(page, 1, start, start + 'הכלי החדש'.length)
    // The selected words with "Mark text" under the post, then the pop-up it opens.
    await page.evaluate(() => {
      const header = document.querySelector('.ui-page-header')?.getBoundingClientRect().height ?? 0
      const post = document.querySelector('.post-box')?.getBoundingClientRect().top ?? 0
      window.scrollTo(0, window.scrollY + post - header - 8)
    })
    await expect(markText(page, 1)).toBeInViewport()
    await page.screenshot({ path: path.join(OUT, 'mark-text-selection-390.png') })
    await markText(page, 1).tap()
    const dialog = page.getByRole('dialog', { name: 'Mark' })
    await expect(dialog).toBeVisible()
    await page.getByLabel('Note', { exact: true }).fill('לכתוב את שם הכלי')
    await expect.poll(async () => {
      const before = (await box(dialog)).y
      await page.waitForTimeout(100)
      return (await box(dialog)).y === before
    }).toBe(true)
    await page.screenshot({ path: path.join(OUT, 'mark-text-dialog-390.png'), animations: 'disabled' })
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), 'no serious axe issue').toEqual([])
  } finally {
    await context.close()
  }
})

// Task 8: the draft list shows how many open marks each draft has, as a badge beside the title.
async function markWord(id: string, post: { id: string; text: string }, quote: string, kind: string, note = '') {
  const start = post.text.indexOf(quote)
  expect(start, `"${quote}" is in the post`).toBeGreaterThanOrEqual(0)
  const made = await api.post(`/api/drafts/${id}/marks`, { headers: adminHeaders(), data: { post_id: post.id, start, end: start + quote.length, quote, kind, note } })
  expect(made.status(), await made.text()).toBe(201)
}
async function openList(browser: Browser, width: number) {
  const context = await browser.newContext({ viewport: { width, height: 664 }, deviceScaleFactor: 2, serviceWorkers: 'block', colorScheme: 'light' })
  await context.addCookies([{ name: 'xt_session', value: adminCookie, url: BASE }])
  const page = await context.newPage()
  await page.goto(`${BASE}/`)
  await page.getByRole('tab', { name: /^Drafts/ }).waitFor()
  return { context, page }
}
// The newest row of a title (the dev admin is one account, so a title from an earlier run can be further down the list).
const listRow = (page: Page, title: string) => page.locator('li.ui-list-item').filter({ has: page.getByRole('link', { name: title, exact: true }) }).first()

test('the draft list shows "<n> marks" on a draft with marks, "1 mark" for one, nothing for none, and nothing with the flag off', async ({ browser }) => {
  const [first, second, third] = HEBREW_POSTS
  await makeDraft('Coffee notes', HEBREW_POSTS)
  const one = await makeDraft('One small fix', HEBREW_POSTS)
  await markWord(one, second, 'שרשורים', 'shorter')
  const three = await makeDraft('Launch week thread', HEBREW_POSTS)
  await markWord(three, first, 'שלום', 'hebrew')
  await markWord(three, first, 'הכלי', 'voice')
  await markWord(three, third, 'מקווה', 'note', 'להגיד את זה בפשטות')
  for (const width of [390, 320]) {
    const { context, page } = await openList(browser, width)
    try {
      const launch = listRow(page, 'Launch week thread')
      const badge = launch.locator('.ui-badge')
      await expect(badge).toHaveText('3 marks')
      await expect(listRow(page, 'One small fix').locator('.ui-badge')).toHaveText('1 mark')
      await expect(listRow(page, 'Coffee notes').locator('.ui-badge')).toHaveCount(0)
      // The badge sits beside the title, outside the row link: the link is still named by the title alone.
      await expect(launch.getByRole('link', { name: 'Launch week thread', exact: true })).not.toContainText('marks')
      const title = await box(launch.locator('.ui-list-item__title'))
      const shown = await box(badge)
      expect(Math.abs(shown.y + shown.height / 2 - (title.y + title.height / 2)), 'the badge is on the title line').toBeLessThanOrEqual(12)
      expect(await noSidewaysScroll(page), `no sideways scroll at ${width} px`).toBe(true)
      if (width === 390) {
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
        expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), 'no serious axe issue').toEqual([])
        await page.screenshot({ path: path.join(OUT, 'draft-list-marks-390.png') })
      }
    } finally {
      await context.close()
    }
  }
  // A cleared mark is no longer counted.
  const marks = await marksOn(three)
  const cleared = await api.post(`/api/drafts/${three}/marks/resolve`, { headers: adminHeaders(), data: { ids: [marks[0].id] } })
  expect(cleared.ok(), await cleared.text()).toBeTruthy()
  const again = await openList(browser, 390)
  try {
    await expect(listRow(again.page, 'Launch week thread').locator('.ui-badge')).toHaveText('2 marks')
    // With the flag off the list has no count, so no row shows a badge for marks.
    await setFlag('off')
    await again.page.reload()
    await listRow(again.page, 'Launch week thread').waitFor()
    await expect(again.page.locator('li.ui-list-item .ui-badge').filter({ hasText: /^\d+ marks?$/ })).toHaveCount(0)
  } finally {
    await setFlag('on')
    await again.context.close()
  }
})
