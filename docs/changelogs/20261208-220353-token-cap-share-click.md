# Token limit and Share click hold up

- Two token creates sent at the same moment can no longer go past 20 tokens. The second one is told to revoke a token first.
- Clicking a Share option twice quickly makes one link, not two.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/932
Screenshot: not needed, the Share menu and the token page look the same

## Technical details

- `server/tokens.js`: `createApiToken` counts and inserts in one transaction under `pg_advisory_xact_lock` per user, so the 409 at 20 active tokens holds under parallel creates.
- `src/components/ShareLinkButton.jsx`: an `inFlight` ref guards `share` and `oneTime`; the `busy` state updates only after the render, so two clicks in one turn both passed.
- Tests: `tests/api/tokens.test.js` (two parallel creates at 19: 201 and 409, 20 rows), `tests/unit/ShareLinkButton.test.jsx` (two clicks, one request).
