# We now see why the app was slow to open

- When the app needs more than one try to open, it now tells us how many tries failed and why, so we can fix the cause.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1046
Screens: /

## Technical details

`index.html` keeps the cause of each failed try in sessionStorage (`xt-start-failed`); `src/utils/monitoring.js` reports it to Sentry from the try that works. `RootBoundary` hands its error to `window.reportError`. Plan: `docs/plans/front-end-monitoring.md`.
