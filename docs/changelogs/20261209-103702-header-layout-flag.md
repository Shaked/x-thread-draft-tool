# A second top bar layout, menu on the left

- A second layout of the top bar is built: the menu button sits at the start, in line with the page content, and the menu opens from that side.
- In it the app name is on two lines, "X Thread" over "Draft Tool", with a line of stitches under it, and the logo sits on a soft tile.
- Nobody sees it yet. Today's top bar stays for everyone until the switch for it is added in the admin flags.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/962

## Technical details

Screenshot: img/20261209-103702-header-layout-flag.png
Both layouts at 390 and 1280 px, light and dark: `docs/screenshots/961-header-layout-flag/right/home-{390,1280}-{light,dark}-en.png` (today's bar, the default) and `docs/screenshots/961-header-layout-flag/left/home-{390,1280}-{light,dark}-en.png` (the new one). Also in `left/`: `home-390-light-he.png` (right to left), `home-320-light-en.png`, `settings-tokens-390-light-en.png` (a page with a Back link), `menu-open-390-light-en.png` (the drawer) and `brand-focus-390-light-en.png` (keyboard focus on the brand).
The `left` shots come from a local build with the prop default set to `left`; the committed default is `right`.

- `PageHeader` has a `layout` prop (`right` default, `left`); `AppMenu` has `side` (`end` default, `start`), which picks the `sheet-start` drawer of `Dialog`.
- The feature flag `header` is not wired here: it waits for the audience model of #956 (PR 960). `server/admin/flags.js`, `src/utils/skin.js` and `src/App.jsx` are untouched.
- Tests: `tests/unit/PageHeader.test.jsx` covers both values. E2E for `left` comes with the flag.
