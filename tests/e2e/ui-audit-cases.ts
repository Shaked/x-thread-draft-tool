// UI audit (plan docs/plans/ui-design-system.md, section 6, item 3). Runs in the required e2e job; no person needed.
// For every page in MIGRATED: 390 px with touch (phone), 1280 px, light and dark, and a right-to-left pass at 390 px.
// Each case checks: no horizontal scroll; 44 x 44 targets on phones; computed styles of ui- elements on the
// type, radius and space scales and in the current theme's colours; axe (WCAG 2.2 AA) with no serious or critical issue.
// Screenshots go to test-results/ui-audit/ and are uploaded as a CI artifact.

import AxeBuilder from '@axe-core/playwright'
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { openSettled } from './fixtures/open-settled'
import { defaultRules } from '../../src/utils/writingRules/defaults.js'

const BASE = process.env.XT_BASE_URL ?? 'http://localhost:4173'
const ORIGIN = new URL(BASE).origin
const ADMIN_USER = {
  id: '11111111-1111-4111-8111-111111111111', github_id: '1', login: 'ada-l', name: 'עדה לאבלייס', avatar_url: null,
  created_at: '2026-11-01T10:00:00.000Z', last_sign_in_at: '2026-11-25T10:00:00.000Z', last_active_at: '2026-11-25T10:00:00.000Z',
  suspended_at: null, suspended_reason: null, protected: false, drafts: 3, published_drafts: 1, posts: 9, images: 2, api_tokens_active: 1,
  api_tokens_total: 2, connected_apps: 1, share_links_active: 0, mcp_calls_24h: 4, mcp_calls_7d: 20,
  api_tokens: [{ id: 't1', created_via: 'web', created_at: '2026-11-02T10:00:00.000Z', last_used_at: null, expires_at: null, revoked_at: null }],
  image_files: 2, image_bytes: 2048, image_files_truncated: false
}
const OUT = path.join('test-results', 'ui-audit')

// Pages under audit. A page joins when its migration PR lands (plan section 5, rules for every migration PR).
// `drafts` are seeded for that page's user (the draft list with rows, one Hebrew title for the RTL pass).
// skin and kit: 'rare' (the Rare UI look and components) is the admin's opt-in (#406); nothing else is seeded, so every other case is the purple look.
export const MIGRATED: { name: string; path: string; drafts?: Seed[]; menu?: boolean; skin?: 'rare'; kit?: 'rare'; wait?: string; signedOut?: boolean; noHeading?: boolean; viewAs?: boolean; rules?: boolean; markers?: boolean }[] = [
  { name: 'about', path: '/about' },
  // The "Viewing as" bar (#291): the admin views as another user, read-only.
  { name: 'view-as-bar', path: '/', viewAs: true },
  // The editor route while viewing: the lock text and a way back, no draft asked for (#385).
  { name: 'view-as-editor', path: '/draft/:first', viewAs: true, drafts: [{ title: 'Audit draft', posts: [{ id: 'v1', text: 'Audit post', images: [], embeddedTweet: null }] }] },
  // Signed-out screens (Task 11): the sign-in page, a draft that needs sign-in (401), and a shared preview that did not load.
  { name: 'login', path: '/', signedOut: true },
  { name: 'login-suspended', path: '/?suspended=1', signedOut: true },
  { name: 'editor-401', path: '/draft/:first', signedOut: true, drafts: [{ title: 'Signed-out audit', posts: [{ id: 's1', text: 'Private draft', images: [], embeddedTweet: null }] }] },
  { name: 'editor-404', path: '/draft/missing-draft' },
  { name: 'preview-error', path: '/x-thread-preview/missing-token', signedOut: true, noHeading: true },
  { name: 'flags', path: '/admin/flags' },
  { name: 'changelog', path: '/admin/changelog' },
  { name: 'admin-stats', path: '/admin' },
  { name: 'admin-users', path: '/admin/users' },
  { name: 'admin-user', path: `/admin/users/${ADMIN_USER.id}` },
  { name: 'admin-audit', path: '/admin/audit' },
  { name: 'admin-metrics', path: '/admin/metrics' },
  { name: 'tokens', path: '/settings/tokens' },
  { name: 'apps', path: '/settings/apps' },
  { name: 'privacy', path: '/settings/privacy' },
  { name: 'drafts-empty', path: '/' },
  {
    name: 'drafts',
    path: '/',
    drafts: [
      { title: 'שרשור לדוגמה', posts: [{ id: 'h1', text: 'טקסט בעברית', images: [], embeddedTweet: null }] },
      { title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }
    ]
  },
  // The editor page (plan T9): one draft with an English post and a Hebrew post, so the RTL pass shows Hebrew text.
  {
    name: 'editor',
    path: '/draft/:first',
    drafts: [
      {
        title: 'Editor audit',
        posts: [
          { id: 'a1', text: 'First post, in English.', images: [], embeddedTweet: null },
          { id: 'a2', text: 'פוסט שני בעברית', images: [], embeddedTweet: null }
        ]
      }
    ]
  },
  // The optional Rare UI look (feature flag, #406): the same checks with xt-skin=rare on the new page and two main pages.
  { name: 'flags-rare', path: '/admin/flags', skin: 'rare' },
  {
    name: 'drafts-rare',
    path: '/',
    skin: 'rare',
    drafts: [
      { title: 'שרשור לדוגמה', posts: [{ id: 'h1', text: 'טקסט בעברית', images: [], embeddedTweet: null }] },
      { title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }
    ]
  },
  {
    name: 'editor-rare',
    path: '/draft/:first',
    skin: 'rare',
    drafts: [
      {
        title: 'Editor audit',
        posts: [
          { id: 'a1', text: 'First post, in English.', images: [], embeddedTweet: null },
          { id: 'a2', text: 'פוסט שני בעברית', images: [], embeddedTweet: null }
        ]
      }
    ]
  },
  {
    name: 'editor-embed-error',
    path: '/draft/:first',
    wait: '.tweet-embed-error',
    drafts: [{ title: 'Embed audit', posts: [{ id: 'b1', text: 'Post with an unavailable embed', images: [], embeddedTweet: 'https://x.com/nobody/status/123' }] }]
  },
  // The real Rare UI components (feature flag "Components", #406): the theme selector in the open menu, with the
  // purple look and with the Rare UI look; Delete draft in the list, with both looks.
  { name: 'drafts-menu-kit', path: '/', menu: true, kit: 'rare', drafts: [{ title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }] },
  { name: 'drafts-menu-kit-rare', path: '/', menu: true, kit: 'rare', skin: 'rare', drafts: [{ title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }] },
  {
    name: 'drafts-kit',
    path: '/',
    kit: 'rare',
    drafts: [
      { title: 'שרשור לדוגמה', posts: [{ id: 'h1', text: 'טקסט בעברית', images: [], embeddedTweet: null }] },
      { title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }
    ]
  },
  {
    name: 'drafts-kit-rare',
    path: '/',
    kit: 'rare',
    skin: 'rare',
    drafts: [{ title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }]
  },
  // The app menu open for the admin, on the admin area: one Admin link, the admin menu behind it (#551).
  { name: 'admin-menu', path: '/admin', menu: true },
  // The same page with the menu drawer open.
  {
    name: 'drafts-menu',
    path: '/',
    menu: true,
    drafts: [{ title: 'Second thread', posts: [{ id: 'e1', text: 'Some text', images: [], embeddedTweet: null }] }]
  },
  // The writing rules (flag writing_rules, #1053): the list, and the form of a rule with examples.
  { name: 'rules', path: '/settings/rules', rules: true, wait: '.ui-switch' },
  { name: 'rule', path: '/settings/rules/default%3Avoice', rules: true, wait: '.ui-textarea' },
  { name: 'rule-preset', path: '/settings/rules/preset', rules: true, wait: '.ui-checkbox' },
  // The markers (flag mark_kinds, #1148): the form and a list with one marker in Hebrew.
  { name: 'markers', path: '/settings/markers', markers: true, wait: '.ui-list-item' }
]

