import { defineConfig, devices } from '@playwright/test'
import shards from './tests/e2e-shards.json' with { type: 'json' }

// One CI job runs the files of one shard (E2E_SHARD=1 to 4, tests/e2e-shards.json). The files in `first` run their tests one
// after another in one worker, so they start before the others: started last, they keep one worker busy while the rest wait.
// The files in `marks` take turns on the flags of one API (useMarks in tests/e2e/draft-marks-kit.ts), so they start first too and share
// one worker: in a worker each, all but one would hold a worker and wait.
// Playwright starts projects in the order of the list. Without E2E_SHARD one project runs every file.
const chromium = { name: 'chromium', use: { ...devices['Desktop Chrome'] } }
const shardName = process.env.E2E_SHARD
if (shardName && !Object.hasOwn(shards, shardName)) throw new Error(`E2E_SHARD=${shardName} is not in tests/e2e-shards.json`)
const shard = shardName ? shards[shardName as keyof typeof shards] : null
const files = (names: string[]) => names.map((name) => `**/tests/e2e/${name}`)
const chromiumProjects = shard
  ? [
      { ...chromium, name: 'chromium-marks', testMatch: files(shard.marks), workers: 1 },
      { ...chromium, name: 'chromium-first', testMatch: files(shard.first) },
      { ...chromium, testMatch: files(shard.then) }
    ]
  : [{ ...chromium, testIgnore: /screens\.spec\.ts/ }]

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
    ...chromiumProjects,
    // Screenshot harness for UI work. Not part of the default run; see `npm run screens`.
    {
      name: 'screens',
      testMatch: /screens\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] }
    }
  ]
})
