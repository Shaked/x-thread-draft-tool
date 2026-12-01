# The weekly task check is covered by more tests

- The weekly check of the task list ran once on schedule on 2026-11-30 and posted its report.
- More tests now guard when it runs, and the docs say that a zero does not turn it off.
- No change for people using the app.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/461
Screenshot: not needed, no visible change

## Technical details

`tests/unit/janitor-weekly-workflow.test.js` now varies `dry_run` and adds the refs `refs/heads/main-x`, `refs/tags/main` and `refs/heads/feature/main`. One scheduled run is not proof that every run works.