// Targets allowed under 44 x 44, each with its reason. The "Show toolbar" tab is 44 wide and at most 36 high on purpose.
const EXEMPT_TARGETS = [
  { selector: '.app-bar-toggle', reason: 'the "Show toolbar" tab is at most 36 px high; tests/e2e/app-bar.spec.ts pins it' }
]

// No axe rule is disabled: index.html allows pinch zoom (plan task U5 removed maximum-scale and user-scalable=no).
const AXE_DISABLED: string[] = []
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

// The scales from src/styles/tokens.css, in px (rem values in the file are 16 px).
const FONT_PX = [12, 14, 16, 18, 20, 24, 28]
const SPACE_PX = [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64]
const RADIUS_PX = [0, 6, 10, 14, 20, 999]
// The Rare UI look (feature flag) has one extra radius: --radius-sm is 4 px there (6, 10 and 14 are on the default scale too).
const RADIUS_PX_RARE = [...RADIUS_PX, 4]

// Every colour token name in tokens.css (read once; the colour values come from the page through a probe element).
const TOKEN_COLOURS = [...new Set([...readFileSync(path.join('src', 'styles', 'tokens.css'), 'utf8').matchAll(/--color-[\w-]+(?=:)/g)].map((m) => m[0]))]

const CASES = [
  { name: '390-light', width: 390, theme: 'light', rtl: false },
  { name: '390-dark', width: 390, theme: 'dark', rtl: false },
  { name: '1280-light', width: 1280, theme: 'light', rtl: false },
  { name: '1280-dark', width: 1280, theme: 'dark', rtl: false },
  { name: '390-rtl', width: 390, theme: 'light', rtl: true }
]

