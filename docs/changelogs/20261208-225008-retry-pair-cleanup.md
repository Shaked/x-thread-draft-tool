# Saved retry tokens are now erased after 60 seconds

- A lost-answer retry copy of a person's app tokens is now erased once its 60-second window has passed.
- Before, it stayed in the database, sealed, until the old row was removed after 90 days.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/935

## Technical details

Screens: /settings/apps

- `server/oauth/tokens.js`: `cleanupExpired` also sets `oauth_tokens.retry_pair` to null (up to 100 rows per run) when `used_at` is older than `RETRY_WINDOW_SECONDS`.
- `server/encrypt-job.js`: `oauth_tokens.retry_pair` is in `NOT_USER_TEXT`, so the other-columns report no longer lists it.
- Tests: `tests/api/oauth-tokens.test.js` (kept inside the window, cleared after it, a later retry is refused), `tests/api/encrypt-drafts.test.js` (not unclassified).
