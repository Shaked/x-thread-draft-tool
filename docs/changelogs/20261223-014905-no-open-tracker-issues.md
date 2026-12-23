# Open issues are only real work

- Weekly reports, manual tests and parked ideas no longer sit in the list of open issues.
- The weekly requirements check opens an issue only when a requirement slips.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1036
Screenshot: not needed, only docs and a weekly check changed

## Technical details

`requirements-drift.mjs count` counts the rows that fade; rows with no check stay in the report, which now goes to the run's summary. The check reads the last 7 days only; it no longer reaches back to the last closed drift issue. New pages: `docs/plans/ideas.md` (#636, #637, #638, #986) and `docs/operations/manual-tests.md` (#430). The janitor report still goes to #497 as a comment: a closed issue takes comments.
