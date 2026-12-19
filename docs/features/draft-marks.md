# Draft Marks

Marks let the owner point at words in a draft and say what the AI should fix, without editing. An AI app reads the marks through the connector, fixes the text and clears the marks. The plan is `docs/plans/draft-marks.md`; this file says what is built. Built so far: Task 1 (the flag, the table and the kinds). Nothing is visible to a person yet, except the admin's "Marks" switch.

## What exists

- **Flag `marks`** (`server/admin/flags.js`): values `off` and `on`, chooser `admin`. No row is seeded, so it reads as audience `admin` with `off`: nobody gets it, the admin included, until the admin sets the value to `on`. `GET /api/auth/me` answers `user.flags.marks` and `user.flags_covered.marks`. The admin page `/admin/flags` has a "Marks" section with Off and On and the audience choice, and the tools `admin_list_flags` and `admin_set_flag` list it.
- **Table `draft_marks`** (`db/migrations/026_draft_marks.sql`): one row per mark, with the draft, the owner, the post id, the kind, the range (`start_at`, `end_at`, at most 1000 long), the quote and the note. It goes with the draft or the user (`on delete cascade`). A mark write never touches the `drafts` row: no version, no revision. The database has no check on `kind`, so a new kind needs no migration.
- **Sealing** (`server/data-crypto.js`): the fields `markQuote` and `markNote` seal and open like post text. The place is the user, the draft and the mark id, so a value sealed for one mark does not open for another. The routes that write marks come in Task 2.
- **Encryption job** (`server/encrypt-job.js`): `draft_marks.quote` and `draft_marks.note` are sealed columns (written sealed by the marks routes; the job does not seal old plain marks, which are short-lived). `draft_marks.post_id` and `draft_marks.kind` hold no user text.
- **Kinds** (`src/utils/markKinds.js`, shared by the server and the browser): five fixed kinds, `hebrew`, `voice`, `shorter`, `clearer` and `note`, each with a UI label, a short label, an underline style (colour is never the only signal), and what an AI app reads, in English and Hebrew.

## Tests

`tests/unit/markKinds.test.js`, `tests/api/draft-marks-schema.test.js`, `tests/api/flag-audience.test.js` (the marks flag), `tests/api/admin-flags.test.js`, `tests/api/data-crypto.test.js` (the new fields), `tests/api/encrypt-drafts.test.js` (no unclassified column) and `tests/unit/AdminFlagsPage.test.jsx`.