// Hebrew text for the right-to-left pass (the changelog is the only page with user text to show).
const HEBREW_CHANGELOG = {
  entries: [
    {
      id: '20261121-120000-hebrew',
      date: '2026-11-21T12:00:00Z',
      title: 'שינויים חדשים בעברית',
      summary: 'הדף הזה מציג את השינויים האחרונים באפליקציה, מהחדש לישן.'
    },
    {
      id: '20261120-090000-hebrew-older',
      date: '2026-11-20T09:00:00Z',
      title: 'תיקון קטן בטיוטות',
      summary: 'טיוטה עם מילה באנגלית, Thread, וכמה שורות בעברית.'
    }
  ],
  next: null
}

async function devToken(request: APIRequestContext, login: string, admin = false): Promise<string> {
  const res = await request.post(`${BASE}/api/dev/token`, { data: { login, admin } })
  expect(res.ok()).toBeTruthy()
  return (await res.json()).token as string
}

type Seed = { title: string; posts: unknown[] }
// Fixed audit rows for the audit page case: plain account data, no secrets.
const ADMIN_AUDIT = {
  events: Array.from({ length: 12 }, (_, i) => ({
    id: `ui-audit-${i}`, created_at: `2026-11-25T10:${String(i).padStart(2, '0')}:00.000Z`, actor_login: 'shaked',
    action: ['suspend_user', 'unsuspend_user', 'delete_user'][i % 3], outcome: 'done', target_github_id: '42', target_login: 'bob',
    details: { reason: 'ui audit' }
  }))
}

const ADMIN_STATS = {
  stats: {
    users: 12, users_suspended: 1, drafts: 40, published_drafts: 9, posts: 130, images: 7, api_tokens_active: 3, connected_apps: 2,
    share_links_active: 4, mcp_calls_24h: 210, mcp_calls_7d: 1500, active_users_24h: 5, active_users_7d: 9,
    signups_by_day: Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, signups: i % 3 }))
  }
}

// A fixed answer for the metrics page (#337): one group for the whole window, two routes, two tools, and the same points for each series.
const metricGroup = (route: string, op: string, count: number, caller = 'all') => ({
  group: { route, op, caller }, count, tokens: { calls: op === '-' ? 0 : count, in: count * 40, out: count * 900 }, errors: { '4xx': 3, '429': 1, '5xx': 2, tool_error: 0 },
  p50: 8.4, p90: 15.9, p95: count > 50 ? 22.4 : null, p99: null, p99_9: null
})
const metricsAnswer = (by: string) => ({
  metrics:
    by === 'total' ? [metricGroup('all', '-', 100)]
    : by === 'route' ? [metricGroup('GET /drafts', '-', 60), metricGroup('GET /me', '-', 40)]
    : by === 'caller' ? [metricGroup('all', 'all', 9, 'mcp:claude')]
    : [metricGroup('all', 'tool:list_drafts', 7), metricGroup('all', 'tools/list', 2)]
})
const metricsSeries = (name: string) => ({
  name, grain: 'hour',
  points: Array.from({ length: 24 }, (_, i) => ({ at: `2026-11-25T${String(i).padStart(2, '0')}:00:00Z`, value: (i * 7) % 11, p95: i % 5 === 0 ? null : 10 + (i % 7) }))
})

// A fixed answer for the delivery section (#452).
const DELIVERY_SUMMARY = {
  text: 'Metrics summary, last 24 hours.\n- CI checks: 4 runs, 1 failed (25 %). Last week 50 %.\nNothing is over its limit.',
  findings: [
    { area: 'speed', value: 200, baseline: 120, ci: null, link: 'https://github.com/x/y/actions/workflows/speed-metrics.yml' },
    { area: 'ci', value: 25, baseline: 50, ci: { median_ms: 120000, p90_ms: 300000, flaky_pct: 25, baseline_median_ms: 90000, baseline_p90_ms: 240000, baseline_flaky_pct: 0 } },
    { area: 'deploys', value: 22, baseline: 20, ci: null }
  ]
}
const DELIVERY_EVENTS = {
  events: [{ at: '2026-11-26T10:00:00.000Z', source: 'ci', kind: 'run', id: '1.2', name: 'Tests', status: 'failure', ms: 61000, link: 'https://github.com/x/y/actions/runs/1' }]
}

// Legacy mode runs axe in the page itself and opens no second page for the report (#576). Its one limit is frames from
// another origin, and no audited page has one.
const audit = (page: Page) => new AxeBuilder({ page }).setLegacyMode()

