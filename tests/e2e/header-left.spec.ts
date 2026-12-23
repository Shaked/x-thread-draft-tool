// The header layout `left` (#961): the menu button first with its glyph on the content's start edge, the drawer on the
// start edge, the two-line brand. The account gets `left` from the feature flag `header` in /api/auth/me. Only that answer
// is changed here, so this file does not change the flags that other tests read (the local API is shared).
// `right` is covered by app-bar.spec.ts and app-menu.spec.ts, which run with the default flag.

import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Locator } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
const WIDTHS = [320, 375, 390, 768, 1280]

let api: APIRequestContext
let token = ''
let adminCookie = '' // the Admin badge needs the browser session with the admin role (#482)
let draftId = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const login = `header-left-${Date.now()}`
  token = (await (await api.post('/api/dev/token', { data: { login } })).json()).token as string
  const adminSession = await api.post('/api/dev/session', { data: { login: `${login}-admin`, admin: true }, headers: { origin: APP_ORIGIN } })
  adminCookie = adminSession.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1] ?? ''
  expect(token && adminCookie).toBeTruthy()
  const created = await api.post('/api/drafts', { headers: { authorization: `Bearer ${token}` }, data: { title: 'Header check', posts: [{ id: 'p1', text: 'One post.', images: [], embeddedTweet: null }] } })
  expect(created.ok()).toBeTruthy()
  draftId = (await created.json()).draft.id as string
})

test.afterAll(async () => {
  await api.dispose()
})

async function open(browser: Browser, width: number, options: { header?: 'left' | 'right'; cookie?: string; theme?: 'light' | 'dark' } = {}) {
  const context: BrowserContext = await browser.newContext({ viewport: { width, height: width < 768 ? 664 : 800 }, serviceWorkers: 'block', colorScheme: options.theme ?? 'light' })
  if (options.cookie) await context.addCookies([{ name: 'xt_session', value: options.cookie, url: BASE }])
  await context.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.continue()
    const headers = options.cookie ? route.request().headers() : { ...route.request().headers(), authorization: `Bearer ${token}` }
    if (path !== '/api/auth/me') return route.continue({ headers })
    const response = await route.fetch({ headers })
    const body = await response.json()
    if (body.user) body.user.flags = { ...body.user.flags, header: options.header ?? 'left' }
    return route.fulfill({ response, json: body })
  })
  const page = await context.newPage()
  if (options.theme) await page.addInitScript((theme) => localStorage.setItem('theme', theme), options.theme)
  return { context, page }
}

const box = async (locator: Locator) => {
  const found = await locator.boundingBox()
  expect(found, 'element has a box').not.toBeNull()
  return found!
}
const menuButton = (page: import('@playwright/test').Page) => page.getByRole('button', { name: 'Menu', exact: true })
const noSidewaysScroll = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

for (const width of WIDTHS) {
  test(`left at ${width} px: the menu glyph starts where the title starts, the brand follows, nothing scrolls sideways`, async ({ browser }) => {
    const { context, page } = await open(browser, width)
    try {
      await page.goto(`${BASE}/`)
      const heading = await box(page.getByRole('heading', { name: 'Your Threads', level: 1 }))
      const menu = await box(menuButton(page))
      const glyph = await box(menuButton(page).locator('svg'))
      const brand = page.getByRole('link', { name: 'X Thread Draft Tool' })
      const brandBox = await box(brand)
      expect(Math.abs(glyph.x - heading.x), 'glyph starts at the content edge (no indent)').toBeLessThanOrEqual(1)
      expect(menu.width, 'menu hit area').toBeGreaterThanOrEqual(44)
      expect(menu.height, 'menu hit area').toBeGreaterThanOrEqual(44)
      expect(brandBox.x, 'the brand is after the menu button').toBeGreaterThanOrEqual(menu.x + menu.width)
      expect(brandBox.height, 'brand hit area').toBeGreaterThanOrEqual(44)
      expect(brandBox.width, 'brand hit area').toBeGreaterThanOrEqual(44)
      // The bar is no taller than in the right layout (--header-h, 64 px).
      expect((await box(page.locator('.ui-page-header__bar'))).height).toBeLessThanOrEqual(64)
      // The name shows from 360 px; under it only the logo shows and the name stays for screen readers.
      const lead = await box(brand.locator('.ui-page-header__brand-lead'))
      if (width >= 360) expect(lead.width).toBeGreaterThan(40)
      else expect(lead.width).toBeLessThanOrEqual(1)
      await expect(brand.locator('svg.ui-logo')).toHaveCount(1)
      // The Admin badge is never in the bar.
      await expect(page.locator('.ui-page-header__bar').getByText('Admin', { exact: true })).toHaveCount(0)
      expect(await noSidewaysScroll(page)).toBe(true)
    } finally {
      await context.close()
    }
  })
}

