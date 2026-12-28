// A file of the app that fails to load after a deploy (#551). Runs in the required `chromium` project against the
// local API and the built app (playwright.config.ts); no person is needed.
// A file of the build before a deploy is gone from the host (index.html is the worst answer it can give), so the
// browser's import fails. These tests answer that file with index.html the same way and expect the page to open by
// itself, with nothing to press. The admin signs in with a real browser session; the admin pages read the real local API.

import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
const SIZES = [
  { name: '390', width: 390, height: 844 },
  { name: '1280', width: 1280, height: 800 }
]

// A deploy removes both the script and the stylesheet of a lazy part. The main bundle loads the stylesheet first, so its
// failure ("Unable to preload CSS") comes before the import's. The Rare UI parts share the `cn-*.css` stylesheet.
const ADMIN_FILES = /\/assets\/AdminLayout-[^/]+\.(js|css)$/
const RARE_FILES = /\/assets\/(ThemeSelector|cn)-[^/]+\.(js|css)$/

let api: APIRequestContext
let adminCookie = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const session = await api.post('/api/dev/session', { data: { login: `load-failure-${Date.now()}`, admin: true } })
  adminCookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1] ?? ''
  expect(adminCookie).toBeTruthy()
})

test.afterAll(async () => {
  await api.dispose()
})

// The admin's browser. `missing` names the built file (a regular expression on its path) that answers index.html.
async function openAsAdmin(browser: Browser, size: { width: number; height: number }, missing: RegExp, serviceWorkers: 'allow' | 'block' = 'block') {
  const context = await browser.newContext({ viewport: size, serviceWorkers })
  await context.addCookies([{ name: 'xt_session', value: adminCookie, url: BASE }])
  // Writes are checked against the app origin; reads go to the real API untouched.
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    return route.fulfill({ response })
  })
  let answered = 0
  await context.route(missing, async (route) => {
    answered += 1
    const html = await (await api.get('/')).text()
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html })
  })
  const page = await context.newPage()
  return { context, page, answered: () => answered }
}

async function openMenu(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await expect(page.locator('#app-menu')).toBeVisible()
}

async function waitForAdminRecovery(page: Page) {
  await page.waitForFunction(() => document.getElementById('start-status') !== null)
  const status = page.locator('#start-status')
  await expect(status).toBeVisible()
  await expect(status).toHaveText('Opening the app…')
}

// Sentry X-THREAD-DRAFT-TOOL-7: the phone opened its saved copy of the app three minutes after a deploy. The saved copy did not hold
// the admin file and the host no longer had it, so the page had to load again. Nothing opened the admin pages before the deploy here.
test('the admin area opens from the saved copy of the app after a deploy, without loading the page again', async ({ browser }) => {
  const { context, page } = await openAsAdmin(browser, SIZES[0], /\/never\//, 'allow')
  try {
    await page.goto(`${BASE}/`)
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
    // The deploy: the host has no file of this build any more.
    await context.route(/\/assets\//, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'gone' }))
    await page.reload()
    await openMenu(page)
    await page.evaluate(() => { (window as unknown as { stayed: boolean }).stayed = true })
    await page.locator('#app-menu').getByRole('link', { name: /^Admin/ }).first().click()
    await expect(page.getByRole('heading', { name: 'Statistics', level: 2 })).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed), 'the page did not load again').toBe(true)
    expect(await page.evaluate(() => sessionStorage.getItem('xt-start-failed'))).toBeNull()
  } finally {
    await context.close()
  }
})

