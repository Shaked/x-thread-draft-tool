# Encrypt existing drafts (runbook)

One reusable job, `scripts/encrypt-drafts.mjs` (E273 task H14, [#391](https://github.com/Shaked/x-thread-draft-tool/issues/391)).
It makes every stored draft value sealed with the server key (`xenc1:`, see `server/data-crypto.js`), and keeps doing so on every
rerun. Rows written after #389 are already sealed; this job covers the rest and any later gap.

## What it covers
| Table | Values |
|---|---|
| `drafts` | `title`, and `text` and `embeddedTweet` of every post in `posts` |
| `draft_revisions` | `title` |
| `draft_post_versions` | `text` and `embeddedTweet` of `body` |

- A plain value is sealed with its owner's current (highest `key_no`) user key. A user with plain values and no key gets key 1.
- A value sealed with an older key of its owner is opened and sealed again with the current key.
- Skipped: locked drafts and their history (sealed in the browser), a blank embedded tweet, values that are not text.
- Unreadable: a value whose key is missing or does not open stays as it is and is counted as `unreadable`.

## The four modes
| Mode | What it does | Changes data |
|---|---|---|
| `--dry-run` (default) | Counts per table: `plain`, `current`, `older`, `unreadable`, `rows_to_change`. | No |
| `--apply --batch 100` | Per batch of drafts, one transaction: backup, seal, read back and decrypt every changed row. A difference rolls the batch back and stops the job (exit 2). `--max-batches N` stops after N batches. | Yes |
| `--verify` | Opens every sealed value; compares each row that has a backup with its backup. Counts only. | No |
| `--restore-plain` | Writes the backup back into the live columns. | Yes |

The log shows counts only: never draft text, a key, or a user id. Database errors are shown by code only.

## How the backup works
- Migration `022_plain_backup.sql` adds `plain_backup jsonb` to the three tables. Nothing in the app reads it.
- `--apply` writes the plain originals of a row into `plain_backup`, with `sealed_md5` (an MD5 of the sealed value it wrote).
- `--restore-plain` restores a row only if its stored value still has that `sealed_md5`. A row edited after the apply is not restored (it keeps the user's edit) and is counted as `changed_since_apply`.
- A restored backup stays in place, marked `restored`. A later `--apply` may replace it.
- A row with a live backup that holds plain values again blocks: the job stops and counts it as `blocked_rows` (exit 2). Look at it by hand; nothing is overwritten.
- Locking a draft clears its backup copies in the same transaction, so a locked draft keeps no readable copy.
- Deleting a user removes the rows and their backups.

## Run order
1. Deploy the version that has migration 022 to the environment (the build runs the migrations).
2. Actions, `Encrypt drafts`, "Run workflow": target `preview`, mode `dry-run`. Read the counts in the job summary.
3. Same target, mode `apply`, batch `100`, max batches `1` or `2` first. Then `verify`. Then `apply` again with no limit and `verify` again. Expect `plain=0`, `older=0`, `unreadable=0`, `failed_to_open=0`, `backup_differs=0`.
4. Repeat steps 2 and 3 for target `production`. Run the deployed smoke test after.
5. Rolling back: mode `restore-plain` with the same target.

Secrets, set by the owner on each GitHub environment (`preview`, `production`): `DATABASE_URL_UNPOOLED` and the master keys `DRAFT_MASTER_KEY_1` (and 2 to 4 when rotated). `apply` and `verify` need the masters; `apply` also needs the database cutover (`data_key_masters.sealing_on_since` set) and refuses to run before it. Give `production` required reviewers, so an apply waits for approval.

Run it locally the same way: `DATABASE_URL_UNPOOLED=... node scripts/encrypt-drafts.mjs --dry-run`.

## Other columns
Every run lists the text columns outside the sealed set. `user text still plain` names columns that hold text people wrote
(revision labels, API token names, app names, user display names) with a count of non-empty values. `unclassified text column`
names a column this job does not know: a follow-up task decides whether it needs sealing and adds it to the lists in the script.

## Not part of this job: clearing the backup
Removing `plain_backup` (deleting data) needs the owner's separate written yes on #391 ("clear the plain backup"), and not before
30 days after the Production apply (Neon keeps its own backups for 30 days: plan section 3.5). No session does it alone.

## Tests
`tests/api/encrypt-drafts.test.js` (PGlite, fake data): dry run changes nothing; apply then verify passes; a forced mismatch rolls its
batch back; a second apply is a no-op; restore gives the exact old rows and spares later edits; an old key is re-sealed;
admin delete works on encrypted rows. `tests/api/lock-draft.test.js` checks that locking clears the backups.
