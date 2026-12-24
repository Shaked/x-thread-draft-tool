// The writing rules pages (#1053 Task 6) against the real local API, on a phone. The flag `writing_rules` is on for the admin only while this file runs;
// no other spec reads it.
import { expect, test, type Page } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const APP_ORIGIN = new URL(BASE).origin === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : new URL(BASE).origin
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('a rule is added, turned off, changed and deleted from the menu on, at 390 px and with no sideways scroll at 320 px', async ({ browser, request }) => {
  const session = await request.post(`${BASE}/api/dev/session`, { data: { login: 'rules-admin', admin: true }, headers: { origin: APP_ORIGIN } })
  const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
  expect(cookie, 'admin session').toBeTruthy()
  const setFlag = async (value: 'on' | 'off') => {
    const set = await request.post(`${BASE}/api/admin/flags`, { data: { name: 'writing_rules', value }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}`, 'x-xt-admin': '1' } })
    expect(set.ok(), `set the flag ${value}`).toBeTruthy()
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, serviceWorkers: 'block' })
  try {
    await setFlag('on')
    await context.addCookies([{ name: 'xt_session', value: cookie!, url: BASE }])
    await context.route(`${new URL(BASE).origin}/api/**`, async (route) => {
      if (route.request().method() === 'GET') return route.continue()
      return route.fulfill({ response: await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN } }) })
    })
    const page = await context.newPage()
    const title = `בלי הייפ ${Date.now()}`
    await page.goto(BASE)
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.getByRole('link', { name: 'Writing rules' }).click()
    await page.getByRole('link', { name: 'New rule' }).click()

    await page.getByLabel('Name').fill(title)
    await page.getByLabel('Check', { exact: true }).selectOption({ label: 'Pattern (regular expression)' })
    await page.getByLabel('Pattern').fill('מהפכני(')
    const saveButton = page.getByRole('button', { name: 'Save rule' })
    const box = await saveButton.boundingBox()
    expect(box!.y + box!.height, 'Save rule is on the first screen').toBeLessThanOrEqual(664)
    await saveButton.click()
    await expect(page.getByText(/^Cannot be used: /)).toBeVisible()
    await expect(page.getByLabel('Pattern')).toBeFocused()
    await page.getByLabel('Pattern').fill('מהפכני')
    await saveButton.click()

    const use = page.getByRole('switch', { name: `Use rule: ${title}` })
    await expect(use).toBeVisible()

    // Check rules in the editor: the finding of this rule, and a tap that goes to the word.
    const made = await request.post(`${BASE}/api/drafts`, { data: { title: 'Rules', posts: [{ id: 'p1', text: 'שלום' }, { id: 'p2', text: 'זה כלי מהפכני ממש' }] }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}` } })
    expect(made.ok(), 'make a draft').toBeTruthy()
    await page.goto(`${BASE}/draft/${(await made.json()).draft?.id ?? ''}`)
    await page.getByRole('button', { name: 'Check rules' }).click()
    const row = page.getByRole('dialog').getByRole('region', { name: 'Post 2' }).getByRole('button', { name: title })
    await expect(row).toBeVisible()
    await page.setViewportSize({ width: 320, height: 548 })
    expect(await page.getByRole('dialog').evaluate((panel) => panel.scrollWidth <= panel.clientWidth), 'the check at 320 px').toBe(true)
    await page.setViewportSize({ width: 390, height: 664 })
    await row.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => {
      const box = document.activeElement as HTMLTextAreaElement
      return box.value.slice(box.selectionStart, box.selectionEnd)
    })).toBe('מהפכני')
    await page.goto(`${BASE}/settings/rules`)
    await use.click()
    await expect(use).toHaveAttribute('aria-checked', 'false')
    await expect(use).not.toHaveAttribute('aria-disabled', 'true')
    await page.reload()
    await expect(use).toHaveAttribute('aria-checked', 'false')

    await page.getByRole('button', { name: 'Test rules' }).click()
    await expect(page.getByText(/checked by an AI: not tested here\.$/)).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: title }).getByText('No examples')).toBeVisible()

    await page.setViewportSize({ width: 320, height: 548 })
    expect(await fits(page), 'the list at 320 px').toBe(true)
    await page.getByRole('link', { name: title }).click()
    await page.getByLabel('Name').fill(`${title} 2`)
    expect(await fits(page), 'the form at 320 px').toBe(true)
    await saveButton.click()
    await page.getByRole('link', { name: `${title} 2` }).click()
    await page.getByRole('button', { name: 'Delete rule' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click()
    await expect(page.getByRole('region', { name: 'Voice' })).toBeVisible()
    await expect(page.getByText(title)).toHaveCount(0)
  } finally {
    await context.close()
    await setFlag('off')
  }
})
