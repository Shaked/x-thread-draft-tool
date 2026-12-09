# Upload links point to the post list repair step

- Adding an image through an upload link to a draft whose post list is not valid now shows the same "save an empty post list first" hint as the other link steps.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/947

## Technical details

Screenshot: not needed, the answer of a route changes and no page does

- `server/routes/upload-links.js`: `uploadViaLink` checks `Array.isArray` on the stored posts before the file is stored and answers 400 with `POSTS_REPAIR`; the claimed slot is given back.
- Test: `tests/api/upload-links.test.js`.
