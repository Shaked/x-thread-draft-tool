# The full Privacy Policy and the Terms of Service are now public pages

- Anyone can open /privacy (the Privacy Policy, with Locked drafts in English and Hebrew) and /terms (the Terms of Service).
- The text is in the page itself, so it shows even with JavaScript off.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/845
Screens: /settings/privacy

## Technical details

- Static files `public/privacy.html` and `public/terms.html`; `vercel.json` rewrites `/privacy` and `/terms` to them before the catch-all. `vite.config.js` adds both to `navigateFallbackDenylist` and rewrites them for `vite` and `vite preview`.
- The React `PrivacyPage` and its route are removed; the Private drafts settings link is now a plain link so it loads the static page. Wording of both pages and LOCK_TEXT is unchanged.
- Picture: the static pages are 356 KB as a page picture (limit 200 KB), so the entry names the settings page whose link changed. `LOCK_TEXT` is no longer exported: nothing imports it (knip).
- Test: `tests/api/legal-pages.test.js`.
