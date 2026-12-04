# Weekly check flags fading requirements

- A weekly check now counts each standing requirement from GitHub and opens one drift issue when one fades or has no check.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/810

## Technical details
- New `docs/operations/requirements.md` (R1 to R11, each with its floor and dated source) and `scripts/requirements-drift.mjs` (GET calls only, no model, no writes).
- The weekly janitor workflow runs the check and creates or comments on one open `task` issue. Tests: `tests/unit/requirements-drift.test.js` (fixtures only). Part of #806, Task 1.
