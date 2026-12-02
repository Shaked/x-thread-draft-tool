# Share page says when a visit is recorded

- When the author turns on the view log, the share page tells the viewer that the author can see the link was opened, in English and Hebrew.
- The line says what the author sees: when, country, browser, and your GitHub name if you are signed in.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

Notice in `server/share/render.js`; the owner's `share_views` flag is read in `server/routes/share.js`. Test in `tests/api/share.test.js`.
Screenshot: not needed, server-rendered share page; no change under `src/` or `server/mcp/`.
