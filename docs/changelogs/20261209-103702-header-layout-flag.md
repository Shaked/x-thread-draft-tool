# A second top bar layout, menu on the left

- The admin can now switch the top bar between two layouts on the feature flags page, under "Top bar", and choose who gets it: nobody, the admin or everyone.
- "Menu on the left" puts the menu button at the start, in line with the page content, and the menu opens from that side.
- In that layout the app name is on two lines, "X Thread" over "Draft Tool", with a line of stitches under it.
- Nothing changes until the admin switches it: everyone keeps today's top bar, with the menu on the right.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/962

## Technical details

Screenshot: img/20261209-103702-header-layout-flag.png
Both layouts at 390 and 1280 px, light and dark: `docs/screenshots/961-header-layout-flag/right/home-{390,1280}-{light,dark}-en.png` (today's bar, the default) and `docs/screenshots/961-header-layout-flag/left/home-{390,1280}-{light,dark}-en.png` (the new one). Also in `left/`: `home-390-light-he.png` (right to left), `home-320-light-en.png`, `settings-tokens-390-light-en.png` (a page with a Back link), `menu-open-390-light-en.png` (the drawer) and `brand-focus-390-light-en.png` (keyboard focus on the brand). The switch: `docs/screenshots/961-header-layout-flag/admin-flags-top-bar-390-light-en.png`.
The `left` shots come from the local API with the flag `header` set to `left` for the admin.

- Flag `header` (`right`, `left`) in `server/admin/flags.js`, on the audience model of #956. No row is seeded: a missing row reads as audience admin with `right`.
- `PageHeader` reads `user.flags.header`; its `layout` prop overrides it. `AppMenu` has `side` (`end` default, `start`), which picks the `sheet-start` drawer of `Dialog`. `src/utils/skin.js` and `src/App.jsx` are untouched: the user object already carries the flags and is asked again after a change on the Flags page.
- The first design had a dashed frame around the logo; it could read as a focus ring or a drop zone, so the stitch is now a line under the name and the brand link has a solid focus ring.
- Tests: `tests/api/flag-header.test.js`, `tests/unit/PageHeader.test.jsx`, `tests/unit/AdminFlagsPage.test.jsx`, `tests/e2e/header-left.spec.ts` (320, 375, 390, 768 and 1280 px, light and dark, right to left, Back pages).
