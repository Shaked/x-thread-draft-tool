// The sign-in page fits one phone screen with both buttons (#864). Real local app, signed out, providers answer x:true.
import { expect, test } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'

for (const [width, height] of [
  [390, 664],
  [375, 548]
]) {
  test(`signed out at ${width} x ${height}: both buttons are on screen and the page does not scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.route('**/api/auth/providers', (route) => route.fulfill({ json: { github: true, x: true } }))
    await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: { error: 'Not signed in' } }))
    await page.goto(`${BASE}/`)
    const x = page.getByRole('button', { name: 'Sign in with X' })
    await expect(x).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign in with GitHub' })).toBeVisible()
    await expect(page.locator('.ui-logo').first()).toBeVisible()
    const box = await x.boundingBox()
    expect(box!.y + box!.height).toBeLessThanOrEqual(height)
    const sizes = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }))
    expect(sizes.scrollHeight).toBeLessThanOrEqual(sizes.clientHeight)
    expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth)
  })
}
