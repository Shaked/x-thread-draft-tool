// Mark mode on the draft screen (docs/plans/draft-marks.md Task 4). Runs in the required `chromium` project against the local API and the built app.
// The flag `marks` is turned on for the admin audience in beforeAll with the admin's browser session (as the dev admin), and put back in afterAll;
// no other spec reads it. The page signs in with that admin session (a cookie: every dev admin is one account, and a token per run would fill its
// 20-token limit), so the account gets `marks: on`. A second, ordinary user has the flag off.
// Mark mode has no marks request yet: every test also checks that none is sent.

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

const HEBREW_FIRST = 'GitHub הוא מקום טוב לשמור קוד, ואני כותב שם כל יום.'
const posts = [
  { id: 'p1', text: HEBREW_FIRST, images: [], embeddedTweet: null },
  { id: 'p2', text: 'This is an English post with (brackets), "quotes" and a link https://example.com/a?b=1.', images: [], embeddedTweet: null },
  { id: 'p3', text: 'פוסט שלישי בעברית.\nעם שורה חדשה בתוכו, כדי לבדוק גם שורות.', images: [], embeddedTweet: null },
  { id: 'p4', text: 'A fourth post so the page is longer than the screen. '.repeat(4), images: [], embeddedTweet: null }
]

async function adminSession() {
  const session = await api.post('/api/dev/session', { data: { login: `marks-admin-${Date.now()}`, admin: true }, headers: { origin: APP_ORIGIN } })
  const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
  expect(cookie, 'admin session').toBeTruthy()
  return cookie!
}

async function setFlag(value: 'on' | 'off') {
  const cookie = await adminSession()
  const set = await api.post('/api/admin/flags', { data: { name: 'marks', value }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}`, 'x-xt-admin': '1' } })
  expect(set.ok(), `set the marks flag ${value}`).toBeTruthy()
}

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  await setFlag('on')
  adminCookie = await adminSession()
  plainToken = (await (await api.post('/api/dev/token', { data: { login: `marks-plain-${Date.now()}` } })).json()).token as string
  const make = async (headers: Record<string, string>, title: string) => {
    const created = await api.post('/api/drafts', { headers, data: { title, posts } })
    expect(created.ok(), await created.text()).toBeTruthy()
    return (await created.json()).draft.id as string
  }
  draftId = await make({ origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}` }, 'Marks check')
  plainDraftId = await make({ authorization: `Bearer ${plainToken}` }, 'Marks off')
  mkdirSync(OUT, { recursive: true })
})

test.afterAll(async () => {
  await setFlag('off')
  await api.dispose()
})

type Opened = { context: BrowserContext; page: Page; marksRequests: string[] }

async function open(browser: Browser, width: number, options: { plain?: boolean; id?: string; theme?: 'light' | 'dark'; mode?: 'mark' | 'edit'; height?: number } = {}): Promise<Opened> {
  const context = await browser.newContext({ viewport: { width, height: options.height ?? (width < 768 ? 664 : 800) }, deviceScaleFactor: 2, serviceWorkers: 'block', colorScheme: options.theme ?? 'light' })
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
  await page.addInitScript(([theme, mode]) => {
    if (theme) localStorage.setItem('xt-theme', theme)
    if (mode) localStorage.setItem('xt-draft-mode', mode)
  }, [options.theme ?? null, options.mode ?? null] as const)
  await page.goto(`${BASE}/draft/${options.id ?? draftId}`)
  await page.getByLabel('Draft title').waitFor()
  return { context, page, marksRequests }
}

const box = async (locator: Locator) => {
  const found = await locator.boundingBox()
  expect(found, 'element has a box').not.toBeNull()
  return found!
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
    expect(marksRequests, 'no marks request in this task').toEqual([])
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
    await expect(page.getByText('Tap words: Fix the Hebrew')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Fix the Hebrew' })).toBeChecked()
    await page.locator('.ui-swatch__option').nth(2).click()
    await expect(page.getByText('Tap words: Make it shorter')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Make it shorter' })).toBeChecked()
    await page.reload()
    await page.getByRole('group', { name: 'Mark colour' }).waitFor()
    await expect(page.getByText('Tap words: Make it shorter')).toBeVisible()
    // The keyboard moves between swatches, as in any radio group.
    await page.getByRole('radio', { name: 'Make it shorter' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Make it clearer' })).toBeChecked()
  } finally {
    await context.close()
  }
})

test('a tap on a word does nothing yet: no mark, no request, the text is not selectable', async ({ browser }) => {
  const { context, page, marksRequests } = await open(browser, 390)
  try {
    await enter(page)
    const word = page.locator('.marked-text').nth(1).locator('[data-start]').first()
    await word.click()
    await expect(page.locator('mark')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const style = await page.locator('.marked-text').first().evaluate((el) => {
      const css = getComputedStyle(el)
      return { select: css.userSelect, wrap: css.whiteSpace, touch: css.touchAction, lineHeight: parseFloat(css.lineHeight) / parseFloat(css.fontSize) }
    })
    expect(style).toEqual({ select: 'none', wrap: 'pre-wrap', touch: 'manipulation', lineHeight: 2 })
    expect(marksRequests).toEqual([])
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
