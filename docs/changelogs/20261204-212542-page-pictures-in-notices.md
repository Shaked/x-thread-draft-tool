# Live notices carry a picture of the page that changed

- A deploy that changes a page sends its Telegram notice with a picture of that page.
- A deploy with no such page keeps the text-only notice.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

Tests workflow job `changelog-screens` (pull requests only, no gate needs it) runs `scripts/changelog-screens.mjs` for each
`Screens:` route, at device scale 1 (136 KB on the test page). The deploy workflow downloads the artifact with
`scripts/changelog-pictures.mjs` (`actions: read`, no secret). `scripts/notify-telegram.mjs` `entryPicture` takes a valid
`Screens:` route. The route pattern is shared in `scripts/screens-route.mjs`. Six more server text files and `server/admin/`
join `SERVER_TEXT`. Tests: `tests/unit/changelog-screens.test.js`, `tests/unit/changelog-check.test.js`. Docs: changelog.md,
telegram.md, AGENTS.md, the child prompt. Not checked: the first live notice with a page picture, at the next deploy that
changes a page.
