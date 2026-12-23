# Logo first, menu button last

- The logo and app name now sit at the start of the top bar, in line with the page title, and the menu button is at the end.
- The menu opens from the end edge and is titled "Menu", with no second app name. The Admin badge now shows in the menu, next to the Admin link.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/959

## Technical details

Screenshot: img/20261209-093118-header-brand-first.png
Before and after, 390 and 1280 px, light and dark: `docs/screenshots/954-header-brand-first/before` and `.../after`.

- `PageHeader` renders the brand or Back link, then `AppBar`, then `AppMenu` last; the Admin badge moved from the bar into `AppMenu`.
- `Dialog` has a `sheet-end` placement; the menu drawer uses it.
- Tests: `tests/unit/PageHeader.test.jsx`, `tests/e2e/app-menu.spec.ts`, `tests/e2e/app-bar.spec.ts`.
