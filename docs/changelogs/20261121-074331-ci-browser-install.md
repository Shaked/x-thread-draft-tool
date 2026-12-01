# Faster browser install in checks

- The end-to-end checks now install Chromium without extra system font packages, which were slow to download.
- In one measured run the browser install took under 1 s instead of 10 s, and the whole end-to-end job took 81 s instead of 115 s.
- The test step also ran faster, so not all of that gain comes from this change.
- The browser cache is now keyed by the Playwright version.
- The end-to-end job also saves screenshots as a downloadable artifact.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/345

## Technical details

# CI: browser install without apt fonts (speed S1, #309)

- E2E job and `ui-image-upload.yml` install Chromium with `npx playwright install chromium` (no `--with-deps`); the `screens` job keeps `--with-deps`.
- Playwright browser cache key is the installed Playwright version, not the lockfile hash.
- E2E job uploads `test-results/screens` as artifact `e2e-screens`.
