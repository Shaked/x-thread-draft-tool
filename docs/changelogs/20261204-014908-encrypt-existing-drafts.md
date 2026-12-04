# Old drafts can now be encrypted too

- A new job seals every draft title and post text that was saved before encryption was turned on.
- It can run again at any time: it seals what is still plain and re-seals text locked with an older key.
- Each account has a new setting for its old plain copy: keep and check it (default), skip the account, or delete it.

Area: Security
Screenshot: not needed, admin-only flags page gets one more radio section; the rest is a script
Link: https://github.com/Shaked/x-thread-draft-tool/pull/763

## Technical details

`scripts/encrypt-drafts.mjs` (modes dry-run, apply, verify, restore-plain), the `Encrypt drafts` workflow, migration `022_plain_backup.sql`,
and the runbook `docs/operations/encrypt-drafts.md`. The `encryption` flag (`server/admin/flags.js`) is read per draft owner. Locking a draft deletes its `plain_backup` copies only when the owner is `yes`.
