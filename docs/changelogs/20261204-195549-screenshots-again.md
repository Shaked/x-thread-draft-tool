# Page changes can no longer skip their picture

- A change to a page now names that page for its picture. "not needed" is refused for pages.
- Other visible changes can still say "not needed", with a reason.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/808

## Technical details

`scripts/changelog-check.mjs`: a page is `src/pages/`, `src/components/`, `src/ui/`, `src/styles/`, `server/mcp/ui/`,
`server/share/` or `server/oauth/`; its entry gives `Screens: /<route>`, a plain path. Visible server text joins the list:
`server/tokens.js`, `server/remote-image.js`, `server/suspension.js`, `server/image-safety.js`, `server/locked-drafts.js`,
`server/data-keys.js` and `server/routes/`. Golden tests in `tests/unit/changelog-check.test.js`. The rule is in
`docs/operations/changelog.md` and the child prompt. The CI picture job and the Telegram notice are task 2 of #805.
