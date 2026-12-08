// A bad OAuth state lands on the sign-in page with a sentence, not a JSON error (#904). Real local app, signed out.
import { expect, test } from '@playwright/test'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'

test('the sign-in page says sign-in did not finish after a failed callback', async ({ page }) => {
  await page.route('**/api/auth/providers', (route) => route.fulfill({ json: { github: true, x: false } }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: { error: 'Not signed in' } }))
  await page.goto(`${BASE}/?signin_error=1`)
  await expect(page.getByRole('alert').getByText('Sign-in did not finish. Please try again.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in with GitHub' })).toBeVisible()
})
