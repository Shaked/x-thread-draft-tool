# Merge checks finish sooner

- The browser tests wait less and share the work evenly, so a change reaches the live site sooner.
- Every test still runs, and no limit moved.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/issues/576
Screenshot: not needed, only the checks changed

## Technical details

`openSettled` replaces Playwright's `networkidle` (a fixed 500 ms per page) in the UI audit, legal pages and AI apps tests. axe runs in the tested page (`setLegacyMode`). `PWTEST_SHARD_WEIGHTS` in `tests.yml` splits the E2E tests by time instead of by count. The local smoke test is now a step of the `checks` job, not a job of its own.
