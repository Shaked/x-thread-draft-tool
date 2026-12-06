# The automatic tests have more room under their time limits

- Nothing changes in the app. The test run that guards every change now stays a few seconds under its time limit, so the checks stay green on a slow day.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/882

## Technical details

Screenshot: not needed, a test-speed change with no page change

- `tests/api/draft-revisions-routes.test.js`: the 100-step history is written in one script instead of 99 round trips. Same tests, same checks.
- `.github/workflows/tests.yml`, `tests/unit/tests-workflow.test.js`: the unit tests run in five groups instead of four (`Unit tests shard n/5`).
- `tests/shard-timings.json`, `tests/shard-assignment.json`: refreshed from the last 20 `main` push runs with `npm run shard-timings:ci -- --shards=5`; predicted group totals 79.9 s each (were 97.6 to 97.9 s with four).
- `FILE_LIMIT_MS` (5000) and `SHARD_TOTAL_LIMIT_MS` (52000) are unchanged.
