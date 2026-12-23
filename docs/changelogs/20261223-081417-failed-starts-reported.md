# We can see what slows the app down when it opens

- When the app needs more than one try to open, it tells us how many it took and why, so we can make it open faster.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1046
Screens: /

## Technical details

`index.html` keeps the cause of each failed try in sessionStorage (`xt-start-failed`); `src/utils/monitoring.js` reports it to Sentry from the try that works. `RootBoundary` hands its error to `window.reportError`. Plan: `docs/plans/front-end-monitoring.md`.
