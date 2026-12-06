# Privacy and terms open with a trailing slash

- Anyone can open the privacy and terms pages with a slash at the end of the address, and they show the same pages as the plain addresses.
- Both pages are now checked for accessibility, in light and dark, and at phone width.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/855

## Technical details

- `vercel.json` rewrites `/privacy/` and `/terms/` to the static files; `vite.config.js` does the same for `vite` and `vite preview`, and the service worker denylist covers both spellings (#853).
- `tests/e2e/legal-pages.spec.ts`: both spellings open the page; axe, sideways scroll and 44 px targets at 390 px, light and dark.
