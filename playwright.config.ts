import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  // Bundles the official AppBridge host used by mcp-ui.spec.ts (#177).
  globalSetup: './tests/e2e/global-setup.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // One per core of the CI runner (#576).
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'on-first-retry'
  },
  // Each E2E shard starts the local API and the built app, so the app-bar spec can sign in and
  // measure the real page. Not started when XT_BASE_URL points at a deployment.
  webServer: process.env.XT_BASE_URL
    ? undefined
    : [
        // With a stand-in for Jev, so no test calls the real one (tests/e2e/writing-rules.spec.ts). Only the workflow "Rule check with
        // the real Jev" sets XT_REAL_JEV, and runs one test: then the API asks typesafe.ai with the key in TYPESAFE_API_KEY.
        { command: `npm run dev:api${process.env.XT_REAL_JEV === '1' ? '' : ' -- --fake-jev'}`, port: 8787, reuseExistingServer: !process.env.CI },
        {
          command: 'npm run build && npx vite preview --host 127.0.0.1 --port 4173 --strictPort',
          port: 4173,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000
        }
      ],
  projects: [
    {
      name: 'chromium',
      testIgnore: /screens\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] }
    },
    // Screenshot harness for UI work. Not part of the default run; see `npm run screens`.
    {
      name: 'screens',
      testMatch: /screens\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] }
    }
  ]
})
