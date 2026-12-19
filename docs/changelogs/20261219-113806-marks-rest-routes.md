# Agents can read and clear marked words

- An agent with a token can read the words an owner marked in a draft, with what to fix, and clear them after the fix.
- Nothing changes in the app yet.
- Locking a draft deletes its marks.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/996

## Technical details

Implements docs/plans/draft-marks.md Task 2: `server/routes/marks.js` (`GET /drafts/:id/marks`, `POST /drafts/:id/marks`, `PATCH /drafts/:id/marks/:markId`, `POST /drafts/:id/marks/resolve`), the anchoring in `src/utils/markAnchor.js`, the delete in `server/routes/lock.js`, and `has_marks` in `GET /drafts/:id`. The routes answer 403 until the `marks` flag is on. The OpenAPI document, `docs/agents/api.md` and `public/llms.txt` describe them.

Screenshot: not needed, the routes have no screen yet and nothing changes in the app.
