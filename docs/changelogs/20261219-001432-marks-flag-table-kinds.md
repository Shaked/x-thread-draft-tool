# Admin switch for marking words

- The admin page has a new Marks switch, off for everyone until the admin turns it on. Nothing else changes yet.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/994

## Technical details

Implements docs/plans/draft-marks.md Task 1: the `marks` flag (no seed row, so audience admin with `off`), migration `026_draft_marks.sql`, the sealed fields `markQuote` and `markNote` in `server/data-crypto.js`, the column classes in `server/encrypt-job.js`, the Marks section of `src/pages/admin/AdminFlagsPage.jsx` and the five kinds in `src/utils/markKinds.js`. No route, no UI yet.

Screenshot: ![The Marks section on the admin flags page, at 390 px](img/20261219-001432-marks-flag-table-kinds.png)
