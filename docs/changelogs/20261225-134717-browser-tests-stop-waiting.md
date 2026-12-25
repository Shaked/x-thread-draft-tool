# Checks before a change finish sooner

- Two groups of browser tests waited for each other, so every change took up to 108 seconds to check.
- They run at the same time again.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1106
Screenshot: not needed, only tests changed

## Technical details

New tests had moved `mark-brush.spec.ts` into the E2E shard of `draft-marks.spec.ts`, and the two take turns. `PWTEST_SHARD_WEIGHTS` in `tests.yml` puts them in different shards again. The run shows a warning if they meet again. The limit is the same.
