# #382 split: images kept by history (Part A) and retention (Part B)

Status: spec only, no product code. Epic #273, plan `docs/plans/revisions-and-encryption.md` section 2.5 (task H8).
Why split: #382 mixes a change that only protects data (never delete a file a revision still uses) with a change that
deletes data (retention and compaction). The owner decision of 2026-11-27 (#273, "H1-Q1 history length") is: **keep every
revision, no automatic deletion yet; deleting history needs Shaked's yes.** So Part A can start now and Part B stays held.
Task ids are `H81` and `H82` so the "Net lines" check (`scripts/net-lines.mjs`, `Task [A-Z]?\d+`) accepts them.

## What the code does today (checked on main at e9dfd8d)

- **Revision tables exist** (task H2, `db/migrations/015_draft_revisions.sql`): `draft_revisions` and `draft_post_versions`,
  both `on delete cascade` from `drafts`. Every revision is kept; nothing compacts.
- **`usedImageUrls` reads only `drafts.posts`.** `server/routes/drafts.js:167-179`: the SQL is
  `exists (select 1 from drafts d where d.user_id = $1 and (... d.id <> $3) and strpos(d.posts::text, <url>) > 0)`.
  It never touches `draft_revisions` or `draft_post_versions` (`draft_post_versions.body` holds the whole post object, so
  its `images: [{url}]` is where an old image URL lives). **An image used only by a kept revision is therefore reported
  unused and deleted.** Callers that delete a file on that answer:
  1. `server/routes/images.js:65` `DELETE /api/images` with `if_unused: true` (MCP `remove_image` uses it, `server/mcp/tools.js`).
  2. `server/routes/draft-edits.js:91` `cleanUp` after `remove_image`, `remove_post` and any edit that drops an image (`planned.removedImages`).
  3. `server/routes/drafts.js:183-187` `deletableImageUrls`, used by `publishDraft` (`:406`) and `deleteDraft` (`:430`).
  Effect: remove an image from a post, the file is deleted, and restoring an older revision (H6) shows a broken image.
- **Admin counts are already done.** `COUNTS_SQL` in `server/admin/delete-user.js:17-27` already counts `draft_revisions` and
  `revision_posts`; `tests/api/admin-delete.test.js:147` and `:170` pin them, and `tests/api/admin-schema.test.js:67-79`
  lists both tables. #382's "Admin delete (A9)" bullet is stale: no work remains there (Part A only re-checks it).
- **Delete draft** (`drafts.js:427-433`) deletes the files of the draft's posts that no *other* draft's posts use, then the row
  (revisions cascade). A file only an old revision of that draft used is never listed, so it stays in Blob as an orphan.
  Same today and after Part A; Part B removes it.
- `DELETE /api/images` without `if_unused` deletes unconditionally (`images.js:69`); it is the caller's explicit choice and
  is not changed by either part (noted, not a gap in this scope).

## Part A: images kept by revision history (deletes nothing)

**Goal.** A file that a kept revision (of the same user, any draft) still uses is never deleted by `remove_image`,
`remove_post`, `DELETE /images if_unused` or publish of another draft. Rows and files are never added to the delete
set by this part; it only shrinks it. (Stricter than "no extra deletion": the deleted-draft orphan stays until Part B.)

**Done when.**
- `usedImageUrls(run, uid, urls, exceptDraftId)` also returns a URL found in `draft_post_versions.body::text` of any draft of
  `uid`, using the same JSON-escaped comparison and still **one statement** per call. Rows of draft `exceptDraftId` are
  excluded from **both** sources (posts and versions): publishing or deleting draft X is not blocked by X's own history,
  so publish still deletes its images as today ("Publish: unchanged", plan 2.5) and a later restore drops the missing ones (H6).
- A URL used only by a version row of another draft of the same user is kept; a version row of another user never counts
  (the query joins `drafts.user_id`).
- No change to `deletableImageUrls` callers' order of work (files after commit for publish; rows after files for delete).
- Admin counts: no code change. The test that pins them still passes (`admin-delete`, `admin-schema`).
- Query count per request is unchanged (`tests/api/query-budget.test.js`); the extra table is inside the same SQL.
- Cost note in the PR: the scan reads `draft_post_versions.body` of the user's drafts, so it grows with history until Part B.
  Measure it with the 400-step fixture of the Tests list and say the time; no index is added in this part (not checked
  whether one is needed; if the measured call is over 50 ms in PGlite, stop and report to Opus).

**Tests** (`tests/api/draft-revisions-images.test.js`, under 2 s, fake data and a fake blob, starts with `// @vitest-environment node`):
1. An image removed from the current post but kept by an older revision: `remove_image` and `DELETE /images if_unused` answer
   `deleted: false` and the file stays; `usedImageUrls` returns it.
2. Same through `remove_post` (the `cleanUp` path in `draft-edits.js`).
3. Publishing draft B does not delete a file that only draft A's old revision uses; publishing draft A (whose own history holds it) still deletes it (unchanged).
4. Deleting draft A deletes its post files as today and does not delete a file that draft B's revision uses; a file only A's own
   revisions used stays (documented as Part B's job).
5. Another user's revision with the same URL text does not keep the file.
6. Tab, quote and backslash URLs (existing case at `tests/api/images.test.js:333`) also match inside a version body.
7. Existing tests in `images.test.js`, `draft-edits*.test.js`, `admin-delete.test.js`, `admin-schema.test.js` unchanged and green.

**Files.** `server/routes/drafts.js` (`usedImageUrls`, its doc comment), the new test file, changelog,
`docs/features/draft-management.md` and `docs/features/media-attachments.md` (one line each: a file stays while a revision uses it),
`docs/plans/current.md` only if priorities change. No migration. `server/routes/images.js` and `draft-edits.js` need no edit
(they call `usedImageUrls`); touch them only if a test shows otherwise.

**Depends on.** #375 (H2, merged: migration 015 is on main). Not on H1-Q1: it deletes nothing.
**Executor and validator.** Haiku 5.5 (Sonnet 5.5 if it fails the same step twice). Validator Opus (SQL and a data-deletion path).
**Size.** S. **Labels.** `task` (not `held`, not `owner`).
**PR body line.** `Implements #273 Task H81`

## Part B: retention and compaction (deletes data, owner-only)

**Goal.** Bound the size of a draft's history, and delete the files and rows nothing needs any more, with Shaked's yes.

**Done when** (numbers are H1-Q1 option a; use the numbers Shaked answers, they are not decided):
- Retention: every revision for 30 days; older ones keep only the last revision of each UTC day; at most 300 per draft, oldest
  first; the newest revision, and any revision whose `seq` is needed to rebuild a kept one, is never removed.
- `server/revisions-compact.js`: one transaction per draft removes the dropped `draft_revisions` rows, then the
  `draft_post_versions` rows no kept revision needs (a row is needed when it is the newest row of its post at or before some kept `seq`;
  `null` body rows that end a post count the same way). Rebuilding every kept revision gives the same state as before.
- Runs on write when the new `seq` is a multiple of 50, after the response is built. Failure logs `[revisions] compaction failed`
  with the draft id only (never text) and changes nothing. Never run by hand on production.
- Files: compaction deletes files only the removed rows used, **files first, then rows**; a file delete failure keeps the rows.
  It uses the Part A `usedImageUrls`, so a file a draft or a kept revision of the user uses is never deleted.
- Delete draft deletes the owner's files used by its posts or its revisions (only when no other draft or kept revision uses
  them), then the row. This removes today's orphans.
- Held by default: the issue keeps labels `held` and `owner` until Shaked answers H1-Q1 with a yes to deleting history; no code
  starts before that. Until then the default stays "keep every revision".

**Tests** (`tests/api/draft-revisions-retention.test.js`, under 2 s, fake data): 400-step history with back-dated `created_at`:
the kept set matches the rule; every kept revision rebuilds to what was written at that step; an image used only by an old kept
revision survives `remove_image`; an image used only by a removed revision is deleted, files before rows; a file delete
failure keeps the rows; compaction failure leaves everything unchanged and logs only the draft id; deleting the draft deletes
its revision-only files and keeps a file another draft's revision uses; the 50th-write trigger point (49 no run, 50 runs, 100 runs);
admin dry run still shows the counts.

**Files.** `server/revisions-compact.js`, `server/routes/drafts.js` (delete-draft file set, compaction hook), the test file,
changelog, `docs/features/draft-management.md`, `docs/plans/revisions-and-encryption.md` (section 2.5 status), `docs/plans/current.md`.
Likely a hook in `server/revision-actor.js` or the edit routes; decide in the PR (not checked).

**Depends on.** Part A merged, #375 (H2), and an owner answer on H1-Q1 that allows deletion (`owner`).
**Executor and validator.** Haiku 5.5 (Sonnet 5.5 if it fails the same step twice). Validator Opus (data deletion).
**Size.** M. If the PR passes about 400 changed lines, split it in two: B1 (row compaction) and B2 (file deletes and the delete-draft path). L is not allowed.
**Production check.** Smoke-deployed run of the merge commit green, job log quoted.
**PR body line.** `Implements #273 Task H82`

## Order and what stays open

1. Part A (new issue, starts now) then Part B (#382 itself, body replaced by the Part B text above, labels `task`, `held`, `owner`).
2. Rule I could not find and read strictly: "Part A deletes nothing" was taken as "adds nothing to what is deleted", so the
   revision-only files of a deleted draft stay as orphans until Part B, and the unconditional `DELETE /images` is left alone.
3. Not checked: Postgres size of `draft_post_versions` on real data, and whether the scan needs an index.