async function openPage(browser: Browser, request: APIRequestContext, pagePath: string, c: (typeof CASES)[number], extra: { heading?: string; drafts?: Seed[]; menu?: boolean; skin?: 'rare'; kit?: 'rare'; signedOut?: boolean; noHeading?: boolean; viewAs?: boolean; rules?: boolean; markers?: boolean } = {}) {
  const phone = c.width < 800
  const context: BrowserContext = await browser.newContext({
    viewport: { width: c.width, height: phone ? 844 : 800 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce',
    serviceWorkers: 'block'
  })
  // The changelog is admin only (#368): its check signs in as the admin.
  const token = await devToken(request, `ui-audit-${c.name}-${Date.now()}`, pagePath === '/admin/changelog')
  const hebrew = c.rtl && pagePath === '/admin/changelog'
  const asAdmin = pagePath.startsWith('/admin') || Boolean(extra.skin || extra.kit || extra.viewAs)
  // Signed-in pages: the dev token goes out as a bearer header. The Hebrew pass answers the changelog itself.
  await context.route(`${ORIGIN}/api/**`, (route) => {
    // A signed-out screen sends no session: the page must answer as it does for a visitor (sign-in, or 401 for a draft).
    if (extra.signedOut) return route.continue()
    if (hebrew && new URL(route.request().url()).pathname === '/api/changelog') {
      return route.fulfill({ json: HEBREW_CHANGELOG })
    }
    // The flag is off on the local API: answer as an account that has it on, with one rule of its own in Hebrew.
    if (extra.rules && new URL(route.request().url()).pathname === '/api/auth/me') {
      return route.fetch({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } }).then(async (res) => {
        const body = await res.json()
        return route.fulfill({ response: res, json: { ...body, user: { ...body.user, flags: { ...body.user.flags, writing_rules: 'on' } } } })
      })
    }
    // The same for the markers (#1148): the flags marks and mark_kinds on, and one marker of the account.
    if (extra.markers && new URL(route.request().url()).pathname === '/api/auth/me') {
      return route.fetch({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } }).then(async (res) => {
        const body = await res.json()
        return route.fulfill({ response: res, json: { ...body, user: { ...body.user, flags: { ...body.user.flags, marks: 'on', mark_kinds: 'on' } } } })
      })
    }
    if (extra.markers && new URL(route.request().url()).pathname === '/api/mark-kinds') {
      return route.fulfill({ json: { markers: [{ id: 'custom:11111111-1111-4111-8111-111111111111', label: 'צריך מקור', ask: 'להוסיף קישור למחקר שהמספר הזה בא ממנו.', targets: ['text', 'post'], from: null, removed: false }], candidates: [], limit: 20 } })
    }
    if (extra.rules && new URL(route.request().url()).pathname === '/api/writing-rules') {
      const rules = defaultRules().map((rule) => ({ ...rule, changed: true }))
      return route.fulfill({ json: { rules: [...rules, { ...rules[0], id: 'own', default_key: null, title: 'בלי מילים שחוקות', category: 'הכללים שלי', enabled: false, presets: ['שרשור X בעברית', 'LinkedIn'] }], presets: [{ name: 'Default', rules: rules.length, default: true }, { name: 'שרשור X בעברית', rules: 1 }, { name: 'LinkedIn', rules: 1 }] } })
    }
    // The admin pages and the Rare UI flags (admin only, #483) need the admin's browser session (a bearer token never passes):
    // answer the calls they make. The flags answer from the seeded skin and kit, as the account would.
    if (asAdmin) {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/auth/me') {
        return route.fetch({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } }).then(async (res) => {
          const body = await res.json()
          return route.fulfill({ response: res, json: { ...body, user: { ...body.user, role: 'admin', flags: { look: extra.skin ?? 'default', components: extra.kit ?? 'default' }, ...(extra.viewAs ? { view_as: { login: 'alice', user_id: ADMIN_USER.id, expires_at: '2099-01-01T00:00:00.000Z' } } : {}) } } })
        })
      }
      if (url.pathname === '/api/admin/stats') return route.fulfill({ json: ADMIN_STATS })
      if (url.pathname === '/api/admin/users') return route.fulfill({ json: { users: [ADMIN_USER], next_cursor: null } })
      if (url.pathname === `/api/admin/users/${ADMIN_USER.id}`) {
        return route.fulfill({ json: { user: { ...ADMIN_USER, connected_apps: [{ id: 'g1', kind: 'claude', redirect_host: 'claude.ai', resource: 'mcp', created_at: ADMIN_USER.created_at, last_used_at: null, revoked_at: null }] } } })
      }
      if (url.pathname === '/api/admin/audit') return route.fulfill({ json: ADMIN_AUDIT })
      if (url.pathname === '/api/admin/metrics') return route.fulfill({ json: metricsAnswer(url.searchParams.get('by') ?? 'route') })
      if (url.pathname === '/api/admin/metrics/series') return route.fulfill({ json: metricsSeries(url.searchParams.get('name') ?? 'requests') })
      if (url.pathname === '/api/admin/metrics/summary') return route.fulfill({ json: DELIVERY_SUMMARY })
      if (url.pathname === '/api/admin/metrics/events') return route.fulfill({ json: { events: url.searchParams.get('source') === 'ci' ? DELIVERY_EVENTS.events : [] } })
      if (url.pathname === '/api/admin/flags') {
        const flag = (name: string, value?: string, patch: Record<string, unknown> = {}) => ({ name, value: value ?? 'default', audience: 'admin', effective: value ?? 'default', values: ['default', 'rare'], default: 'default', meaning: '', chooser: 'admin', since: null, removable: false, ...patch })
        // `look` has had one value for 31 days, so the page shows the removal line (#975a) at every width, theme and direction.
        const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString()
        return route.fulfill({ json: { flags: [flag('look', extra.skin, { since: thirtyOneDaysAgo, removable: true }), flag('components', extra.kit)] } })
      }
    }
    return route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } })
  })
  // A path with ':first' names the first seeded draft (the editor page).
  let firstDraftId = ''
  for (const draft of extra.drafts ?? []) {
    const res = await request.post(`${BASE}/api/drafts`, { data: draft, headers: { authorization: `Bearer ${token}` } })
    expect(res.ok()).toBeTruthy()
    firstDraftId ||= ((await res.json()) as { draft: { id: string } }).draft.id
  }
  await context.route('https://platform.twitter.com/widgets.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.twttr = { widgets: { createTweet: async () => null } }'
  }))
  const page = await context.newPage()
  await page.addInitScript((value) => localStorage.setItem('xt-theme', value), c.theme)
  if (extra.skin) await page.addInitScript((value) => localStorage.setItem('xt-skin', value), extra.skin)
  if (extra.kit) await page.addInitScript((value) => localStorage.setItem('xt-kit', value), extra.kit)
  await openSettled(page, `${BASE}${pagePath.replace(':first', firstDraftId)}`)
  // A screen without a page heading (the shared preview's error) is ready when its alert shows.
  if (extra.noHeading) await expect(page.getByRole('alert')).toBeVisible()
  else await expect(extra.heading ? page.getByRole('heading', { name: extra.heading, level: 1 }) : page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Loading…')).toHaveCount(0)
  // The metrics page loads its numbers after the shell: audit the tables and the chart, not the error banner.
  if (pagePath === '/admin/metrics') {
    await expect(page.getByRole('heading', { name: 'All routes' })).toBeVisible()
    await expect(page.getByRole('table', { name: 'Delivery events, newest first' })).toBeVisible()
  }
  if (c.rtl) await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'))
  // The menu drawer (a Dialog on the start edge) is audited open, so its targets, type and colours are checked too.
  if (extra.menu) {
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await expect(page.locator('#app-menu')).toBeVisible()
    await page.waitForTimeout(300)
  }
  // A Rare UI component loads in its own chunk: wait until it has replaced the current one.
  if (extra.kit) await expect(page.locator('[class*="ui-rare-"]').first()).toBeVisible()
  return { context, page }
}

