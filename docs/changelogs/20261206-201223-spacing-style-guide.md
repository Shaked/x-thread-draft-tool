# Changelog sections and the start screen follow one spacing rule

- The admin changelog spaces its sections evenly, the same way as the rest of the app.
- On the start screen, the logo and the app name sit closer together.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/876

## Technical details

Screenshot: img/20261206-201223-spacing-style-guide.png

- `src/pages/ChangelogPage.jsx`: the day stack goes from `Stack gap={5}` (no CSS class, so 0 px) to `gap={4}` (16 px, `--space-4`).
- `src/App.jsx`: the loading row goes from `Inline gap={3}` to `gap={2}` (12 px to 8 px, `--space-2`).
- Tests: `tests/unit/ChangelogPage.test.jsx` (day stack class), `tests/unit/App.loading.test.jsx` (loading row class).
- Shots before and after: `docs/screenshots/873/`.
