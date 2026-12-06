# Parallel xt commands no longer break sign-in

- Several `xt` commands started at the same moment now refresh the access token once, so you are not asked to sign in again.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PR_NUMBER

## Technical details

- Cause (#841): in `breakStaleLock` (`scripts/agent-credentials.mjs`), a waiter that had seen the stale lock could `rename` the fresh lock a second waiter had just created, then `link` it back. While the path was empty a third caller created the lock, so two callers held it and both refreshed; the second presented a spent refresh token. Reproduced: 2 of 300 runs under CPU load.
- Fix: the stale lock is removed only by the caller that creates a guard file (`<lock>.break`, exclusive create). While the stale lock exists nobody can create a fresh one, so a fresh lock is never removed. A guard left by a crashed breaker is cleared after the stale limit. Limits and timeouts are unchanged.
- Test: `clears the guard left by a breaker that crashed...` added; the 5-caller test is unchanged. Docs: `docs/agents/api.md`.
