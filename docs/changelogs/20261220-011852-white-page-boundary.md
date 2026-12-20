# Reload notice replaces a blank page

- When the app cannot draw a screen, a Reload notice shows instead of a blank page.
- The same notice shows when the app does not start after a new version.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1018

## Technical details

Screenshot: ![The Reload notice in place of a blank page](img/20261220-011852-white-page-boundary.png)

`src/ui/RootBoundary.jsx` wraps `<App />` in `src/main.jsx`. `index.html` writes the same notice into `#root` when the main script
fails to load or draws nothing a few seconds after load. Tests: `tests/unit/RootBoundary.test.jsx` and `tests/e2e/load-failure.spec.ts`.