// Phones only: every visible control is at least 44 x 44 (inline links inside text and EXEMPT_TARGETS excepted).
// Exported for tests/e2e/legal-pages.spec.ts (#853): the same rule for the static legal pages.
export async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate((exempt: string[]) => {
    const found: string[] = []
    const controls = 'button, a, input, select, textarea, [role=tab], [role=menuitem], [role=switch]'
    for (const el of document.querySelectorAll(controls)) {
      if (exempt.some((selector) => el.matches(selector))) continue
      if (el.tagName === 'A' && !el.classList.contains('ui-button') && el.closest('p, li')) continue
      // The target of a checkbox is its whole label row (src/ui/Checkbox.jsx): a tap anywhere on it ticks the box.
      const box = (el.matches('input[type=checkbox]') ? (el.closest('label') ?? el) : el).getBoundingClientRect()
      if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility === 'hidden') continue
      if (box.width < 44 || box.height < 44) {
        const label = (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40)
        found.push(`${el.tagName.toLowerCase()} "${label}" ${Math.round(box.width)}x${Math.round(box.height)}`)
      }
    }
    return found
  }, EXEMPT_TARGETS.map((entry) => entry.selector))
}

// Visible links whose colour is the body text colour and that have no underline: they look like plain text (WCAG 1.4.1).
// Buttons (.ui-button) and list rows (.ui-list-item__link) are controls styled on purpose, so they are left out.
async function plainTextLinks(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bodyColour = getComputedStyle(document.body).color
    const found: string[] = []
    for (const el of document.querySelectorAll('a[href]')) {
      if (el.classList.contains('ui-button') || el.classList.contains('ui-list-item__link')) continue
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue
      if (style.color !== bodyColour || style.textDecorationLine.includes('underline')) continue
      found.push(`"${(el.textContent || '').trim().slice(0, 40)}" ${style.color}`)
    }
    return found
  })
}

// Fields inside a column (Stack) taller than their visible children and the gaps between them.
async function tallFields(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('.ui-field')]
      .filter((field) => getComputedStyle(field.parentElement!).flexDirection === 'column')
      .map((field) => {
        const kids = [...field.children].map((kid) => kid.getBoundingClientRect().height).filter((height) => height > 0)
        const gap = parseFloat(getComputedStyle(field).rowGap) || 0
        const content = kids.reduce((sum, height) => sum + height, 0) + gap * Math.max(0, kids.length - 1)
        const height = field.getBoundingClientRect().height
        // 8 px: the label's own margin (--space-1) and rounding.
        return height > content + 8 ? `${(field.textContent ?? '').trim().slice(0, 30)}: ${Math.round(height)} px for ${Math.round(content)} px` : ''
      })
      .filter(Boolean)
  )
}