for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`left at ${width} px, ${theme}: the drawer opens on the start edge, titled "Menu", with no second brand; the Admin badge is in it`, async ({ browser }) => {
      const { context, page } = await open(browser, width, { cookie: adminCookie, theme })
      try {
        await page.goto(`${BASE}/`)
        await page.getByRole('heading', { name: 'Your Threads', level: 1 }).waitFor()
        await menuButton(page).click()
        const drawer = page.locator('#app-menu')
        await expect(drawer).toBeVisible()
        // Wait for the slide to end before measuring.
        await expect.poll(async () => (await drawer.boundingBox())!.x).toBe(0)
        const drawerBox = await box(drawer)
        expect(drawerBox.width).toBeLessThanOrEqual(320)
        expect(drawerBox.x + drawerBox.width).toBeLessThan(width)
        await expect(drawer.getByRole('heading', { name: 'Menu', level: 2 })).toBeVisible()
        await expect(drawer.getByText(/X Thread/)).toHaveCount(0)
        await expect(drawer.locator('.ui-logo')).toHaveCount(0)
        await expect(drawer.getByRole('status', { name: 'You are the admin' })).toBeVisible()
        expect(await noSidewaysScroll(page)).toBe(true)
        await page.keyboard.press('Escape')
        await expect(drawer).toHaveCount(0)
        await expect(menuButton(page)).toBeFocused()
        // The drawer is on the start edge, so the scrim is at the end edge.
        await menuButton(page).click()
        await expect(drawer).toBeVisible()
        await page.mouse.click(width - 5, 300)
        await expect(drawer).toHaveCount(0)
      } finally {
        await context.close()
      }
    })
  }
}

for (const width of [390, 1280]) {
  test(`left at ${width} px, right to left: the bar and the drawer mirror`, async ({ browser }) => {
    const { context, page } = await open(browser, width)
    try {
      await page.goto(`${BASE}/`)
      await page.getByRole('heading', { name: 'Your Threads', level: 1 }).waitFor()
      await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'))
      const heading = await box(page.getByRole('heading', { name: 'Your Threads', level: 1 }))
      const glyph = await box(menuButton(page).locator('svg'))
      const brand = await box(page.getByRole('link', { name: 'X Thread Draft Tool' }))
      expect(Math.abs(glyph.x + glyph.width - (heading.x + heading.width)), 'glyph ends at the content edge on the right').toBeLessThanOrEqual(1)
      expect(brand.x + brand.width, 'the brand is to the left of the menu button').toBeLessThanOrEqual(glyph.x)
      await menuButton(page).click()
      const drawer = page.locator('#app-menu')
      await expect.poll(async () => { const b = (await drawer.boundingBox())!; return Math.round(b.x + b.width) }).toBe(width)
      expect(await noSidewaysScroll(page)).toBe(true)
    } finally {
      await context.close()
    }
  })
}

test('left on pages with a Back link (390 px): the menu button stays first, Back takes the brand\'s place, no brand', async ({ browser }) => {
  for (const [path, label] of [['/settings/tokens', 'Back to drafts'], [`/draft/${draftId}`, 'Back']]) {
    const { context, page } = await open(browser, 390)
    try {
      await page.goto(`${BASE}${path}`)
      const back = page.getByRole('link', { name: label, exact: true })
      await back.waitFor()
      const menu = await box(menuButton(page))
      const backBox = await box(back)
      expect(backBox.x, `${path}: Back is after the menu button`).toBeGreaterThanOrEqual(menu.x + menu.width)
      expect(backBox.height, path).toBeGreaterThanOrEqual(44)
      await expect(page.locator('.ui-page-header__brand'), path).toHaveCount(0)
      expect(await noSidewaysScroll(page), path).toBe(true)
    } finally {
      await context.close()
    }
  }
})

test('the flag decides: right keeps the menu button last and the drawer on the end edge (390 px)', async ({ browser }) => {
  const { context, page } = await open(browser, 390, { header: 'right' })
  try {
    await page.goto(`${BASE}/`)
    const logo = await box(page.locator('.ui-page-header__brand svg').first())
    const menu = await box(menuButton(page))
    expect(menu.x).toBeGreaterThan(logo.x + logo.width)
    await expect(page.locator('.ui-page-header__brand--lockup')).toHaveCount(0)
    await menuButton(page).click()
    const drawer = page.locator('#app-menu')
    await expect.poll(async () => { const b = (await drawer.boundingBox())!; return Math.round(b.x + b.width) }).toBe(390)
  } finally {
    await context.close()
  }
})
