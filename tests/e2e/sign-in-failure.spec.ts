// A bad OAuth state lands on the sign-in page with a sentence, not a JSON error (#904). Real local app and API, signed out.
import { expect, test } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'

test('a callback with a bad state sends the person to the sign-in page with a sentence', async ({ page }) => {
  const res = await page.request.get(`${BASE}/api/auth/callback?code=c&state=bad`, { maxRedirects: 0 })
  expect(res.status()).toBe(302)
  const loc = new URL(res.headers()['location'])
  expect(loc.pathname + loc.search).toBe('/?signin_error=1')
  // The API's own origin is not the preview's, so the page is opened through BASE.
  await page.goto(`${BASE}${loc.pathname}${loc.search}`)
  await expect(page.getByRole('alert').getByText('Sign-in did not finish. Please try again.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in with GitHub' })).toBeVisible()
})
