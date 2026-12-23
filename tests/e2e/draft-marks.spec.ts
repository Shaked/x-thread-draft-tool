// Mark mode on the draft screen and the mark counts of the draft list (docs/plans/draft-marks.md Tasks 4 to 8). Runs in the required `chromium` project against the local API and the built app.
// The flag `marks` is turned on for the admin audience in beforeAll with the admin's browser session (as the dev admin), and put back in afterAll;
// no other spec reads it. The page signs in with that admin session (a cookie: every dev admin is one account, and a token per run would fill its
// 20-token limit), so the account gets `marks: on`. A second, ordinary user has the flag off and gets no marks request.
// Task 5 (tap to mark, the mark dialog) runs on its own Hebrew draft at 390 x 664 with touch taps, and reads what the API holds after each tap.
// Task 6 (the marks list under each post, in both modes, and the word buttons of the dialog) runs on the same draft.
// Task 7 (mark selected text in edit mode) runs on drafts of its own, so the Hebrew draft keeps its text.
// Task 8 (mark counts in the draft list) opens the list `/` as the admin, with drafts of its own.
// The brush plan's Task 3 (docs/plans/draft-marks-brush.md) runs at the end of the file on a draft of its own with the flag `mark_brush` on (it is on for
// the whole file, so the Task 5 taps above also prove that taps still work with it), with real touch input through CDP, and one long-quote layout check.
// The brush plan's Task 4 ("Remove word" in the mark dialog) closes the file, on the same draft.

import AxeBuilder from '@axe-core/playwright'
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
const OUT = path.join('test-results', 'draft-marks')

// The flag is global to the local API: afterAll of one worker would turn it off under another worker's tests, so this file runs in one worker, in order.
test.describe.configure({ mode: 'serial' })

let api: APIRequestContext
let adminCookie = ''
let plainToken = ''
let draftId = ''
let plainDraftId = ''
let hebrewDraftId = ''
let brushDraftId = ''

const HEBREW_FIRST = 'GitHub הוא מקום טוב לשמור קוד, ואני כותב שם כל יום.'
const posts = [
  { id: 'p1', text: HEBREW_FIRST, images: [], embeddedTweet: null },
  { id: 'p2', text: 'This is an English post with (brackets), "quotes" and a link https://example.com/a?b=1.', images: [], embeddedTweet: null },
  { id: 'p3', text: 'פוסט שלישי בעברית.\nעם שורה חדשה בתוכו, כדי לבדוק גם שורות.', images: [], embeddedTweet: null },
  { id: 'p4', text: 'A fourth post so the page is longer than the screen. '.repeat(4), images: [], embeddedTweet: null }
]

// The Hebrew draft of Task 5: words to tap, with punctuation at their edges and a line break.
const HEBREW_POSTS = [
  { id: 'h1', text: 'שלום לכולם, היום אני רוצה לספר לכם על הכלי החדש שבניתי.', images: [], embeddedTweet: null },
  { id: 'h2', text: 'הוא עוזר לי לכתוב שרשורים בעברית\nולסמן מילים שצריך לתקן.', images: [], embeddedTweet: null },
  { id: 'h3', text: 'אני מקווה שתאהבו אותו כמו שאני אוהב אותו.', images: [], embeddedTweet: null }
]

// The brush draft of the plan's Task 3: the Hebrew posts, and an English one with a long word and three words in a row to stroke to the right.
const BRUSH_POSTS = [...HEBREW_POSTS, { id: 'h4', text: 'Internationalization helps me write threads in English and mark words that need a fix.', images: [], embeddedTweet: null }]

async function adminSession() {
  const session = await api.post('/api/dev/session', { data: { login: `marks-admin-${Date.now()}`, admin: true }, headers: { origin: APP_ORIGIN } })
  const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
  expect(cookie, 'admin session').toBeTruthy()
  return cookie!
}

