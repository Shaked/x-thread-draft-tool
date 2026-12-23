# The app tells us when something goes wrong

- When something goes wrong on your phone or computer, the app now tells us what it was and in which browser, so we can fix it sooner.
- We also count page visits, without cookies. Reports never include your drafts, and the privacy page lists what is sent.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1042
Screenshot: not needed, nothing on screen changed

## Technical details

Sentry (errors, one page load in ten timed) and PostHog (page visits), loaded in their own file after the page load. `src/utils/monitoringScrub.js` rebuilds each report from allowed fields. Source maps are now public. Plan: `docs/plans/front-end-monitoring.md`.
