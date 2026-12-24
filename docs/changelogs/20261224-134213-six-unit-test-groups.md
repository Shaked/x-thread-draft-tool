# The automatic tests have room under their time limit again

- Nothing changes in the app. The test run that guards every change is split into six groups instead of five, so a slow test machine no longer turns the checks red.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1066

## Technical details

Screenshot: not needed, a test-speed change with no page change

- `.github/workflows/tests.yml`, `tests/unit/tests-workflow.test.js`: the unit tests run in six groups (`Unit tests shard n/6`).
- `tests/shard-timings.json`, `tests/shard-assignment.json`: refreshed from the last 3 `main` push runs with `npm run shard-timings:ci -- --shards=6 --runs=3`; about 90 s of worker time in each group.
- Why: on the last 8 `main` runs the slowest group was above 49 s in 3 runs, and one ran 55.2 s (PR 1063). The next two runs had one at 55.3 s and 54.6 s.
- `FILE_LIMIT_MS` (5000) and `SHARD_TOTAL_LIMIT_MS` (52000) are unchanged.