async function setNamedFlag(name: 'marks' | 'mark_brush' | 'slim_header', value: 'on' | 'off') {
  const cookie = await adminSession()
  const set = await api.post('/api/admin/flags', { data: { name, value }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}`, 'x-xt-admin': '1' } })
  expect(set.ok(), `set the ${name} flag ${value}`).toBeTruthy()
}
const setFlag = (value: 'on' | 'off') => setNamedFlag('marks', value)

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  await setFlag('on')
  await setNamedFlag('mark_brush', 'on')
  adminCookie = await adminSession()
  plainToken = (await (await api.post('/api/dev/token', { data: { login: `marks-plain-${Date.now()}` } })).json()).token as string
  const make = async (headers: Record<string, string>, title: string) => {
    const created = await api.post('/api/drafts', { headers, data: { title, posts } })
    expect(created.ok(), await created.text()).toBeTruthy()
    return (await created.json()).draft.id as string
  }
  draftId = await make({ origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}` }, 'Marks check')
  plainDraftId = await make({ authorization: `Bearer ${plainToken}` }, 'Marks off')
  const hebrew = await api.post('/api/drafts', { headers: { origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}` }, data: { title: 'סימונים', posts: HEBREW_POSTS } })
  expect(hebrew.ok(), await hebrew.text()).toBeTruthy()
  hebrewDraftId = (await hebrew.json()).draft.id as string
  const brush = await api.post('/api/drafts', { headers: { origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}` }, data: { title: 'מכחול', posts: BRUSH_POSTS } })
  expect(brush.ok(), await brush.text()).toBeTruthy()
  brushDraftId = (await brush.json()).draft.id as string
  mkdirSync(OUT, { recursive: true })
})

test.afterAll(async () => {
  await setNamedFlag('mark_brush', 'off')
  await setFlag('off')
  await api.dispose()
})

type Opened = { context: BrowserContext; page: Page; marksRequests: string[] }
type OpenOptions = { plain?: boolean; id?: string; theme?: 'light' | 'dark'; mode?: 'mark' | 'edit'; height?: number; touch?: boolean; kind?: string }

async function open(browser: Browser, width: number, options: OpenOptions = {}): Promise<Opened> {
  const context = await browser.newContext({
    viewport: { width, height: options.height ?? (width < 768 ? 664 : 800) },
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
    colorScheme: options.theme ?? 'light',
    hasTouch: options.touch ?? false
  })
  if (options.plain) {
    const bearer = `Bearer ${plainToken}`
    await context.route(`${ORIGIN}/**`, (route) => {
      if (new URL(route.request().url()).pathname.startsWith('/api/')) return route.continue({ headers: { ...route.request().headers(), authorization: bearer } })
      return route.continue()
    })
  } else {
    await context.addCookies([{ name: 'xt_session', value: adminCookie, url: BASE }])
  }
  const page = await context.newPage()
  const marksRequests: string[] = []
  page.on('request', (request) => {
    if (/\/marks(\/|\?|$)/.test(new URL(request.url()).pathname)) marksRequests.push(`${request.method()} ${request.url()}`)
  })
  await page.addInitScript(([theme, mode, kind]) => {
    if (theme) localStorage.setItem('xt-theme', theme)
    if (mode) localStorage.setItem('xt-draft-mode', mode)
    if (kind) localStorage.setItem('xt-mark-kind', kind)
  }, [options.theme ?? null, options.mode ?? null, options.kind ?? null] as const)
  await page.goto(`${BASE}/draft/${options.id ?? draftId}`)
  await page.getByLabel('Draft title').waitFor()
  return { context, page, marksRequests }
}

