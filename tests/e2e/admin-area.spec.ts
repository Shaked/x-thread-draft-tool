import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
const SIZES = [
  { name: '390', width: 390, height: 844 },
  { name: '1280', width: 1280, height: 800 }
]

let api: APIRequestContext
let adminCookie = ''
const login = `admin-area-${Date.now()}`
const userLogin = `${login}-user`
let userToken = ''
const auditLogin = `${login}-audit`

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const session = await api.post('/api/dev/session', { data: { login, admin: true } })
  adminCookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1] ?? ''
  expect(adminCookie).toBeTruthy()
  const draft = await api.post('/api/drafts', {
    headers: { cookie: `xt_session=${adminCookie}`, origin: APP_ORIGIN },
    data: { title: 'Admin area check', posts: [{ id: 'p1', text: 'One post.', images: [], embeddedTweet: null }] }
  })
  expect(draft.ok()).toBeTruthy()
  userToken = (await (await api.post('/api/dev/token', { data: { login: userLogin } })).json()).token as string
  expect(userToken).toBeTruthy()
  const audited = (await (await api.post('/api/dev/token', { data: { login: auditLogin } })).json()).user.id as string
  const suspended = await api.post(`/api/admin/users/${audited}/suspend`, {
    headers: { cookie: `xt_session=${adminCookie}`, origin: APP_ORIGIN, 'x-xt-admin': '1' },
    data: { confirm_login: auditLogin, reason: 'admin area e2e check' }
  })
  expect(suspended.ok(), await suspended.text()).toBeTruthy()
})

test.afterAll(async () => {
  await api.dispose()
})

async function openAsAdmin(browser: Browser, size: { width: number; height: number }) {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block' })
  await context.addCookies([{ name: 'xt_session', value: adminCookie, url: BASE }])
  await context.route(`${ORIGIN}/api/**`, async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
    return route.fulfill({ response })
  })
  return { context, page: await context.newPage() }
}

const adminMenu = (page: Page) => page.getByRole('navigation', { name: 'Admin pages' })
const sectionPicker = (page: Page) => adminMenu(page).getByRole('combobox', { name: 'Admin section' })

async function openSection(page: Page, label: string, width: number) {
  if (width < 768) await sectionPicker(page).selectOption({ label })
  else await adminMenu(page).getByRole('link', { name: label, exact: true }).click()
}

async function checkLayout(page: Page, section: string, width: number) {
  const result = await page.evaluate(() => {
    const tables = Array.from(document.querySelectorAll('.ui-table-scroll'))
    return {
      page: document.documentElement.scrollWidth > window.innerWidth,
      wideTables: tables.filter((table) => table.scrollWidth > table.clientWidth).map((table) => table.querySelector('caption')?.textContent)
    }
  })
  expect(result, `${section} at ${width} px`).toEqual({ page: false, wideTables: [] })
}

async function checkFailedFlag(page: Page) {
  const section = page.getByRole('region', { name: 'Components', exact: true })
  const audience = section.getByRole('group', { name: 'Who gets it' })
  const selected = audience.locator('input:checked')
  const before = await selected.inputValue()
  await page.route('**/api/admin/flags', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 500, json: { error: 'Temporary outage' } })
    : route.fallback())
  await audience.locator('label:has(input:not(:checked))').first().click()
  await expect(section.getByRole('alert')).toContainText('Could not save the flag (Temporary outage). Nothing changed.')
  await expect(selected).toHaveValue(before)
  await expect(selected).toBeEnabled()
  await expect(audience.locator('label:has(input:checked)')).toBeVisible()
}

