// Screenshot harness for UI work (plan Task 6.0). Not part of the default run: `npm run screens`.
//
// Needs the built app and the local API:
//   npm run build && npm run preview -- --port 4173   # the app, http://localhost:4173 (proxies /api)
//   npm run dev:api                                   # the API, http://127.0.0.1:8787
// Use the built app, not `npm run dev`: in development React StrictMode runs the preview effect
// twice, and the second request hits the one-use share link and gets 410.
// Writes test-results/screens/<width>/<name>.png for 390 px and 1280 px wide:
// login, login-suspended, drafts-empty, drafts-three, editor, editor-mark-mode (flag marks), editor-export-menu, editor-bar-hidden (phones only), preview, share, tokens, apps, rules, rule-new, rule-preset (flag writing_rules), changelog,
// dialog-delete, dialog-revoke, toast-copied (plan U5), consent-signed-out and consent (the OAuth approval pages, plan T3).
// Under 800 px wide, each shot also writes <name>-viewport.png: what is on the screen, with the fixed bar.
//
// Signed-in pages use a dev API token (POST /api/dev/token), sent as a bearer header on /api calls.
// Nothing here is stored; the data is created in the local API.

import { expect, test, type Browser, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const BASE = process.env.XT_BASE_URL ?? 'http://localhost:4173'
const ORIGIN = new URL(BASE).origin
const WIDTHS = [390, 1280]
// XT_SKIN=rare takes the shots with the Rare UI look (feature flag, admin only: Admin > Feature flags) into test-results/screens-rare.
const SKIN = process.env.XT_SKIN === 'rare' ? 'rare' : null
const OUT = path.join('test-results', SKIN ? `screens-${SKIN}` : 'screens')
// The dev API checks the Origin of cookie POSTs against its own address; the preview (4173) is proxied to it.
// A POST sent from the preview origin is therefore re-sent with the API origin (same trick as app-menu.spec.ts).
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' || ORIGIN === 'http://localhost:4173' ? 'http://127.0.0.1:8787' : ORIGIN

async function devToken(request: APIRequestContext, login: string, admin = false): Promise<string> {
  const res = await request.post(`${BASE}/api/dev/token`, { data: { login, admin } })
  expect(res.ok()).toBeTruthy()
  return (await res.json()).token as string
}

async function apiJson<T>(request: APIRequestContext, token: string, method: 'GET' | 'POST', route: string, data?: unknown): Promise<T> {
  const res = await request.fetch(`${BASE}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
    data
  })
  expect(res.ok(), `${method} ${route} -> ${res.status()}`).toBeTruthy()
  return (await res.json()) as T
}

async function sessionCookie(request: APIRequestContext, login: string): Promise<string> {
  const res = await request.post(`${BASE}/api/dev/session`, { data: { login } })
  expect(res.ok()).toBeTruthy()
  const cookie = res.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
  expect(cookie).toBeTruthy()
  return cookie!
}

function threePosts(imageUrl: string) {
  return [
    { id: 'p1', text: 'Opening post: what this thread is about and why it matters.', images: [], embeddedTweet: null },
    { id: 'p2', text: 'Second post with an image attached.', images: [imageUrl], embeddedTweet: null },
    { id: 'p3', text: 'Closing post with the takeaway for readers.', images: [], embeddedTweet: null }
  ]
}

async function shoot(
  browser: Browser,
  width: number,
  name: string,
  pagePath: string,
  options: { token?: string; cookie?: string; theme?: 'dark'; ready?: (page: Page) => Locator; before?: (page: Page) => Promise<void>; viewportOnly?: boolean; viewAs?: boolean; marks?: boolean; bots?: boolean } = {}
) {
  const context = await browser.newContext({
    viewport: { width, height: width < 800 ? 844 : 800 },
    serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write']
  })
  if (options.token) {
    const bearer = `Bearer ${options.token}`
    await context.route(`${ORIGIN}/**`, (route) => {
      const pathname = new URL(route.request().url()).pathname
      // The "Viewing as" bar (#291): the session answer carries view_as, as the server's does while the admin views a user.
      if (options.viewAs && pathname === '/api/auth/me') {
        return route.fetch({ headers: { ...route.request().headers(), authorization: bearer } }).then(async (res) => {
          const body = await res.json()
          const view_as = { login: 'alice', user_id: 'screens-view-as', expires_at: '2099-01-01T00:00:00.000Z' }
          return route.fulfill({ response: res, json: { ...body, user: { ...body.user, role: 'admin', view_as } } })
        })
      }
      if (pathname.startsWith('/api/')) {
        return route.continue({ headers: { ...route.request().headers(), authorization: bearer } })
      }
      return route.continue()
    })
  }
  if (options.token && SKIN) {
    // The look is the admin's (#483): answer as the admin with the requested look, as the UI audit does.
    await context.route(`${ORIGIN}/api/auth/me`, async (route) => {
      const res = await route.fetch({ headers: { ...route.request().headers(), authorization: `Bearer ${options.token}` } })
      const body = await res.json()
      return route.fulfill({ response: res, json: { ...body, user: body.user && { ...body.user, role: 'admin', flags: { look: SKIN, components: 'default' } } } })
    })
    await context.route(`${ORIGIN}/api/admin/flags`, (route) =>
      route.fulfill({ json: { flags: [{ name: 'look', value: SKIN }, { name: 'components', value: 'default' }] } })
    )
  }
  if (options.token && options.marks) {
    if (options.bots) {
      await context.route('**/api/bot-hooks', route => route.fulfill({ json: { hooks: [{ id: 'editor', label: 'Editor', is_default: true }] } }))
      await context.route('**/marks/deliveries', route => route.fulfill({ json: { deliveries: [] } }))
      await context.route('**/api/drafts/*/marks', route => route.fulfill({ json: { marks: [
        { id: 'a', post_id: 'start', target: 'post', kind: 'post_length', note: 'Add five characters', quote: '' }
      ] } }))
    }
    await context.route(`${ORIGIN}/api/auth/me`, async (route) => {
      const res = await route.fetch({ headers: { ...route.request().headers(), authorization: `Bearer ${options.token}` } })
      const body = await res.json()
      return route.fulfill({ response: res, json: { ...body, user: body.user && { ...body.user, flags: { ...body.user.flags, marks: 'on', ...(options.bots && { mark_hooks: 'on' }) } } } })
    })
  }
  if (options.cookie) {
    // Creating a token needs a browser session (cookie), so POSTs go out with the API origin.
    await context.addCookies([{ name: 'xt_session', value: options.cookie, url: BASE }])
    await context.route(`${ORIGIN}/api/**`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const response = await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN }, maxRedirects: 0 })
      return route.fulfill({ response })
    })
  }
  const page = await context.newPage()
  if (options.theme) await page.addInitScript((value) => localStorage.setItem('xt-theme', value), options.theme)
  if (SKIN) await page.addInitScript((value) => localStorage.setItem('xt-skin', value), SKIN)
  if (options.marks) await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
  await page.goto(`${BASE}${pagePath}`, { waitUntil: 'networkidle' })
  if (options.ready) await options.ready(page).first().waitFor({ timeout: 15_000 })
  if (options.before) await options.before(page)
  const dir = path.join(OUT, String(width))
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: !options.viewportOnly })
  if (width < 800) await page.screenshot({ path: path.join(dir, `${name}-viewport.png`), fullPage: false })
  await context.close()
}

