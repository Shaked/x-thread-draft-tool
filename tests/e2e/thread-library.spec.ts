import { expect, test, type Page } from '@playwright/test'
import { BASE, writesFromAppOrigin } from './draft-marks-kit'

const origin = new URL(BASE).origin
const headers = { origin: origin === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : origin }
const open = (page: Page, title: string) => page.getByRole('link', { name: title, exact: true })
const panel = (page: Page) => page.getByRole('complementary', { name: 'Continue writing' })

test.use({ serviceWorkers: 'block', hasTouch: true, reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  const session = await page.request.post(`${BASE}/api/dev/session`, { data: { login: `library-${crypto.randomUUID()}` }, headers })
  expect(session.ok()).toBeTruthy()
  await writesFromAppOrigin(page.context())
})

async function draft(page: Page, title: string, published = false) {
  const data = { title, posts: [{ id: 'p1', text: `Start of ${title}`, images: [], embeddedTweet: null }] }
  const response = await page.request.post(`${BASE}/api/drafts`, { data, headers })
  expect(response.ok()).toBeTruthy()
  const created = (await response.json()).draft
  if (published) {
    const publish = await page.request.post(`${BASE}/api/drafts/${created.id}/publish`, { headers })
    expect(publish.ok()).toBeTruthy()
  }
  return created
}

test('a tap on row metadata returns to the same Published row after retrying the list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await draft(page, 'Unpublished')
  for (let i = 0; i < 13; i++) await draft(page, `Archive ${i}`, true)
  await page.route('**/api/drafts?published=true', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }), { times: 1 })
  await page.goto(BASE)
  await expect(page.getByRole('alert')).toContainText('Unavailable')
  await page.getByRole('button', { name: 'Retry' }).tap()
  const published = page.getByRole('tab', { name: 'Published (13)' })
  await published.tap()
  await expect(panel(page)).toHaveCount(0)
  const link = open(page, 'Archive 5')
  const row = page.getByRole('listitem').filter({ has: link })
  await link.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const position = await page.evaluate(() => scrollY)
  expect(position).toBeGreaterThan(0)
  const top = (await link.boundingBox())!.y
  const metadata = (await row.locator('time').boundingBox())!
  await page.touchscreen.tap(metadata.x + 4, metadata.y + 4)
  await page.getByRole('link', { name: 'Back', exact: true }).tap()
  await expect(published).toHaveAttribute('aria-selected', 'true')
  await expect(link).toBeFocused()
  expect(Math.abs((await link.boundingBox())!.y - top)).toBeLessThanOrEqual(1)
  expect(Math.abs((await page.evaluate(() => scrollY)) - position)).toBeLessThanOrEqual(1)
})

test('the side panel follows a keyboard visit, drops a newly locked draft and never appears on phones', async ({ page }) => {
  const first = await draft(page, 'Earlier')
  const second = await draft(page, 'Later')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(BASE)
  await expect(panel(page)).toContainText('Start of Later')
  const link = open(page, 'Earlier')
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${BASE}/draft/${first.id}`)
  await expect(page.locator('textarea.post-textarea').first()).toHaveValue('Start of Earlier')
  await page.goBack()
  await expect(link).toBeFocused()
  await expect(panel(page)).toContainText('Start of Earlier')
  await panel(page).getByRole('link', { name: 'Open draft' }).click()
  await expect(page).toHaveURL(`${BASE}/draft/${first.id}`)
  await expect(page.locator('textarea.post-textarea').first()).toHaveValue('Start of Earlier')
  await page.route('**/api/drafts?published=false', (route) => route.fulfill({ json: {
    drafts: [{ ...first, locked: true, mark_count: 42 }, second]
  } }))
  await page.goBack()
  await expect(open(page, 'Locked draft')).toBeVisible()
  await expect(panel(page)).toContainText('Start of Later')
  await expect(page.locator('main')).not.toContainText(/Earlier|42 marks/)
  await page.setViewportSize({ width: 390, height: 664 })
  await expect(page.locator('aside.ui-thread-library__resume')).toBeHidden()
  await expect(page.getByRole('link', { name: 'Open draft' })).toHaveCount(0)
})

test('a stale delete keeps both rows and a duplicate opens only the new copy', async ({ page }) => {
  const intended = await draft(page, 'First')
  await draft(page, 'Second')
  await page.goto(BASE)
  const row = page.getByRole('listitem').filter({ has: open(page, 'First') })
  await row.getByRole('button', { name: 'Delete draft' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete this draft?' })
  await expect(dialog).toBeVisible()
  const changed = await page.request.patch(`${BASE}/api/drafts/${intended.id}`, {
    data: { title: 'First revised' }, headers: { ...headers, 'if-match': `"${intended.version}"` }
  })
  expect(changed.ok()).toBeTruthy()
  const deletion = page.waitForResponse((response) => response.request().method() === 'DELETE')
  await dialog.getByRole('button', { name: 'Delete draft' }).click()
  const response = await deletion
  expect(response.url()).toBe(`${BASE}/api/drafts/${intended.id}`)
  expect(response.request().headers()['if-match']).toBe(`"${intended.version}"`)
  expect(response.status()).toBe(412)
  await expect(open(page, 'First revised')).toBeVisible()
  await expect(open(page, 'Second')).toBeVisible()
  const copy = page.waitForResponse(`${BASE}/api/drafts/${intended.id}/duplicate`)
  const revised = page.getByRole('listitem').filter({ has: open(page, 'First revised') })
  await revised.getByRole('button', { name: 'Duplicate draft' }).click()
  const result = (await (await copy).json()).draft
  expect(result.id).not.toBe(intended.id)
  await expect(page).toHaveURL(`${BASE}/draft/${result.id}`)
})

test('long RTL titles and mark counts share the row at 320 px with enlarged text', async ({ page }) => {
  const title = 'כשאני כותב שרשור ארוך בעברית עם מילים באנגלית כמו JavaScript או GitHub'
  const long = await draft(page, title)
  await page.route('**/api/drafts?published=false', (route) => route.fulfill({ json: { drafts: [{ ...long, mark_count: 3 }] } }))
  await page.setViewportSize({ width: 320, height: 664 })
  await page.goto(BASE)
  await expect(open(page, title)).toBeVisible()
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl'
    document.documentElement.style.fontSize = '125%'
  })
  const link = (await open(page, title).boundingBox())!
  const badge = (await page.getByText('3 marks').boundingBox())!
  expect(badge.x + badge.width).toBeLessThanOrEqual(link.x)
  expect(Math.abs(badge.y + badge.height / 2 - link.y - link.height / 2)).toBeLessThanOrEqual(1)
  await expect(page.getByRole('button', { name: 'New draft' }).locator('svg')).toBeVisible()
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 664 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const boxes = await page.getByRole('listitem').locator('a,button').evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().toJSON()))
    expect(boxes).toHaveLength(3)
    for (const target of boxes) {
      expect(target.x).toBeGreaterThanOrEqual(0)
      expect(target.x + target.width).toBeLessThanOrEqual(width)
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44)
    }
  }
})
