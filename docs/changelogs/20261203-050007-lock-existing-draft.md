# Locking a draft you already have, server side

- The server can now lock a draft you already have, with all its history, or unlock it again, in one step.
- Your browser encrypts every version of the text and every image; the server swaps them in at once or changes nothing.
- After a lock, no readable copy of that draft stays in our database. The button in the editor comes next.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/726

## Technical details

`server/routes/lock.js`: `GET /drafts/:id/rows`, `POST /drafts/:id/lock` and `/unlock` (browser session only, If-Match, one
transaction, history trigger in rewrite mode, a last check that no row of the draft keeps the other format, old files deleted
after the commit). `POST /images` takes `for=lock` and `for=unlock`. Restore re-checks `locked`. Browser helper:
`src/utils/lockDraft.js`. Tests: `tests/api/lock-draft.test.js`, the leak scan. The editor menu and confirm are part 2.

Screenshot: not needed, this part has no screen; the editor menu comes in part 2
