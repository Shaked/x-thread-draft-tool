# Upload links point to the post list repair step

- An image added through an upload link to a draft with an invalid post list now shows the "save an empty post list first" hint.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/947

## Technical details

Screenshot: not needed, the answer of a route changes and no page does

- `server/routes/upload-links.js`: `uploadViaLink` checks `Array.isArray` on the stored posts before the file is stored and answers 400 with `POSTS_REPAIR`; the claimed slot is given back.
- Test: `tests/api/upload-links.test.js`.
