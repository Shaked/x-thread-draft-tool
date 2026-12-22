# The app opens by itself after an update

- When a new version arrives while a page is opening, the app loads it by itself. There is nothing to tap.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1025

## Technical details

Screenshot: not needed, no screen changed: the page reloads once in place of the notice

A new service worker removes the files of the old build. A page that was opening then asked for a main script that was gone and
drew nothing. `index.html` now reloads once (`xt-start-reload` in sessionStorage); a second failure within 30 seconds shows the
Reload notice. Test: `tests/e2e/load-failure.spec.ts`.
