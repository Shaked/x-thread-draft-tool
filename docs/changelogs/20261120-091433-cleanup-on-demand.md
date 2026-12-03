# Cleanup review runs only on demand

- The daily cleanup review no longer runs on a schedule. It starts only when someone starts it by hand.
- A hand-started run now does the real work by default. A dry run is still available.
- The cleanup guide explains how to start it and how to turn the schedule back on.
- A new test fails if a schedule comes back.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/270

## Technical details

- Cleanup review is on demand only (#269, C4): the daily schedule is removed; `dry_run` now defaults to a real run; `docs/operations/cleanup-review.md` says how to start it and how to turn the schedule back on.
- Guard test `tests/unit/cleanup-review-workflow.test.js` fails if a `schedule:` trigger comes back. Docs and workflow only: no deployment created.
