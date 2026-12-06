# xt no longer needs a new sign-in after a stopped or slow refresh

- A killed xt command or a slow refresh can no longer make a second command reuse a spent refresh token.
- A refresh that takes over 20 seconds now stops with a clear message.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/issues/844

## Technical details

- Cause: the guard `<lock>.break` was cleared with stat then unlink, so a delayed waiter could delete a fresh guard; and `refreshCredentials` had no timeout, so a refresh over 60 s looked stale to a waiter.
- Fix (`scripts/agent-credentials.mjs`): lock and guard are removed by rename to a private name, then a check of the file taken (age, or owner token on release); a wrong file is linked back. A claim file named after the hash of the refresh token (wx) is created before the token is sent, so one refresh token is sent once even if a lock is lost. `refreshCredentials` aborts after `REFRESH_TIMEOUT_MS` (20 s). After claiming, the caller re-reads the file and starts over if the token changed. An unknown outcome keeps the claim; a server refusal releases it; old claims are pruned by age (a day), never by "not mine".
- Unchanged: `LOCK_STALE_MS`, `LOCK_WAIT_MS`, the 5000 ms per-file test limit.
- Tests: paused reader after a rotation, claim pruning by age, killed breaker with stale guard, slow refresh past the stale time, lost lock, timeout, 6 node processes (`tests/unit/agent-credentials.test.js`). Docs: `docs/agents/api.md`.
