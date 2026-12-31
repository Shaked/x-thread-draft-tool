# Checks of a change finish sooner

- The slowest browser test job no longer has tests that wait for each other.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1198

## Technical details

The mark test files of an E2E shard share one Playwright worker (`marks` in `tests/e2e-shards.json`), and three files moved from the two longest shards to the shortest. The same tests run. Numbers: `docs/plans/speed.md`, update of 2026-12-31.