const box = async (locator: Locator) => {
  const found = await locator.boundingBox()
  expect(found, 'element has a box').not.toBeNull()
  return found!
}
// The dialog's box once it stands still: the bottom sheet rises in (an animation), and a box read meanwhile can be a fraction of a pixel off.
const standStill = async (locator: Locator) => {
  await expect.poll(async () => {
    const before = await box(locator)
    await locator.page().waitForTimeout(100)
    const now = await box(locator)
    return now.y === before.y && now.height === before.height
  }).toBe(true)
}
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const enter = async (page: Page) => {
  await page.getByRole('button', { name: 'Mark words' }).click()
  await page.getByRole('group', { name: 'Mark colour' }).waitFor()
}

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
type ApiMark = { id: string; post_id: string; kind: string; start: number; end: number; quote: string; note: string }
const adminHeaders = () => ({ origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}` })
async function marksOn(id = hebrewDraftId): Promise<ApiMark[]> {
  const answer = await api.get(`/api/drafts/${id}/marks`, { headers: adminHeaders() })
  expect(answer.ok(), await answer.text()).toBeTruthy()
  return (await answer.json()).marks as ApiMark[]
}
async function clearMarks(id = hebrewDraftId) {
  const ids = (await marksOn(id)).map((mark) => mark.id)
  if (ids.length === 0) return
  const cleared = await api.post(`/api/drafts/${id}/marks/resolve`, { headers: adminHeaders(), data: { ids } })
  expect(cleared.ok(), await cleared.text()).toBeTruthy()
}
const offsetsOf = (post: number, quote: string) => {
  const start = HEBREW_POSTS[post - 1].text.indexOf(quote)
  expect(start, `"${quote}" is in post ${post}`).toBeGreaterThanOrEqual(0)
  return { start, end: start + quote.length }
}
async function addMark(post: number, quote: string, kind: string, note = '') {
  const made = await api.post(`/api/drafts/${hebrewDraftId}/marks`, { headers: adminHeaders(), data: { post_id: HEBREW_POSTS[post - 1].id, ...offsetsOf(post, quote), quote, kind, note } })
  expect(made.status(), await made.text()).toBe(201)
}
// The span of a word in post `post` (1-based): the one whose offsets cut that word out of the post text (a space span has the same offsets).
const wordSpan = (page: Page, post: number, word: string) => {
  const { start, end } = offsetsOf(post, word)
  return page.locator('.marked-text').nth(post - 1).locator(`span[data-start="${start}"][data-end="${end}"]`).filter({ hasText: word }).first()
}
const summary = async () => (await marksOn()).map((mark) => [mark.kind, mark.quote, mark.start, mark.end, mark.note])
// In the local setup the page is served on :4173 and proxied to the dev API on :8787, whose origin is the app origin, so the server's Origin
// check refuses a cookie write that carries :4173 (in production both are one origin). As in app-bar.spec.ts, writes are sent with the app
// origin from here; the server is untouched. Chromium ignores an Origin override on continue(), so the request is fetched and fulfilled.
async function writesFromAppOrigin(context: BrowserContext) {
  if (APP_ORIGIN === ORIGIN) return
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    if (['GET', 'HEAD'].includes(route.request().method())) return route.continue()
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    return route.fulfill({ response })
  })
}
const openHebrew = async (browser: Browser, kind: string, options: OpenOptions = {}) => {
  const opened = await open(browser, 390, { id: hebrewDraftId, mode: 'mark', touch: true, kind, ...options })
  await writesFromAppOrigin(opened.context)
  await opened.page.getByRole('group', { name: 'Mark colour' }).waitFor()
  return opened
}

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
    const run = runOf(1, 'שלום', 'היום')
    const middle = await box(brushSpan(page, 1, 'לכולם'))
    const from = { x: middle.x + 8, y: middle.y + middle.height / 2 }
    await touchStroke(page, slide(from, { x: from.x + 20, y: from.y }, 4))
    await expect(page.locator('mark.mark--hebrew')).toHaveCount(1)
    await expect(page.locator('mark.mark--hebrew')).toHaveText(run.quote)
    await expect.poll(brushSummary).toEqual([['hebrew', run.quote, run.start, run.end, '']])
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
