// Shared by draft-marks.spec.ts and mark-brush.spec.ts: the flags, the drafts, the signed-in pages and the marks API.
// The flags `marks` and `mark_brush` are turned on for the admin audience in beforeAll with the admin's browser session (as the dev admin), and put back in
// afterAll; no other spec reads them. The page signs in with that admin session (a cookie: every dev admin is one account, and a token per run would fill its
// 20-token limit), so the account gets `marks: on`. A second, ordinary user has the flag off and gets no marks request.

import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'

export const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
export const OUT = path.join('test-results', 'draft-marks')
// Playwright empties test-results when a run starts, so a run that was killed leaves no lock behind.
const LOCK = path.join('test-results', 'draft-marks.lock')

export let api: APIRequestContext
export let adminCookie = ''
let plainToken = ''
let draftId = ''
export let plainDraftId = ''
export let hebrewDraftId = ''
export let brushDraftId = ''

const HEBREW_FIRST = 'GitHub הוא מקום טוב לשמור קוד, ואני כותב שם כל יום.'
const posts = [
  { id: 'p1', text: HEBREW_FIRST, images: [], embeddedTweet: null },
  { id: 'p2', text: 'This is an English post with (brackets), "quotes" and a link https://example.com/a?b=1.', images: [], embeddedTweet: null },
  { id: 'p3', text: 'פוסט שלישי בעברית.\nעם שורה חדשה בתוכו, כדי לבדוק גם שורות.', images: [], embeddedTweet: null },
  { id: 'p4', text: 'A fourth post so the page is longer than the screen. '.repeat(4), images: [], embeddedTweet: null }
]

// The Hebrew draft of Task 5: words to tap, with punctuation at their edges and a line break.
export const HEBREW_POSTS = [
  { id: 'h1', text: 'שלום לכולם, היום אני רוצה לספר לכם על הכלי החדש שבניתי.', images: [], embeddedTweet: null },
  { id: 'h2', text: 'הוא עוזר לי לכתוב שרשורים בעברית\nולסמן מילים שצריך לתקן.', images: [], embeddedTweet: null },
  { id: 'h3', text: 'אני מקווה שתאהבו אותו כמו שאני אוהב אותו.', images: [], embeddedTweet: null }
]

// The brush draft of the plan's Task 3: the Hebrew posts, and an English one with a long word and three words in a row to stroke to the right.
export const BRUSH_POSTS = [...HEBREW_POSTS, { id: 'h4', text: 'Internationalization helps me write threads in English and mark words that need a fix.', images: [], embeddedTweet: null }]

async function adminSession() {
  const session = await api.post('/api/dev/session', { data: { login: `marks-admin-${Date.now()}`, admin: true }, headers: { origin: APP_ORIGIN } })
  const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
  expect(cookie, 'admin session').toBeTruthy()
  return cookie!
}

