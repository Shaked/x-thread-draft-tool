# Encrypt existing drafts (runbook)

One reusable job, `server/encrypt-job.js` (E273 task H14, [#391](https://github.com/Shaked/x-thread-draft-tool/issues/391)).
Since [#771](https://github.com/Shaked/x-thread-draft-tool/issues/771) it runs inside the app, with the master keys of the deployment.
The app reads the master keys from Vercel; nothing key-related is stored in GitHub. `scripts/encrypt-drafts.mjs` is the same job on the command line.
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
- Skipped: locked drafts and their history (sealed in the browser; for a `yes` account only their backup copies are deleted, nothing else changes; the pass stops when a batch clears nothing, re-checks the lock and the `yes` flag inside the batch transaction, and the dry run prints how many of these copies an apply would clear), a blank embedded tweet, values that are not text.
- Unreadable: a value whose key is missing or does not open stays as it is and is counted as `unreadable`.

## The four modes
In the app the modes are `dry-run`, `apply`, `verify` and `restore-plain`; on the command line they are flags.

| Mode | What it does | Changes data |
|---|---|---|
| `--dry-run` (default) | Counts per table: `plain`, `current`, `older`, `unreadable`, `rows_to_change`. | No |
| `--apply --batch 100` | Per batch of drafts, one transaction: backup, seal, read back and decrypt every changed row. A difference rolls the batch back and stops the job (exit 2). `--max-batches N` stops after N batches. | Yes |
| `--verify` | Opens every sealed value; compares each row that has a backup with its backup. Counts only. | No |
| `--restore-plain` | Writes the backup back into the live columns. | Yes |

The log shows counts only: never draft text, a key, or a user id. Database errors are shown by code only.

## The `encryption` flag of an account
The flag `encryption` has one audience (`none`, `admin` or `all`) and one value, stored once in `feature_flags` (#956; default `shadow`). The admin sets both on the admin flags page (section Old drafts), with the `admin_set_flag` tool or `POST /admin/flags`. Under `admin` only the admin account gets the value and every other account is `shadow`; under `all` every account gets it; under `none` every account is `shadow`. The audience `all` with the value `yes` deletes everyone's plain copies, so it needs the owner's written yes. An account the admin set by hand (below) keeps its own value under `admin` and `all`, and loses it under `none`. The job reads the effective mode of the owner for every draft (`server/admin/flag-sql.js`). An admin sets another account's flag (typing its login to confirm) on the Encryption keys page, with `admin_set_user_encryption` or `POST /admin/users/:id/encryption` (audited). The same page, `admin_encryption_stats` and `GET /admin/encryption` show the counts per table, per user and in total; each user sees their own on the private drafts page (`GET /encryption`, `encryption_stats`) ([#764](https://github.com/Shaked/x-thread-draft-tool/issues/764)).

| Value | The job | Plain copy (`plain_backup`) |
|---|---|---|
| `shadow` (default) | Seals the account's drafts. On every `--apply` and `--verify` it checks that each sealed value opens to its backup. | Kept |
| `no` | Skips the account (counted as `skipped_rows`). Its old drafts stay plain. | Untouched |
| `yes` | Seals the account's drafts and reads every row back. | Not written; any older one is deleted after the read-back passes |

- New saves are sealed in every mode (#389); the flag only governs old drafts and the plain copy.
- A sealed value that does not open to its backup is counted as `backup_differs` (never shown). A job run with such a row stops (exit 2);
  for a `yes` account that draft keeps its backups until someone looks.
- Deleting a backup happens only for a `yes` account: in the job (above) and when that account locks a draft. `shadow` and `no` keep
  the copy when a draft is locked.

## How the backup works
- Migration `022_plain_backup.sql` adds `plain_backup jsonb` to the three tables. Nothing in the app reads it.
- `--apply` writes the plain originals of a row into `plain_backup`, with `sealed_md5` (an MD5 of the sealed value it wrote).
- `--restore-plain` restores a row only if its stored value still has that `sealed_md5`. A row edited after the apply is not restored (it keeps the user's edit) and is counted as `changed_since_apply`.
- A restored backup stays in place, marked `restored`. A later `--apply` may replace it.
- A row with a live backup that holds plain values again blocks: the job stops and counts it as `blocked_rows` (exit 2). Look at it by hand; nothing is overwritten.
- Locking a draft clears its backup copies in the same transaction only when the account's `encryption` flag is `yes`.
- Deleting a user removes the rows and their backups.

## Where to run it
- Web: Admin → Encryption keys (`/admin/keys`), section "Encrypt existing drafts".
- REST: `POST /api/admin/encryption/job` with `{ mode, batch, offset, confirm_login }` (admin web session and `x-xt-admin: 1`).
- MCP: `admin_encrypt_drafts` (the same route; `destructiveHint: true`).

Rules of one call:
- One call is one step: at most `batch` unlocked drafts (1 to 100, default 100), starting `offset` drafts in (id order).
  The answer has the counts, `next_offset`, `unlocked_drafts` and `work_left`. Call again with `offset` = `next_offset`
  while `work_left` is true. No background process runs.
- An apply step past the last unlocked draft clears one batch of locked-draft backups of `yes` accounts.
- `dry-run` (the default) and `verify` write nothing and need no login. A dry run step gives the same counts as the CLI
  (`--batch N --max-batches 1` from the same place).
- `apply` and `restore-plain` need `confirm_login`: your own login, typed. It is checked inside a transaction that holds your
  user row, with the hourly limit (120 of these calls an hour, `ADMIN_LIMITS.encryptJob`).
- Each `apply` or `restore-plain` call writes one audit row, `encrypt_drafts`: `started`, then `done` or `failed`, with counts only.
- Answers, logs and audit rows hold counts only: never draft text, a key, an id of another user or backup content.
- Drafts created, deleted or locked between calls can shift the offset by a few drafts. The last verify and a dry run from
  offset 0 show anything left; run another apply pass from 0 if so (a rerun is a no-op for sealed rows).

## Run order
1. Deploy the version that has migration 022 to the environment (the build runs the migrations). Sealing must be on
   (the cutover): `apply` refuses before it.
2. Dry run from offset 0 to the end. Read the counts.
3. Apply one small step (step size 1 or 10). Then verify from offset 0 to the end.
4. Apply from offset 0 until `work_left` is false. Then verify again. Expect `plain=0`, `older=0`, `unreadable=0`,
   `failed_to_open=0`, `backup_differs=0`.
5. Preview first, then Production. An apply on Production is the owner's call. Run the deployed smoke test after.
6. Rolling back: `restore-plain` from offset 0 until `work_left` is false.

Secrets: the master keys `DRAFT_MASTER_KEY_1` (and higher numbers when rotated) are Vercel variables of each environment.
Production's are nowhere else; Preview's comes from 1Password ([secrets.md](./secrets.md)). The app checks them against the fingerprints the database stores before any write.

The GitHub Actions workflow `Encrypt drafts` now runs the dry run only (counts, no master key). It needs only
the production database address, which it reads from 1Password on `main` (item `x-thread-draft-tool-DATABASE_URL_UNPOOLED`,
[secrets guide](secrets.md)). It has one target: the GitHub environments `preview` and `production` held the same address.
Any `DRAFT_MASTER_KEY_*` secret still set in those environments is unused; the owner can delete it.

Run it locally: `DATABASE_URL_UNPOOLED=... node scripts/encrypt-drafts.mjs --dry-run`.

## Other columns
Every run lists the text columns outside the sealed set. `user text still plain` names columns that hold text people wrote
(revision labels, actor names, API token names, app names, user display names). `admin text still plain` names text an admin wrote (suspension reasons, audit details) with a count of non-empty values. `unclassified text column`
names a column this job does not know: a follow-up task decides whether it needs sealing and adds it to the lists in `server/encrypt-job.js`.

## Clearing the backup
The owner decided on #391 that the flag governs it: only an account set to `yes` loses its plain copy. No account is set to `yes` by this change; setting a flag is an admin action.

## Tests
`tests/api/encrypt-drafts.test.js` (PGlite, fake data): dry run changes nothing; apply then verify passes; a forced mismatch rolls its
batch back; a second apply is a no-op; restore gives the exact old rows and spares later edits; an old key is re-sealed;
admin delete works on encrypted rows. `tests/api/lock-draft.test.js` checks that locking clears the backups.
`tests/api/encrypt-drafts-in-app.test.js`: the in-app steps give the CLI counts, the typed login, the limit, one audit row per
write call, counts only (leak checks), and 404 for anyone but the admin on REST and MCP.
