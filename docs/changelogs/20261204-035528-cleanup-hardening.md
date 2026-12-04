# The encrypt-drafts backup cleanup is safer

- The cleanup of plain copies of locked drafts stops by itself when a batch clears nothing.
- It checks again, inside the same transaction, that the draft is locked and the account is still set to delete: a switch back to keep keeps the copies.
- The dry run now says how many locked-draft copies an apply would clear.
- The workflow job has a 60 minute time limit.

Area: Security
Screenshot: not needed, script and workflow only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/765

## Technical details

`clearLockedBackups` in `scripts/encrypt-drafts.mjs` returns when the three updates of a batch clear 0 rows, and re-selects the batch `for update of d` with the locked and `yes` condition before updating. Dry run adds `locked_backups_to_clear` (per table) to the report and a line in `formatReport`. `.github/workflows/encrypt-drafts.yml` sets `timeout-minutes: 60`. Tests in `tests/api/encrypt-drafts-modes.test.js`.