test.describe('screens', () => {
  for (const width of WIDTHS) {
    test(`captures focused writing and mark review at ${width}px`, async ({ browser, request }) => {
      const token = await devToken(request, `screens-focus-${width}-${Date.now()}`)
      const posts = [
        { id: 'start', text: 'I map the thread before I start.', images: [], embeddedTweet: null },
        { id: 'middle', text: 'את הפתיחה אשמור לסוף. Keep the names and dates.', images: [], embeddedTweet: null },
        { id: 'end', text: 'One last read before I send it.', images: [], embeddedTweet: null }
      ]
      const { draft } = await apiJson<{ draft: { id: string } }>(request, token, 'POST', '/api/drafts', { title: 'Mapping a thread', posts })
      const path = `/draft/${draft.id}`
      for (const theme of [undefined, 'dark'] as const) {
        const name = theme ? '-dark' : ''
        await shoot(browser, width, 'editor-focus' + name, path, {
          token, theme, viewportOnly: true,
          before: async page => {
            await page.getByRole('button', { name: 'Focus post 2', exact: true }).click()
            await page.getByRole('button', { name: 'Return to draft' }).waitFor()
          }
        })
        await shoot(browser, width, 'editor-mark-go' + name, path, {
          token, theme, marks: true, bots: true, viewportOnly: true,
          ready: page => page.getByText('1 selected')
        })
        await shoot(browser, width, 'editor-post-length' + name, path, {
          token, theme, marks: true, viewportOnly: true,
          before: async page => {
            await page.getByRole('button', { name: /Mark length of post 1,/ }).click()
            await page.getByLabel('Length request').fill('Add five characters')
          }
        })
        await shoot(browser, width, 'editor-review' + name, path, {
          token, theme, marks: true, viewportOnly: true,
          before: async page => {
            const marks = [
              { id: 'a', post_id: 'start', kind: 'voice', quote: 'map the thread', start: 2, end: 16, note: 'Keep my opening line as written.' },
              { id: 'b', post_id: 'middle', kind: 'hebrew', quote: 'הפתיחה', start: 3, end: 9, note: 'בלי לשנות את השמות' }
            ]
            await page.route(`**/api/drafts/${draft.id}/marks`, route => route.fulfill({ json: { marks } }))
            await page.reload()
            await page.getByRole('button', { name: 'Review 2 marks' }).click()
            await page.getByRole('complementary', { name: 'Review marks' }).waitFor()
          }
        })
      }
    })

    test(`captures every screen at ${width}px`, async ({ browser, request }) => {
      test.setTimeout(180_000)

      // A fresh login per run and width, so drafts from earlier runs or the other viewport never show up.
      const run = `${width}-${Date.now()}`
      const owner = await devToken(request, `screens-owner-${run}`)
      const empty = await devToken(request, `screens-empty-${run}`)
      // The changelog is admin only (#368) and lives in the admin area, which needs the admin's browser session (#484).
      const adminSession = await request.post(`${BASE}/api/dev/session`, { data: { login: 'screens-admin', admin: true } })
      const adminCookie = adminSession.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
      expect(adminCookie).toBeTruthy()

      // Empty list: a user with no drafts.
      await shoot(browser, width, 'drafts-empty', '/', { token: empty })
      await shoot(browser, width, 'drafts-empty-dark', '/', { token: empty, theme: 'dark', ready: (p) => p.getByRole('button', { name: 'New draft' }) })

      // Three drafts for the owner; the editor draft has three posts, one with an image.
      const imageUrl = `${BASE}/pwa-192x192.png`
      const drafts = [
        { title: 'Launch thread', posts: threePosts(imageUrl) },
        { title: 'Weekly notes', posts: [{ id: 'n1', text: 'Notes for the week.', images: [], embeddedTweet: null }] },
        { title: 'Ideas', posts: [{ id: 'i1', text: 'An idea worth a thread.', images: [], embeddedTweet: null }] }
      ]
      const created: { draft: { id: string } }[] = []
      for (const draft of drafts) {
        created.push(await apiJson(request, owner, 'POST', '/api/drafts', draft))
      }
      const editorId = created[0].draft.id

      await shoot(browser, width, 'login', '/')
      await shoot(browser, width, 'login-suspended', '/?suspended=1', { ready: (p) => p.getByRole('alert').getByText('This account is suspended.') })
      await shoot(browser, width, 'drafts-three', '/', { token: owner, ready: (p) => p.getByText('Launch thread') })
      await shoot(browser, width, 'drafts-three-dark', '/', { token: owner, theme: 'dark', ready: (p) => p.getByText('Launch thread') })

      // The draft list with a Hebrew title (plan T6): the Drafts tab, and the Published tab with one published draft.
      const hebrew = await devToken(request, `screens-hebrew-${run}`)
      const hebrewPublished = await apiJson<{ draft: { id: string } }>(request, hebrew, 'POST', '/api/drafts', {
        title: 'שרשור שפורסם',
        posts: [{ id: 'hp1', text: 'טקסט בעברית לדוגמה', images: [], embeddedTweet: null }]
      })
      await apiJson(request, hebrew, 'POST', `/api/drafts/${hebrewPublished.draft.id}/publish`)
      await apiJson(request, hebrew, 'POST', '/api/drafts', {
        title: 'טיוטה חדשה',
        posts: [{ id: 'hd1', text: 'עוד טקסט בעברית', images: [], embeddedTweet: null }]
      })
      const showPublished = async (p: Page) => {
        await p.getByRole('tab', { name: 'Published (1)' }).click()
        await p.getByText('שרשור שפורסם').waitFor()
      }
      await shoot(browser, width, 'drafts-hebrew', '/', { token: hebrew, ready: (p) => p.getByText('טיוטה חדשה') })
      await shoot(browser, width, 'drafts-hebrew-dark', '/', { token: hebrew, theme: 'dark', ready: (p) => p.getByText('טיוטה חדשה') })
      await shoot(browser, width, 'drafts-published', '/', { token: hebrew, ready: (p) => p.getByText('טיוטה חדשה'), before: showPublished })
      await shoot(browser, width, 'drafts-published-dark', '/', { token: hebrew, theme: 'dark', ready: (p) => p.getByText('טיוטה חדשה'), before: showPublished })
      // Mark mode (flag marks, docs/plans/draft-marks.md Task 4): the read-only posts and the colour toolbar, light, dark and in Hebrew.
      const markUser = await devToken(request, `screens-marks-${run}`)
      const markHebrew = await apiJson<{ draft: { id: string } }>(request, markUser, 'POST', '/api/drafts', {
        title: 'שרשור בעברית',
        posts: [
          { id: 'mk1', text: 'GitHub הוא מקום טוב לשמור קוד, ואני כותב שם כל יום.', images: [], embeddedTweet: null },
          { id: 'mk2', text: 'המשך השרשור בעברית, עם (סוגריים) וצה"ל.', images: [], embeddedTweet: null }
        ]
      })
      const markReady = (p: Page) => p.getByRole('group', { name: 'Mark colour' })
      await shoot(browser, width, 'editor-mark-mode', `/draft/${editorId}`, { token: owner, marks: true, ready: markReady })
      await shoot(browser, width, 'editor-mark-mode-dark', `/draft/${editorId}`, { token: owner, marks: true, theme: 'dark', ready: markReady })
      await shoot(browser, width, 'editor-mark-mode-hebrew', `/draft/${markHebrew.draft.id}`, { token: markUser, marks: true, ready: markReady })

      // The editor's posts over the limit and in Hebrew (plan T9). Their own user, so no other scene's list changes.
      const editorUser = await devToken(request, `screens-editor-${run}`)
      const overLimit = await apiJson<{ draft: { id: string } }>(request, editorUser, 'POST', '/api/drafts', {
        title: 'Over the limit',
        posts: [
          { id: 'ol1', text: 'A post well within the limit.', images: [], embeddedTweet: null },
          { id: 'ol2', text: 'A longer post. '.repeat(20), images: [], embeddedTweet: null }
        ]
      })
      const hebrewEditor = await apiJson<{ draft: { id: string } }>(request, editorUser, 'POST', '/api/drafts', {
        title: 'שרשור בעברית',
        posts: [
          { id: 'hb1', text: 'טקסט בעברית לדוגמה, והשרשור ממשיך כאן.', images: [], embeddedTweet: null },
          { id: 'hb2', text: 'המשך השרשור בעברית.', images: [], embeddedTweet: null }
        ]
      })
      await shoot(browser, width, 'editor-over-limit', `/draft/${overLimit.draft.id}`, { token: editorUser, ready: (p) => p.getByLabel('Draft title') })
      await shoot(browser, width, 'editor-over-limit-dark', `/draft/${overLimit.draft.id}`, { token: editorUser, theme: 'dark', ready: (p) => p.getByLabel('Draft title') })
      await shoot(browser, width, 'editor-hebrew', `/draft/${hebrewEditor.draft.id}`, { token: editorUser, ready: (p) => p.getByLabel('Draft title') })
      await shoot(browser, width, 'editor-hebrew-dark', `/draft/${hebrewEditor.draft.id}`, { token: editorUser, theme: 'dark', ready: (p) => p.getByLabel('Draft title') })

      await shoot(browser, width, 'editor', `/draft/${editorId}`, { token: owner, ready: (p) => p.getByLabel('Draft title') })
      await shoot(browser, width, 'editor-dark', `/draft/${editorId}`, { token: owner, theme: 'dark', ready: (p) => p.getByLabel('Draft title') })
      await shoot(browser, width, 'editor-export-menu', `/draft/${editorId}`, {
        token: owner,
        ready: (p) => p.getByLabel('Draft title'),
        before: async (p) => {
          await p.getByRole('button', { name: 'Export' }).click()
          await p.getByText('Copy with numbers').waitFor()
        }
      })
      await shoot(browser, width, 'editor-export-menu-dark', `/draft/${editorId}`, {
        token: owner,
        theme: 'dark',
        ready: (p) => p.getByLabel('Draft title'),
        before: async (p) => {
          await p.getByRole('button', { name: 'Export' }).click()
          await p.getByText('Copy with numbers').waitFor()
        }
      })
      // The share menu: its lifetimes list (plan T8), light and dark.
      const openShare = async (p: Page) => {
        await p.getByRole('button', { name: 'Share', exact: true }).click()
        await p.getByRole('menuitem', { name: '1 hour (default)' }).waitFor()
      }
      await shoot(browser, width, 'editor-share-menu', `/draft/${editorId}`, { token: owner, ready: (p) => p.getByLabel('Draft title'), before: openShare })
      await shoot(browser, width, 'editor-share-menu-dark', `/draft/${editorId}`, { token: owner, theme: 'dark', ready: (p) => p.getByLabel('Draft title'), before: openShare })
      // The hide control exists on phones only (wide screens have no fixed bar).
      if (width < 800) {
        await shoot(browser, width, 'editor-bar-hidden', `/draft/${editorId}`, {
          token: owner,
          ready: (p) => p.getByLabel('Draft title'),
          before: async (p) => {
            await p.getByRole('button', { name: 'Hide toolbar' }).click()
            await p.getByRole('button', { name: 'Show toolbar' }).waitFor()
          }
        })
      }

      // Preview page and share page each need their own one-use share token.
      const previewToken = (await apiJson<{ token: string }>(request, owner, 'POST', `/api/drafts/${editorId}/share-tokens`)).token
      const shareToken = (await apiJson<{ token: string }>(request, owner, 'POST', `/api/drafts/${editorId}/share-tokens`)).token
      await shoot(browser, width, 'preview', `/x-thread-preview/${previewToken}`, { ready: (p) => p.frameLocator('iframe[title="Thread preview"]').getByText('Opening post') })
      await shoot(browser, width, 'share', `/api/share/${shareToken}.html`, { ready: (p) => p.getByText('Opening post') })

      // The menu drawer: light and dark on both widths.
      const openMenu = async (p: Page) => {
        await p.getByRole('button', { name: 'Menu', exact: true }).click()
        await p.locator('#app-menu').waitFor()
        await p.waitForTimeout(300)
      }
      await shoot(browser, width, 'view-as-bar', '/', { token: owner, viewAs: true, ready: (p) => p.getByRole('status').filter({ hasText: 'Viewing as' }) })
      await shoot(browser, width, 'menu-open', `/draft/${editorId}`, { token: owner, ready: (p) => p.getByLabel('Draft title'), before: openMenu })
      await shoot(browser, width, 'menu-open-dark', `/draft/${editorId}`, { token: owner, theme: 'dark', ready: (p) => p.getByLabel('Draft title'), before: openMenu })

      // The API tokens page (settings-menu.md M12), light and dark; then after a token is created, so the one-time box shows.
      const tokensReady = (p: Page) => p.getByRole('heading', { name: 'API tokens', level: 1 })
      const cookie = await sessionCookie(request, `screens-tokens-${width}-${run}`)
      const createToken = async (p: Page) => {
        await p.getByLabel('Token name').fill('Screens check')
        await p.getByRole('button', { name: 'Create token' }).click()
        await p.getByRole('status').filter({ hasText: 'Copy this token now.' }).locator('code').waitFor()
      }
      await shoot(browser, width, 'tokens', '/settings/tokens', { token: owner, ready: tokensReady })
      await shoot(browser, width, 'tokens-dark', '/settings/tokens', { token: owner, theme: 'dark', ready: tokensReady })
      await shoot(browser, width, 'tokens-created', '/settings/tokens', { cookie, ready: tokensReady, before: createToken })
      await shoot(browser, width, 'tokens-created-dark', '/settings/tokens', { cookie, theme: 'dark', ready: tokensReady, before: createToken })

    })


    // The dialogs and toasts (plan U5), the settings and admin pages (T4, #337, U2). Its own test, so each capture stays
    // within its own time budget (#328, Opus ruling). Own data: a draft to delete or copy, and sessions.
    test(`captures the dialog, settings and admin screens at ${width}px`, async ({ browser, request }) => {
      test.setTimeout(180_000) // the same budget as the other capture tests
      const run = `dialogs-${width}-${Date.now()}`
      const owner = await devToken(request, `screens-dialogs-${run}`)
      const created: { draft: { id: string } } = await apiJson(request, owner, 'POST', '/api/drafts', {
        title: 'Launch thread',
        posts: [{ id: 'l1', text: 'Opening post of the dialog screens', images: [], embeddedTweet: null }]
      })
      const editorId = created.draft.id
      const adminSession = await request.post(`${BASE}/api/dev/session`, { data: { login: 'screens-admin', admin: true } })
      const adminCookie = adminSession.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
      expect(adminCookie).toBeTruthy()
      const cookie = await sessionCookie(request, `screens-dialogs-tokens-${width}-${run}`)
      const tokensReady = (p: Page) => p.getByRole('heading', { name: 'API tokens', level: 1 })
      const createToken = async (p: Page) => {
        await p.getByLabel('Token name').fill('Screens check')
        await p.getByRole('button', { name: 'Create token' }).click()
        await p.getByRole('status').filter({ hasText: 'Copy this token now.' }).locator('code').waitFor()
      }

      // Dialog and Toast (plan U5), light and dark: delete asks on the draft list, revoke asks on API tokens, a toast after Copy.
      const openDelete = async (p: Page) => {
        await p.getByRole('button', { name: 'Delete draft' }).first().click()
        await p.getByRole('dialog', { name: 'Delete this draft?' }).or(p.getByRole('group', { name: 'Delete this draft?' })).first().waitFor()
        await p.waitForTimeout(400)
      }
      const openRevoke = async (p: Page) => {
        await createToken(p)
        await p.getByRole('button', { name: 'Revoke token' }).first().click()
        await p.getByRole('dialog', { name: 'Revoke this token?' }).or(p.getByRole('group', { name: 'Revoke this token?' })).first().waitFor()
        await p.waitForTimeout(400)
      }
      const copyThread = async (p: Page) => {
        await p.getByRole('button', { name: 'Export' }).click()
        await p.getByRole('menuitem', { name: 'Copy all text' }).click()
        await p.getByRole('status').filter({ hasText: 'Thread copied!' }).waitFor()
        await p.waitForTimeout(400)
      }
      const draftsReady = (p: Page) => p.getByText('Launch thread')
      await shoot(browser, width, 'dialog-delete', '/', { token: owner, ready: draftsReady, viewportOnly: true, before: openDelete })
      await shoot(browser, width, 'dialog-delete-dark', '/', { token: owner, theme: 'dark', ready: draftsReady, viewportOnly: true, before: openDelete })
      await shoot(browser, width, 'dialog-revoke', '/settings/tokens', { cookie, ready: tokensReady, viewportOnly: true, before: openRevoke })
      await shoot(browser, width, 'dialog-revoke-dark', '/settings/tokens', { cookie, theme: 'dark', ready: tokensReady, viewportOnly: true, before: openRevoke })
      await shoot(browser, width, 'toast-copied', `/draft/${editorId}`, { token: owner, ready: (p) => p.getByLabel('Draft title'), viewportOnly: true, before: copyThread })
      await shoot(browser, width, 'toast-copied-dark', `/draft/${editorId}`, { token: owner, theme: 'dark', ready: (p) => p.getByLabel('Draft title'), viewportOnly: true, before: copyThread })

      // The writing rules (flag writing_rules, #1053), light and dark: the list and the form.
      const flagOn = await request.post(`${BASE}/api/admin/flags`, { data: { name: 'writing_rules', value: 'on' }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${adminCookie}`, 'x-xt-admin': '1' } })
      expect(flagOn.ok()).toBeTruthy()
      for (const theme of [undefined, 'dark'] as const) {
        const suffix = theme ? '-dark' : ''
        await shoot(browser, width, `rules${suffix}`, '/settings/rules', { cookie: adminCookie, theme, ready: (p) => p.getByRole('switch') })
        await shoot(browser, width, `rule-new${suffix}`, '/settings/rules/new', { cookie: adminCookie, theme, ready: (p) => p.getByLabel('Name') })
        await shoot(browser, width, `rule-preset${suffix}`, '/settings/rules/preset', { cookie: adminCookie, theme, ready: (p) => p.getByRole('checkbox').first() })
      }

      // The Connected apps page (plan T4), light and dark.
      const appsReady = (p: Page) => p.getByRole('heading', { name: 'Connected apps', level: 1 })
      await shoot(browser, width, 'apps', '/settings/apps', { token: owner, ready: appsReady })
      await shoot(browser, width, 'apps-dark', '/settings/apps', { token: owner, theme: 'dark', ready: appsReady })

      // The changelog page (settings-menu.md Task 6): light at both widths, dark on phones.
      const changelogReady = (p: Page) => p.locator('article').first()
      await shoot(browser, width, 'changelog', '/admin/changelog', { cookie: adminCookie!, ready: changelogReady })
      await shoot(browser, width, 'changelog-dark', '/admin/changelog', { cookie: adminCookie!, theme: 'dark', ready: changelogReady })

      // The admin metrics page (#337): light and dark at both widths.
      const metricsReady = (p: Page) => p.getByRole('heading', { name: 'All routes' })
      await shoot(browser, width, 'admin-metrics', '/admin/metrics', { cookie: adminCookie!, ready: metricsReady })
      await shoot(browser, width, 'admin-metrics-dark', '/admin/metrics', { cookie: adminCookie!, theme: 'dark', ready: metricsReady })

      // The About page (plan U2): light and dark at both widths. Ready once the server's version has loaded.
      const aboutReady = (p: Page) => p.getByRole('heading', { name: 'About', level: 1 })
      const aboutLoaded = async (p: Page) => {
        await p.getByText('Deployed').nth(1).waitFor()
      }
      await shoot(browser, width, 'about', '/about', { token: owner, ready: aboutReady, before: aboutLoaded })
      await shoot(browser, width, 'about-dark', '/about', { token: owner, theme: 'dark', ready: aboutReady, before: aboutLoaded })
    })

    // Task 11: the sign-in page in dark, the screens of a draft that did not open (401, 404), and the shared preview in dark.
    test(`captures the signed-out and draft-error screens at ${width}px`, async ({ browser, request }) => {
      const run = `errors-${width}-${Date.now()}`
      const owner = await devToken(request, `screens-errors-${run}`)
      const created: { draft: { id: string } } = await apiJson(request, owner, 'POST', '/api/drafts', {
        title: 'Draft for the error screens',
        posts: [{ id: 'e1', text: 'Opening post', images: [], embeddedTweet: null }]
      })
      const editorId = created.draft.id

      await shoot(browser, width, 'login-dark', '/', { theme: 'dark', ready: (p) => p.getByRole('button', { name: 'Sign in with GitHub' }) })
      await shoot(browser, width, 'login-suspended-dark', '/?suspended=1', { theme: 'dark', ready: (p) => p.getByRole('alert').getByText('This account is suspended.') })
      await shoot(browser, width, 'editor-401', `/draft/${editorId}`, { ready: (p) => p.getByRole('heading', { name: 'Sign in to open this draft' }) })
      await shoot(browser, width, 'editor-401-dark', `/draft/${editorId}`, { theme: 'dark', ready: (p) => p.getByRole('heading', { name: 'Sign in to open this draft' }) })
      await shoot(browser, width, 'editor-404', `/draft/missing-${run}`, { token: owner, ready: (p) => p.getByRole('heading', { name: 'Draft not found' }) })
      await shoot(browser, width, 'editor-404-dark', `/draft/missing-${run}`, { token: owner, theme: 'dark', ready: (p) => p.getByRole('heading', { name: 'Draft not found' }) })

      // A share link is one use: the dark preview gets its own.
      const previewToken = (await apiJson<{ token: string }>(request, owner, 'POST', `/api/drafts/${editorId}/share-tokens`)).token
      await shoot(browser, width, 'preview-dark', `/x-thread-preview/${previewToken}`, { theme: 'dark', ready: (p) => p.frameLocator('iframe[title="Thread preview"]').getByText('Opening post') })
    })

    // The OAuth approval pages (server HTML, plan T3): signed out, and signed in with a browser session.
    test(`captures the approval pages at ${width}px`, async ({ browser, request }) => {
      const redirect = 'http://localhost:4000/cb'
      const registered = await request.post(`${BASE}/api/oauth/register`, { data: { client_name: 'Grok', redirect_uris: [redirect] } })
      expect(registered.status()).toBe(201)
      const clientId = (await registered.json()).client_id as string
      const challenge = createHash('sha256').update(randomBytes(48).toString('base64url')).digest('base64url')
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirect,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'screens'
      }).toString()
      const dir = path.join(OUT, String(width))
      mkdirSync(dir, { recursive: true })
      const height = width < 800 ? 844 : 800

      const signedOut = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })
      const outPage = await signedOut.newPage()
      await outPage.goto(`${BASE}/api/oauth/authorize?${query}`)
      await outPage.getByRole('heading', { name: 'Sign in to continue' }).waitFor()
      await outPage.screenshot({ path: path.join(dir, 'consent-signed-out.png'), fullPage: true })
      await signedOut.close()

      const login = `screens-consent-${width}-${Date.now()}`
      const session = await request.post(`${BASE}/api/dev/session`, { data: { login } })
      expect(session.ok()).toBeTruthy()
      const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value ?? ''
      const sessionToken = cookie.match(/xt_session=([^;]+)/)?.[1]
      expect(sessionToken).toBeTruthy()
      const signedIn = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })
      await signedIn.addCookies([{ name: 'xt_session', value: sessionToken!, url: BASE }])
      const inPage = await signedIn.newPage()
      await inPage.goto(`${BASE}/api/oauth/authorize?${query}`)
      await inPage.getByRole('button', { name: 'Approve' }).waitFor()
      await inPage.screenshot({ path: path.join(dir, 'consent.png'), fullPage: true })
      await signedIn.close()

      // The same page with the device in dark mode (the consent page follows color-scheme, not the app's theme).
      const dark = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', colorScheme: 'dark' })
      await dark.addCookies([{ name: 'xt_session', value: sessionToken!, url: BASE }])
      const darkPage = await dark.newPage()
      await darkPage.goto(`${BASE}/api/oauth/authorize?${query}`)
      await darkPage.getByRole('button', { name: 'Approve' }).waitFor()
      await darkPage.screenshot({ path: path.join(dir, 'consent-dark.png'), fullPage: true })
      await dark.close()
    })

    // The owner's consent page. The dev session is the owner's id; the page shows nothing about admin.
    test(`captures the owner's consent page at ${width}px`, async ({ browser, request }) => {
      const redirect = 'https://claude.ai/api/mcp/auth_callback'
      const registered = await request.post(`${BASE}/api/oauth/register`, { data: { client_name: 'Claude', redirect_uris: [redirect] } })
      expect(registered.status()).toBe(201)
      const clientId = (await registered.json()).client_id as string
      const challenge = createHash('sha256').update(randomBytes(48).toString('base64url')).digest('base64url')
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirect,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'screens'
      }).toString()
      const session = await request.post(`${BASE}/api/dev/session`, { data: { login: `screens-owner-${width}`, admin: true } })
      expect(session.ok()).toBeTruthy()
      const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
      expect(cookie).toBeTruthy()
      const approve = (p: Page) => p.getByRole('button', { name: 'Approve' })

      await shoot(browser, width, 'consent-admin', `/api/oauth/authorize?${query}`, { cookie: cookie!, ready: approve })
    })

    // The editor's media (plan T10). Its own test: the capture above is at its time budget (#328, Opus ruling).
    test(`captures the editor media screens at ${width}px`, async ({ browser, request }) => {
      const run = `media-${width}-${Date.now()}`
      const editorUser = await devToken(request, `screens-media-${run}`)
      const imageUrl = `${BASE}/pwa-192x192.png`
      // The editor's media (plan T10): a draft with one post of three images, and a draft with one post embedding a tweet.
      // Each screen is a full-page capture, so each scene needs its own draft.
      const mediaDraft = await apiJson<{ draft: { id: string } }>(request, editorUser, 'POST', '/api/drafts', {
        title: 'Media thread',
        posts: [{ id: 'md1', text: 'Three pictures on one post.', images: [imageUrl, imageUrl, imageUrl], embeddedTweet: null }]
      })
      const embedDraft = await apiJson<{ draft: { id: string } }>(request, editorUser, 'POST', '/api/drafts', {
        title: 'Embed thread',
        posts: [{ id: 'ed1', text: 'A post with a tweet embedded.', images: [], embeddedTweet: 'https://x.com/example/status/1' }]
      })
      const openEmoji = async (p: Page) => {
        await p.getByRole('button', { name: 'Add emoji' }).first().click()
        await p.getByRole('dialog', { name: 'Emoji picker' }).waitFor()
      }
      await shoot(browser, width, 'editor-images', `/draft/${mediaDraft.draft.id}`, { token: editorUser, ready: (p) => p.getByRole('img', { name: 'Preview 1' }) })
      await shoot(browser, width, 'editor-images-dark', `/draft/${mediaDraft.draft.id}`, { token: editorUser, theme: 'dark', ready: (p) => p.getByRole('img', { name: 'Preview 1' }) })
      await shoot(browser, width, 'editor-embed', `/draft/${embedDraft.draft.id}`, { token: editorUser, ready: (p) => p.locator('.embedded-tweet-container') })
      await shoot(browser, width, 'editor-embed-dark', `/draft/${embedDraft.draft.id}`, { token: editorUser, theme: 'dark', ready: (p) => p.locator('.embedded-tweet-container') })
      await shoot(browser, width, 'editor-emoji', `/draft/${mediaDraft.draft.id}`, { token: editorUser, ready: (p) => p.getByRole('button', { name: 'Add emoji' }), before: openEmoji })
      await shoot(browser, width, 'editor-emoji-dark', `/draft/${mediaDraft.draft.id}`, { token: editorUser, theme: 'dark', ready: (p) => p.getByRole('button', { name: 'Add emoji' }), before: openEmoji })
    })
  }
})