// Every ui- element: type, radius and space on their scales; colours equal a --color token of this theme, or transparent.
async function scaleAndColourProblems(page: Page, scope = '[class*="ui-"]', radii = RADIUS_PX): Promise<string[]> {
  return page.evaluate(
    ({ names, font, space, radius, scope }: { names: string[]; font: number[]; space: number[]; radius: number[]; scope: string }) => {
      // Resolves each colour token through the page's current theme (light-dark() depends on color-scheme).
      const probe = document.createElement('span')
      document.body.appendChild(probe)
      const allowed = new Set<string>(['rgba(0, 0, 0, 0)'])
      for (const name of names) {
        probe.style.color = `var(${name})`
        allowed.add(getComputedStyle(probe).color)
      }
      probe.remove()

      const problems: string[] = []
      const px = (value: string) => parseFloat(value)
      const sides = ['Top', 'Right', 'Bottom', 'Left']
      for (const el of document.querySelectorAll(scope)) {
        const style = getComputedStyle(el)
        const who = [...el.classList].filter((c) => c.startsWith('ui-')).join('.')
        const report = (what: string) => problems.push(`${who}: ${what}`)
        if (!font.includes(px(style.fontSize))) report(`font-size ${style.fontSize}`)
        for (const corner of ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius']) {
          if (!radius.includes(px(style[corner as 'borderTopLeftRadius']))) report(`${corner} ${style[corner as 'borderTopLeftRadius']}`)
        }
        for (const side of sides) {
          const value = style[`padding${side}` as 'paddingTop']
          if (!space.includes(px(value))) report(`padding-${side.toLowerCase()} ${value}`)
        }
        for (const gap of ['rowGap', 'columnGap'] as const) {
          if (style[gap] !== 'normal' && !space.includes(px(style[gap]))) report(`${gap} ${style[gap]}`)
        }
        for (const prop of ['color', 'backgroundColor'] as const) {
          if (!allowed.has(style[prop])) report(`${prop} ${style[prop]}`)
        }
        for (const side of sides) {
          const width = style[`border${side}Width` as 'borderTopWidth']
          const colour = style[`border${side}Color` as 'borderTopColor']
          if (px(width) > 0 && !allowed.has(colour)) report(`border-${side.toLowerCase()} colour ${colour}`)
        }
      }
      return problems
    },
    { names: TOKEN_COLOURS, font: FONT_PX, space: SPACE_PX, radius: radii, scope }
  )
}

// The page cases and the component cases are registered from two spec files, so Playwright's --shard (an even count of
// tests per shard, in file order) spreads the slow audit tests over the E2E shards (#576).
export function registerPageAudit(pages: typeof MIGRATED) {
  test.describe('UI audit', () => {
    test.setTimeout(180_000)
    mkdirSync(OUT, { recursive: true })

  for (const pageInfo of pages) {
    for (const c of CASES) {
      test(`${pageInfo.name} at ${c.name}`, async ({ browser, request }) => {
        const { context, page } = await openPage(browser, request, pageInfo.path, c, { drafts: pageInfo.drafts, menu: pageInfo.menu, skin: pageInfo.skin, kit: pageInfo.kit, signedOut: pageInfo.signedOut, noHeading: pageInfo.noHeading, viewAs: pageInfo.viewAs, rules: pageInfo.rules, markers: pageInfo.markers })
        try {
          if (pageInfo.wait) await expect(page.locator(pageInfo.wait).first()).toBeVisible()
          // No horizontal scroll (plan: scrollWidth <= innerWidth).
          const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }))
          expect(widths.scroll, 'horizontal scroll').toBeLessThanOrEqual(widths.inner)

          // Guards: the checks below must see something, or a green run would prove nothing.
          expect(await page.locator('[class*="ui-"]').count(), 'ui- elements on the page').toBeGreaterThan(0)

          if (c.width < 800) {
            expect(await page.locator('button, a').count(), 'controls on the page').toBeGreaterThan(0)
            expect(await smallTargets(page), 'targets under 44 x 44').toEqual([])
          }

          expect(await scaleAndColourProblems(page, undefined, pageInfo.skin ? RADIUS_PX_RARE : RADIUS_PX), 'ui- elements off the scale or the theme colours').toEqual([])

          // Text links keep their underline unless they differ from the body text in colour (WCAG 1.4.1, #406 light look).
          expect(await plainTextLinks(page), 'links that look like plain text').toEqual([])

          // The admin's Look switch on a phone: each option is at most 44 px tall, so its label does not take a third line (#406).
          if (pageInfo.path === '/admin/flags' && c.width < 800) {
            const heights = await page.getByRole('group', { name: 'Look' }).locator('.ui-segmented__option').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
            expect(heights.length, 'Look options').toBe(2)
            expect(heights.filter((h) => h > 44), 'Look options taller than 44 px').toEqual([])
          }

          // A field in a column is as tall as its label, control and help: no empty band under it (#551, the users search).
          expect(await tallFields(page), 'fields taller than their content').toEqual([])

          if (pageInfo.viewAs) await expect(page.getByRole('status').filter({ hasText: 'Viewing as' })).toBeVisible()

          // The admin menu marks the open page, and only that one, with a visible background (#551).
          if (pageInfo.path.startsWith('/admin')) {
            const current = page.getByRole('navigation', { name: 'Admin pages' }).locator('[aria-current="page"]')
            await expect(current).toHaveCount(1)
            expect(await current.evaluate((el) => getComputedStyle(el).backgroundColor), 'the open page is marked').not.toBe('rgba(0, 0, 0, 0)')
          }

          const axe = await audit(page).withTags(AXE_TAGS).disableRules(AXE_DISABLED).analyze()
          const serious = axe.violations
            .filter((v) => v.impact === 'serious' || v.impact === 'critical')
            .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
          expect(axe.passes.length, 'axe rules that passed').toBeGreaterThan(0)
          expect(serious, 'axe serious or critical').toEqual([])

          await page.screenshot({ path: path.join(OUT, `${pageInfo.name}-${c.name}.png`), fullPage: true })
        } finally {
          await context.close()
        }
      })
    }
  }
  })
}

