# The weekly review issue now uses the same Goal, Done when and Files layout as other tasks

- The weekly review issue text has the sections Goal, Done when and Files, so the dispatcher can start it by itself.
- Every new weekly review issue lists the same rules and signals as before, so this change opens no extra issue by itself.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/920
Screenshot: not needed, an issue text change

## Technical details

- `.github/weekly-review-issue.md`: the rules are numbered steps under "Done when"; the executor line and the signals lead-in stay.
- `tests/unit/weekly-review-check.test.js`: fails if the template loses Goal, Done when or Files.
- `docs/operations/weekly-review.md`: "How a run starts" says the body follows the task layout.
- The fingerprint (facts only) and the signal text are untouched, so this change opens no new weekly issue.