const ENTRIES: { label: string; path: string; real: (page: Page) => Promise<void> }[] = [
  {
    label: 'Statistics',
    path: '/admin',
    real: async (page) => {
      await expect(page.getByRole('heading', { name: 'Statistics', level: 2 })).toBeVisible()
      await expect(page.getByText('Active users, 24 hours')).toBeVisible()
      const drafts = page.locator('dt', { hasText: /^Drafts$/ }).locator('xpath=following-sibling::dd[1]')
      await expect(drafts).toHaveText(/^[1-9]\d*$/)
      await expect(page.getByRole('table', { name: 'Signups in the last 30 days' })).toBeAttached()
    }
  },
  {
    label: 'Metrics',
    path: '/admin/metrics',
    real: async (page) => {
      await expect(page.getByRole('heading', { name: 'All routes', level: 2 })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'By route', level: 2 })).toBeVisible()
      await expect(page.getByRole('table', { name: 'Requests and times by route' }).getByRole('row').nth(1)).toBeAttached()
      await expect(page.getByRole('table', { name: 'Delivery events, newest first' })).toBeAttached()
    }
  },
  {
    label: 'Feature flags',
    path: '/admin/flags',
    real: async (page) => {
      await expect(page.getByRole('heading', { name: 'Look', level: 2 })).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Purple', exact: true }).or(page.getByRole('radio', { name: 'Rare UI', exact: true })).and(page.locator(':checked'))).toHaveCount(1)
      await expect(page.getByRole('heading', { name: 'Components', level: 2 })).toBeVisible()
    }
  },
  {
    label: 'Encryption keys',
    path: '/admin/keys',
    real: async (page) => {
      await expect(page.getByRole('heading', { name: 'Status', level: 2 })).toBeVisible()
      await expect(page.getByText('Sealing', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Re-wrap user keys', level: 2 })).toBeVisible()
      await expect(page.getByRole('combobox', { name: `Mode for ${userLogin}` })).toBeVisible()
    }
  },
  {
    label: 'Changelog',
    path: '/admin/changelog',
    real: async (page) => {
      await expect(page.getByRole('heading', { name: 'Changelog', level: 2 })).toBeVisible()
      await expect(page.locator('article').first()).toBeVisible()
    }
  },
  {
    label: 'Users',
    path: '/admin/users',
    real: async (page) => {
      await expect(page.getByRole('table', { name: 'Users' }).getByRole('row').nth(1)).toBeAttached()
      await findUser(page)
    }
  },
  {
    label: 'Audit log',
    path: '/admin/audit',
    real: async (page) => {
      await expect(page.getByRole('heading', { name: 'Audit log', level: 2 })).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Action' })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: auditLogin }).filter({ hasText: 'suspend_user' }).first()).toBeAttached()
    }
  }
]

async function findUser(page: Page) {
  const search = page.getByRole('search', { name: 'Find users' })
  await search.getByLabel('Login starts with').fill(userLogin)
  await search.getByRole('button', { name: 'Search' }).click()
  await expect(page.getByRole('table', { name: 'Users' }).getByRole('link', { name: userLogin, exact: true })).toBeVisible()
}

async function noErrorOrPlaceholder(page: Page) {
  await expect(page.getByText(/Could not load/)).toHaveCount(0)
  await expect(page.getByText('Coming soon.', { exact: true })).toHaveCount(0)
  await expect(page.getByText('This page could not load')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
}

for (const size of SIZES) {
  test(`Go diagnostics at ${size.name} px show where delivery stopped`, async ({ browser }) => {
    const { context, page } = await openAsAdmin(browser, size)
    try {
      await page.route(`${ORIGIN}/api/admin/stats`, async route => {
        const response = await route.fetch()
        const data = await response.json()
        data.stats.recent_operations = [
          { name: 'Go', at: '2026-12-29T10:40:29Z', http_status: 409, webhook_status: null, detail: 'Marks changed. Review the latest marks before sending.' },
          { name: 'Go', at: '2026-12-29T10:40:18Z', http_status: 200, webhook_status: 401, detail: 'The webhook refused access. Check the sender key and routine.' }
        ]
        await route.fulfill({ response, json: data })
      })
      await page.goto(BASE + '/admin')
      const recent = page.getByRole('region', { name: 'Recent operations' })
      await expect(recent).toContainText('App HTTP 409')
      await expect(recent).toContainText('Webhook HTTP 401')
      await expect(recent).toContainText('Check the sender key')
      await checkLayout(page, 'Recent operations', size.width)
      await recent.screenshot({ path: `test-results/go-operations-${size.name}.png` })
    } finally {
      await context.close()
    }
  })

  test(`admin at ${size.name} px: every admin menu entry opens a working page with real data`, async ({ browser }) => {
    const { context, page } = await openAsAdmin(browser, size)
    try {
      await page.goto(`${BASE}/`)
      await expect(page.getByRole('heading', { name: 'Your threads', level: 1 })).toBeVisible()
      await page.getByRole('button', { name: 'Menu', exact: true }).click()
      await page.locator('#app-menu').getByRole('link', { name: 'Admin', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible()
      if (size.width < 768) {
        await expect(sectionPicker(page)).toBeVisible()
        await expect(adminMenu(page).getByRole('link')).toHaveCount(0)
        const options = await sectionPicker(page).locator('option').evaluateAll((entries) =>
          entries.map((entry) => ({ label: entry.textContent, path: entry.getAttribute('value') }))
        )
        expect(options).toEqual(ENTRIES.map(({ label, path }) => ({ label, path })))
      } else {
        await expect(sectionPicker(page)).toHaveCount(0)
        expect(await adminMenu(page).getByRole('link').allInnerTexts()).toEqual(ENTRIES.map((entry) => entry.label))
      }

      for (const entry of ENTRIES) {
        await openSection(page, entry.label, size.width)
        await expect(page).toHaveURL(new RegExp(`${entry.path}$`))
        await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible()
        await expect(adminMenu(page).locator('[aria-current="page"]')).toHaveText(entry.label)
        if (size.width < 768) {
          await expect(sectionPicker(page)).toHaveValue(entry.path)
          await expect(sectionPicker(page).locator('option:checked')).toHaveText(entry.label)
        }
        await entry.real(page)
        await noErrorOrPlaceholder(page)
        await checkLayout(page, entry.label, size.width)
        if (size.width < 768) {
          for (const width of [320, 768]) {
            await page.setViewportSize({ width, height: size.height })
            await checkLayout(page, entry.label, width)
          }
          await page.setViewportSize(size)
        }
        if (entry.path === '/admin/flags') await checkFailedFlag(page)
      }

      await openSection(page, 'Users', size.width)
      await expect(page.getByLabel('Login starts with')).toHaveValue(userLogin)
      await findUser(page)
      await page.getByRole('table', { name: 'Users' }).getByRole('link', { name: userLogin, exact: true }).click()
      await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/)
      await expect(page.getByRole('heading', { name: userLogin, level: 2 })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'API tokens', level: 2 })).toBeVisible()
      await noErrorOrPlaceholder(page)
      await checkLayout(page, 'User detail', size.width)
      await expect(adminMenu(page).locator('[aria-current="page"]')).toHaveText('Users')
      if (size.width < 768) await expect(sectionPicker(page)).toHaveValue('/admin/users')
      await page.goBack()
      await expect(page.getByLabel('Login starts with')).toHaveValue(userLogin)
      await expect(page.getByRole('link', { name: userLogin, exact: true })).toBeFocused()

      const search = page.getByRole('search', { name: 'Find users' })
      await search.getByLabel('Login starts with').fill(auditLogin)
      await search.getByLabel('Status').selectOption('suspended')
      await search.getByRole('button', { name: 'Search' }).click()
      const suspended = page.getByRole('table', { name: 'Users' }).getByRole('link', { name: auditLogin, exact: true })
      await expect(suspended).toBeVisible()
      await suspended.focus()
      await page.evaluate(() => window.scrollBy(0, 80))
      const before = await suspended.evaluate((link) => link.getBoundingClientRect().top)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('heading', { name: auditLogin, level: 2 })).toBeVisible()
      await page.getByRole('link', { name: 'Back to users' }).click()
      await expect(suspended).toBeFocused()
      await expect(search.getByLabel('Status')).toHaveValue('suspended')
      await expect(search.getByLabel('Login starts with')).toHaveValue(auditLogin)
      await expect(page).toHaveURL(/\/admin\/users$/)
      const after = await suspended.evaluate((link) => link.getBoundingClientRect().top)
      expect(Math.abs(after - before), 'restored account position').toBeLessThanOrEqual(1)
    } finally {
      await context.close()
    }
  })

  test(`admin at ${size.name} px: when the data fails, every admin page says so and offers Try again`, async ({ browser }) => {
    const { context, page } = await openAsAdmin(browser, size)
    try {
      await context.route(/\/api\/(admin\/(stats|status|metrics|flags|users|audit)|changelog)(\/|\?|$)/, (route) => route.fulfill({ status: 500, json: { error: 'Server error' } }))
      const failing = [
        ['/admin', 'Could not load the statistics.'],
        ['/admin/metrics', 'Could not load the metrics.'],
        ['/admin/flags', 'Could not load the feature flags.'],
        ['/admin/keys', 'Could not load the encryption key status.'],
        ['/admin/changelog', 'Could not load the changelog.'],
        ['/admin/users', 'Could not load the users.'],
        ['/admin/audit', 'Could not load the audit log.']
      ]
      for (const [path, message] of failing) {
        await page.goto(`${BASE}${path}`)
        await expect(adminMenu(page)).toBeVisible()
        await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
        await expect(page.getByRole('alert').filter({ hasText: message }).getByRole('button', { name: 'Try again' })).toBeVisible()
      }
    } finally {
      await context.close()
    }
  })
}

test('normal user: /admin and every admin page go to the start page', async ({ browser }) => {
  const token = userToken
  const context = await browser.newContext({ viewport: SIZES[1], serviceWorkers: 'block' })
  await context.route(`${ORIGIN}/api/**`, (route) => route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } }))
  const page = await context.newPage()
  try {
    for (const entry of ENTRIES) {
      await page.goto(`${BASE}${entry.path}`)
      await expect(page.getByRole('heading', { name: 'Your threads', level: 1 })).toBeVisible()
      expect(new URL(page.url()).pathname, entry.path).toBe('/')
      await expect(adminMenu(page)).toHaveCount(0)
    }
  } finally {
    await context.close()
  }
})