type FlagName = 'marks' | 'mark_brush' | 'mark_media' | 'mark_kinds' | 'slim_header'
export async function setNamedFlag(name: FlagName, value: 'on' | 'off') {
  const cookie = await adminSession()
  const set = await api.post('/api/admin/flags', { data: { name, value }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}`, 'x-xt-admin': '1' } })
  expect(set.ok(), `set the ${name} flag ${value}`).toBeTruthy()
}
export const setFlag = (value: 'on' | 'off') => setNamedFlag('marks', value)

// The flags are global to the local API, so each file that uses them runs in one worker, in order, and the files take turns: one that starts while
// another runs waits for it. In CI the ones of a shard share one worker, so none waits, and the long ones are in
// different shards, each with its own API (tests/e2e-shards.json, #576).
async function takeTurn() {
  mkdirSync('test-results', { recursive: true })
  const start = Date.now()
  let warned = false
  for (;;) {
    try {
      mkdirSync(LOCK)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (process.env.CI && !warned && Date.now() - start > 20_000) {
        console.log('\n::warning title=Slow E2E shard::A mark test file waited more than 20 s for another one in the same shard. Move one of them in tests/e2e-shards.json.')
        warned = true
      }
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
}

// `flags`: more flags a file needs on (mark-media.spec.ts: `mark_media`), turned on after `marks` and `mark_brush` and off before them.
export function useMarks(flags: FlagName[] = []) {
  test.describe.configure({ mode: 'serial' })
  let myTurn = false

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    await takeTurn()
    myTurn = true
    api = await playwrightRequest.newContext({ baseURL: BASE })
    await setFlag('on')
    await setNamedFlag('mark_brush', 'on')
    for (const flag of flags) await setNamedFlag(flag, 'on')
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
    if (!myTurn) return
    try {
      for (const flag of flags) await setNamedFlag(flag, 'off')
      await setNamedFlag('mark_brush', 'off')
      await setFlag('off')
      await api.dispose()
    } finally {
      rmSync(LOCK, { recursive: true, force: true })
    }
  })
}

type Opened = { context: BrowserContext; page: Page; marksRequests: string[] }
export type OpenOptions = { plain?: boolean; id?: string; theme?: 'light' | 'dark'; mode?: 'mark' | 'edit'; height?: number; touch?: boolean; kind?: string }

export async function open(browser: Browser, width: number, options: OpenOptions = {}): Promise<Opened> {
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

export const box = async (locator: Locator) => {
  const found = await locator.boundingBox()
  expect(found, 'element has a box').not.toBeNull()
  return found!
}
// The dialog's box once it stands still: the bottom sheet rises in (an animation), and a box read meanwhile can be a fraction of a pixel off.
export const standStill = async (locator: Locator) => {
  await expect.poll(async () => {
    const before = await box(locator)
    await locator.page().waitForTimeout(100)
    const now = await box(locator)
    return now.y === before.y && now.height === before.height
  }).toBe(true)
}
export const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
export const enter = async (page: Page) => {
  await page.getByRole('button', { name: 'Mark words' }).click()
  await page.getByRole('group', { name: 'Mark colour' }).waitFor()
}

// Task 5: tap to mark and the mark dialog, on the Hebrew draft at 390 x 664 with touch taps. Each test starts with no marks.
type ApiMark = { id: string; post_id: string; kind: string; start: number; end: number; quote: string; note: string }
export const adminHeaders = () => ({ origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}` })
export async function marksOn(id = hebrewDraftId): Promise<ApiMark[]> {
  const answer = await api.get(`/api/drafts/${id}/marks`, { headers: adminHeaders() })
  expect(answer.ok(), await answer.text()).toBeTruthy()
  return (await answer.json()).marks as ApiMark[]
}
export async function clearMarks(id = hebrewDraftId) {
  const ids = (await marksOn(id)).map((mark) => mark.id)
  if (ids.length === 0) return
  const cleared = await api.post(`/api/drafts/${id}/marks/resolve`, { headers: adminHeaders(), data: { ids } })
  expect(cleared.ok(), await cleared.text()).toBeTruthy()
}
export const offsetsOf = (post: number, quote: string) => {
  const start = HEBREW_POSTS[post - 1].text.indexOf(quote)
  expect(start, `"${quote}" is in post ${post}`).toBeGreaterThanOrEqual(0)
  return { start, end: start + quote.length }
}
export async function addMark(post: number, quote: string, kind: string, note = '') {
  const made = await api.post(`/api/drafts/${hebrewDraftId}/marks`, { headers: adminHeaders(), data: { post_id: HEBREW_POSTS[post - 1].id, ...offsetsOf(post, quote), quote, kind, note } })
  expect(made.status(), await made.text()).toBe(201)
}
// The span of a word in post `post` (1-based): the one whose offsets cut that word out of the post text (a space span has the same offsets).
export const wordSpan = (page: Page, post: number, word: string) => {
  const { start, end } = offsetsOf(post, word)
  return page.locator('.marked-text').nth(post - 1).locator(`span[data-start="${start}"][data-end="${end}"]`).filter({ hasText: word }).first()
}
export const summary = async () => (await marksOn()).map((mark) => [mark.kind, mark.quote, mark.start, mark.end, mark.note])
// In the local setup the page is served on :4173 and proxied to the dev API on :8787, whose origin is the app origin, so the server's Origin
// check refuses a cookie write that carries :4173 (in production both are one origin). As in app-bar.spec.ts, writes are sent with the app
// origin from here; the server is untouched. Chromium ignores an Origin override on continue(), so the request is fetched and fulfilled.
export async function writesFromAppOrigin(context: BrowserContext) {
  if (APP_ORIGIN === ORIGIN) return
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    if (['GET', 'HEAD'].includes(route.request().method())) return route.continue()
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    return route.fulfill({ response })
  })
}
export const openHebrew = async (browser: Browser, kind: string, options: OpenOptions = {}) => {
  const opened = await open(browser, 390, { id: hebrewDraftId, mode: 'mark', touch: true, kind, ...options })
  await writesFromAppOrigin(opened.context)
  await opened.page.getByRole('group', { name: 'Mark colour' }).waitFor()
  return opened
}
