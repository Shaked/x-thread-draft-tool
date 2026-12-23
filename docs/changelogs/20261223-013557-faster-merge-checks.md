# Merge checks finish sooner

- The browser tests wait less and share the work evenly, so a change reaches the live site sooner.
- Every test still runs, and no limit moved.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1033
Screenshot: not needed, only the checks changed

## Technical details

`openSettled` replaces Playwright's `networkidle` (a fixed 500 ms per page) in the UI audit, legal pages and AI apps tests. axe runs in the tested page (`setLegacyMode`). `PWTEST_SHARD_WEIGHTS` in `tests.yml` splits the E2E tests by time instead of by count. `draft-marks.spec.ts` ran for a minute in one worker; its brush half is now `mark-brush.spec.ts`, in another shard. The local smoke test is now a step of the `checks` job. The two jobs that only summed up the shards are gone: each shard is a check of its own.