for (const size of SIZES) {
  test(`admin area at ${size.name} px: a missing admin file opens the admin by itself once the new one is there`, async ({ browser }) => {
    const { context, page, answered } = await openAsAdmin(browser, size, ADMIN_FILES)
    try {
      await page.goto(`${BASE}/`)
      await expect(page.getByRole('heading', { name: 'Your threads', level: 1 })).toBeVisible()
      await openMenu(page)
      await page.locator('#app-menu').getByRole('link', { name: /^Admin/ }).first().click()

      await waitForAdminRecovery(page)
      await expect(page.getByRole('alert')).toHaveCount(0)
      expect(answered(), 'the admin file was asked for and answered with index.html').toBeGreaterThan(0)

      await context.unroute(ADMIN_FILES)
      await expect(page.getByRole('navigation', { name: 'Admin pages' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Statistics', level: 2 })).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test(`admin area at ${size.name} px: Back from an admin page that did not load calls the reload off`, async ({ browser }) => {
    const { context, page } = await openAsAdmin(browser, size, ADMIN_FILES)
    try {
      await page.goto(`${BASE}/`)
      await openMenu(page)
      await page.locator('#app-menu').getByRole('link', { name: /^Admin/ }).first().click()
      await waitForAdminRecovery(page)
      await page.evaluate(() => { (window as unknown as { stayed: boolean }).stayed = true })
      await page.goBack()
      await expect(page.getByRole('heading', { name: 'Your threads', level: 1 })).toBeVisible()
      await expect(page.locator('#start-status')).toHaveCount(0)
      await page.waitForTimeout(2500)
      expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true)
    } finally {
      await context.close()
    }
  })

  test(`menu at ${size.name} px: a missing Rare UI theme selector file shows the plain theme choice`, async ({ browser }) => {
    const { context, page, answered } = await openAsAdmin(browser, size, RARE_FILES)
    try {
      // The account gets the Rare UI components (the server says so in /api/auth/me, #956). Only this answer is changed,
      // so this test does not change the flags that other tests read.
      await context.route(`${ORIGIN}/api/auth/me`, async (route) => {
        const response = await route.fetch()
        const body = await response.json()
        if (body.user) body.user.flags = { ...body.user.flags, components: 'rare' }
        return route.fulfill({ response, json: body })
      })
      await page.goto(`${BASE}/`)
      await expect(page.getByRole('heading', { name: 'Your threads', level: 1 })).toBeVisible()
      await openMenu(page)
      const menu = page.locator('#app-menu')
      // The plain choice: three radios (styled labels; the inputs are visually hidden), and no Rare UI element.
      await expect(menu.getByRole('radio')).toHaveCount(3)
      await expect(menu.getByText('Match device', { exact: true })).toBeVisible()
      await expect(menu.locator('[class*="ui-rare-"]')).toHaveCount(0)
      await expect(menu.getByRole('link', { name: 'API tokens' })).toBeVisible()
      expect(answered(), 'the Rare UI file was asked for and answered with index.html').toBeGreaterThan(0)
    } finally {
      await context.close()
    }
  })
}

// An error the app does not catch, or a main script that does not start: the page loads again by itself until it opens (xtRecover,
// index.html). It never asks the person to reload.
const MAIN_FILE = /\/assets\/index-[^/]+\.js$/
const DRAFTS = /\/api\/drafts\?/

// Fails the first `times` requests for the main file: `body` is the page (a file that is gone) or a script that throws.
async function failMainFile(browser: Browser, size: { width: number; height: number }, times: number, contentType: string, body: string) {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block' })
  let asked = 0
  await context.route(MAIN_FILE, (route) => {
    asked += 1
    return asked > times ? route.continue() : route.fulfill({ status: 200, contentType, body })
  })
  const page = await context.newPage()
  return { context, page, asked: () => asked }
}
const PAGE = ['text/html; charset=utf-8', '<!doctype html><html></html>'] as const
const THROWS = ['text/javascript; charset=utf-8', "throw new Error('does not start');"] as const

test.describe('the app opens by itself', () => {
  test.beforeAll(async () => {
    // One draft of the admin, so the drafts list has a row to draw. Through the browser session, as admin-area does.
    const draft = await api.post('/api/drafts', {
      headers: { cookie: `xt_session=${adminCookie}`, origin: APP_ORIGIN },
      data: { title: 'Render error check', posts: [{ id: 'p1', text: 'One post.', images: [], embeddedTweet: null }] }
    })
    expect(draft.ok()).toBeTruthy()
  })

  for (const size of SIZES) {
    test(`after a render error at ${size.name} px`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: size, serviceWorkers: 'block' })
      await context.addCookies([{ name: 'xt_session', value: adminCookie, url: BASE }])
      let broken = 0
      // The drafts list gets a title of the wrong type (an object): React cannot draw it, so the app throws while it renders.
      await context.route(DRAFTS, async (route) => {
        const response = await route.fetch()
        const body = await response.json()
        for (const draft of body.drafts) draft.title = { not: 'text' }
        broken += 1
        return route.fulfill({ response, json: body })
      })
      const page = await context.newPage()
      try {
        await page.goto(`${BASE}/`)
        await expect(page.locator('#start-status')).toHaveText('Opening the app…')
        await expect(page.getByRole('alert')).toHaveCount(0)
        expect(broken, 'the drafts list was answered with the bad title').toBeGreaterThan(0)
        await context.unroute(DRAFTS)
        await expect(page.getByRole('heading', { name: 'Your threads', level: 1 })).toBeVisible()
      } finally {
        await context.close()
      }
    })

    for (const [name, times, answer] of [
      ['one failed load of the main file', 1, PAGE],
      ['three failed loads of the main file in a row', 3, PAGE],
      ['a main file that throws before the first screen', 1, THROWS]
    ] as const) {
      test(`after ${name} at ${size.name} px`, async ({ browser }) => {
        const { context, page, asked } = await failMainFile(browser, size, times, ...answer)
        try {
          await page.goto(`${BASE}/`)
          await expect(page.getByRole('heading', { name: 'X Thread Draft Tool', level: 1 })).toBeVisible({ timeout: 15_000 })
          await expect(page.locator('#start-status')).toHaveCount(0)
          expect(asked(), 'one more request than failures').toBe(times + 1)
          // What the error report says (src/utils/monitoring.js sends it on the deployed site only).
          const cause = answer === THROWS ? 'empty' : 'script'
          expect(await page.evaluate(() => sessionStorage.getItem('xt-start-failed'))).toBe(Array(times).fill(cause).join(' '))
        } finally {
          await context.close()
        }
      })
    }
  }

  test('a recovery that is called off while it asks the server leaves the saved copy of the app alone', async ({ browser }) => {
    const context = await browser.newContext({ viewport: SIZES[0], serviceWorkers: 'block' })
    const page = await context.newPage()
    try {
      let answer = () => {}
      const held = new Promise<void>((resolve) => { answer = resolve })
      await context.route(/\/\?fresh=/, async (route) => { await held; await route.continue() })
      await page.goto(`${BASE}/`)
      await expect(page.getByRole('heading', { name: 'X Thread Draft Tool', level: 1 })).toBeVisible()
      const asking = page.waitForRequest(/\/\?fresh=/)
      // The second try is the one that drops the saved copy.
      await page.evaluate(async () => {
        await caches.open('saved-app')
        sessionStorage.setItem('xt-start-tries', '1')
        const w = window as unknown as { xtRecover: (stopped: boolean) => () => void; callOff: () => void }
        w.callOff = w.xtRecover(true)
      })
      await asking
      await page.evaluate(() => (window as unknown as { callOff: () => void }).callOff())
      const answered = page.waitForResponse(/\/\?fresh=/)
      answer()
      await (await answered).finished()
      await page.waitForTimeout(500)
      expect(await page.evaluate(() => caches.keys())).toEqual(['saved-app'])
    } finally {
      await context.close()
    }
  })

  test('with a browser that cannot save the count, it waits between the tries', async ({ browser }) => {
    const { context, page, asked } = await failMainFile(browser, SIZES[0], Infinity, ...PAGE)
    try {
      await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError') } })
      await page.goto(`${BASE}/`)
      await page.waitForTimeout(3000)
      expect(asked()).toBe(1)
    } finally {
      await context.close()
    }
  })

  test('while the main file stays gone it says that it keeps trying, waits between the tries, and forgets them once the app has run', async ({ browser }) => {
    const { context, page, asked } = await failMainFile(browser, SIZES[0], Infinity, ...PAGE)
    try {
      await page.clock.install()
      await page.goto(`${BASE}/`)
      await expect(async () => {
        await page.clock.runFor(1000)
        await expect(page.locator('#start-status')).toContainText('It keeps trying by itself.', { timeout: 200 })
      }).toPass({ timeout: 20_000 })
      await expect(page.getByRole('link', { name: 'Open your drafts' })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      expect(asked()).toBe(4)
      await page.clock.runFor(9000)
      expect(asked(), 'no reload before the 10 s wait is over').toBe(4)

      await context.unroute(MAIN_FILE)
      await page.clock.runFor(2000)
      await expect(page.getByRole('heading', { name: 'X Thread Draft Tool', level: 1 })).toBeVisible()
      expect(await page.evaluate(() => sessionStorage.getItem('xt-start-tries'))).toBe('4')
      await page.clock.runFor(61_000)
      expect(await page.evaluate(() => sessionStorage.getItem('xt-start-tries'))).toBeNull()
    } finally {
      await context.close()
    }
  })
})
