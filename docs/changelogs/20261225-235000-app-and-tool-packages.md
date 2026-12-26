# Adding a picture by its link works with the newest network package

- The packages behind stored images, the database connection and AI apps are up to date. Adding a picture by its link works as before.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1125

## Technical details

- `undici` 8.14.1, `@vercel/blob` 3.0.0, `@vercel/functions` 4.0.5, `@modelcontextprotocol/ext-apps` 2.2.0 and the weekly minor and patch group.
- Node's own `fetch` refuses an undici 8 agent ("invalid onRequestStart method"), so `pinnedFetch` in `server/remote-image.js` would have
  answered 502 for every image link and found no metadata for an AI app that signs in with a URL. The agent is now wrapped in undici's
  `Dispatcher1Wrapper`. The other tests replace `fetch` and could not see it; `tests/api/pinned-dispatcher.test.js` makes a real request.

Screenshot: not needed, no text or page changes.
