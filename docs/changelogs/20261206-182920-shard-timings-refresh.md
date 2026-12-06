# Test jobs in CI finish at about the same time

- The four unit test jobs in CI now get about the same amount of work each, so the slowest one no longer sets the pace for the whole run.
- Every test file now has a measured time from recent CI runs, so new test files no longer get a guessed place.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

- `tests/shard-timings.json`: refreshed from the last 20 Tests runs on `main` with `npm run shard-timings:ci`. All 269 unit and API test files have a time; 59 had none before.
- `tests/shard-assignment.json`: all 269 files pinned to a shard, 59 added and none moved. Predicted totals on the CI times: heaviest shard 103.2 s before, 97.0 s after (summed worker time).
- `scripts/ci-shard-timings.mjs`, `scripts/shard-tables.mjs`: `--dry-run` prints the predicted totals before and after; the refresh writes the same split it predicts. Limits unchanged (`SHARD_TOTAL_LIMIT_MS` 52000, `FILE_LIMIT_MS` 5000).