export function registerComponentAudit() {
  test.describe('UI audit', () => {
    test.setTimeout(180_000)
    mkdirSync(OUT, { recursive: true })

  // The confirm dialog (plan task U5): delete asks on the draft list. Checks the dialog on its own (the list behind it is
  // not migrated yet): scale and colours, axe, 44 px buttons on phones, then the keyboard (focus on Cancel, Tab stays inside,
  // Escape closes, focus returns to the opener). The draft title is Hebrew, so the RTL pass shows real Hebrew text.
  for (const c of CASES) {
    test(`delete dialog at ${c.name}`, async ({ browser, request }) => {
      const { context, page } = await openPage(browser, request, '/', c, { heading: 'Your threads', drafts: [{ title: 'שרשור לדוגמה', posts: [{ id: 'h1', text: 'טקסט בעברית', images: [], embeddedTweet: null }] }] })
      try {
        const opener = page.getByRole('button', { name: 'Delete draft' }).first()
        await opener.click()
        const dialog = page.getByRole('dialog', { name: 'Delete this draft?' })
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText('Are you sure you want to delete this draft?')
        await expect(page.locator('#root')).toHaveAttribute('inert', '')
        await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()

        const box = await dialog.boundingBox()
        expect(box!.width, 'dialog fits the screen').toBeLessThanOrEqual(c.width)
        if (c.width < 800) {
          const small = await page.evaluate(() => [...document.querySelectorAll('.ui-dialog button')].map((el) => el.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length)
          expect(small, 'dialog buttons under 44 x 44').toBe(0)
        }
        expect(await scaleAndColourProblems(page, '.ui-dialog, .ui-dialog [class*="ui-"]'), 'dialog off the scale or the theme colours').toEqual([])
        const axe = await audit(page).include('.ui-dialog').withTags(AXE_TAGS).disableRules(AXE_DISABLED).analyze()
        const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
        expect(serious, 'axe serious or critical in the dialog').toEqual([])
        await page.screenshot({ path: path.join(OUT, `dialog-delete-${c.name}.png`) })

        // Tab stays inside the dialog, both ways.
        for (let i = 0; i < 3; i++) {
          await page.keyboard.press('Tab')
          expect(await page.evaluate(() => !!document.activeElement?.closest('.ui-dialog')), 'focus inside the dialog').toBe(true)
        }
        await page.keyboard.press('Shift+Tab')
        expect(await page.evaluate(() => !!document.activeElement?.closest('.ui-dialog')), 'focus inside after Shift+Tab').toBe(true)

        // Escape closes it, deletes nothing and gives focus back to the button that opened it.
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(page.locator('#root')).not.toHaveAttribute('inert', '')
        await expect(opener).toBeFocused()
        await expect(page.getByText('שרשור לדוגמה')).toBeVisible()
      } finally {
        await context.close()
      }
    })
  }

  // Rare UI's delete button (feature flag "Components", #406): the open panel on its own. Cancel has focus, both
  // choices are 44 px on phones, scale and colours, axe, then Escape keeps the draft and gives focus back.
  for (const c of CASES) {
    test(`rare delete button at ${c.name}`, async ({ browser, request }) => {
      const { context, page } = await openPage(browser, request, '/', c, { kit: 'rare', drafts: [{ title: 'שרשור לדוגמה', posts: [{ id: 'h1', text: 'טקסט בעברית', images: [], embeddedTweet: null }] }] })
      try {
        const opener = page.getByRole('button', { name: 'Delete draft', expanded: false }).first()
        await opener.click()
        const panel = page.getByRole('group', { name: 'Delete this draft?' })
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('button', { name: 'Cancel' })).toBeFocused()
        const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }))
        expect(widths.scroll, 'horizontal scroll with the panel open').toBeLessThanOrEqual(widths.inner)
        if (c.width < 800) expect(await smallTargets(page), 'targets under 44 x 44').toEqual([])
        expect(await scaleAndColourProblems(page, '.ui-rare-delete, .ui-rare-delete [class*="ui-"]'), 'delete button off the scale or the theme colours').toEqual([])
        const axe = await audit(page).include('.ui-rare-delete').withTags(AXE_TAGS).disableRules(AXE_DISABLED).analyze()
        const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
        expect(serious, 'axe serious or critical in the delete button').toEqual([])
        await page.screenshot({ path: path.join(OUT, `rare-delete-${c.name}.png`) })

        await page.keyboard.press('Escape')
        await expect(panel).toHaveCount(0)
        await expect(opener).toBeFocused()
        await expect(page.getByText('שרשור לדוגמה')).toBeVisible()
      } finally {
        await context.close()
      }
    })
  }

  // Rare UI's animated counter (feature flag "Components", #406): the 280-character count of a 290-character Hebrew
  // post. The number is read once (sr-only); the rolling digits are hidden; nothing is a live region; the digits stay
  // left to right; scale and colours, axe, no horizontal scroll.
  for (const c of CASES) {
    test(`rare counter at ${c.name}`, async ({ browser, request }) => {
      const { context, page } = await openPage(browser, request, '/draft/:first', c, { kit: 'rare', drafts: [{ title: 'מונה לדוגמה', allow_long: true, posts: [{ id: 'k1', text: 'א'.repeat(290), images: [], embeddedTweet: null }] }] })
      try {
        const counter = page.locator('.ui-rare-counter').first()
        await expect(counter).toBeVisible()
        await expect(counter.locator('.sr-only')).toHaveText('290')
        await expect(page.locator('.char-counter').first()).toContainText('(10 over)')
        await expect(page.locator('.ui-rare-counter [aria-live], .ui-rare-counter [role="status"], .ui-rare-counter [role="alert"]')).toHaveCount(0)
        const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }))
        expect(widths.scroll, 'horizontal scroll with the counter').toBeLessThanOrEqual(widths.inner)
        expect(await scaleAndColourProblems(page, '.ui-rare-counter, .ui-rare-counter [class*="ui-"]'), 'counter off the scale or the theme colours').toEqual([])
        const axe = await audit(page).include('.char-counter').withTags(AXE_TAGS).disableRules(AXE_DISABLED).analyze()
        const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
        expect(serious, 'axe serious or critical in the counter').toEqual([])
        await page.screenshot({ path: path.join(OUT, `rare-counter-${c.name}.png`) })
      } finally {
        await context.close()
      }
    })
  }

  // Rare UI's toast (feature flag "Components", #406): a refused copy from the Export menu shows the danger toast. It
  // stays until its close button is pressed; the close button is 44 px and visible on a phone; the stack sits in the
  // bottom half of the screen; role=alert; scale and colours, axe, and the Hebrew draft in right-to-left at 390 px.
  for (const c of CASES) {
    test(`rare toast at ${c.name}`, async ({ browser, request }) => {
      const { context, page } = await openPage(browser, request, '/draft/:first', c, { kit: 'rare', drafts: [{ title: 'הודעה לדוגמה', posts: [{ id: 't1', text: 'טקסט בעברית', images: [], embeddedTweet: null }] }] })
      try {
        await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('refused')) } }))
        await page.getByRole('button', { name: 'Export', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Copy all text' }).click()
        const toast = page.locator('.ui-rare-toast')
        await expect(toast).toBeVisible()
        // toBeVisible() counts opacity 0 as visible: the stack's own item must be fully opaque, so the toast can be seen
        await expect.poll(() => toast.evaluate((el) => getComputedStyle(el.closest('[data-sonner-toast]')).opacity), 'toast faded out').toBe('1')
        await expect(toast).toHaveAttribute('role', 'alert')
        await expect(toast).toContainText('Failed to copy to clipboard')
        const close = toast.getByRole('button', { name: 'Close message' })
        await expect(close).toBeVisible()
        const box = await close.boundingBox()
        expect(box && box.width >= 44 && box.height >= 44, 'close button under 44 x 44').toBe(true)
        const bottom = await toast.evaluate((el) => ({ bottom: el.getBoundingClientRect().bottom, top: el.getBoundingClientRect().top, height: window.innerHeight }))
        expect(bottom.bottom, 'toast below the screen middle and inside the screen').toBeGreaterThan(bottom.height / 2)
        expect(bottom.bottom, 'toast under the bottom edge').toBeLessThanOrEqual(bottom.height)
        if (c.width < 800) expect(await smallTargets(page), 'targets under 44 x 44').toEqual([])
        expect(await scaleAndColourProblems(page, '.ui-rare-toast, .ui-rare-toast [class*="ui-"]'), 'toast off the scale or the theme colours').toEqual([])
        const axe = await audit(page).include('.ui-rare-toast').withTags(AXE_TAGS).disableRules(AXE_DISABLED).analyze()
        const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
        expect(serious, 'axe serious or critical in the toast').toEqual([])
        await page.screenshot({ path: path.join(OUT, `rare-toast-${c.name}.png`) })
        await close.click()
        await expect(toast).toHaveCount(0)
      } finally {
        await context.close()
      }
    })
  }
  })
}
