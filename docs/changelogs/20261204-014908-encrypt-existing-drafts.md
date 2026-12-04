# Old drafts can now be encrypted too

- A new job seals every draft title and post text that was saved before encryption was turned on.
- It can run again at any time: it seals what is still plain and re-seals text locked with an older key.
- It can be rolled back until the owner approves clearing the plain copies.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/issues/391

## Technical details

`scripts/encrypt-drafts.mjs` (modes dry-run, apply, verify, restore-plain), the `Encrypt drafts` workflow, migration `022_plain_backup.sql`,
and the runbook `docs/operations/encrypt-drafts.md`. Locking a draft clears its `plain_backup` copies. Clearing the backups is not part of this change.
