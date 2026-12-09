# Restoring a revision refuses posts a save would refuse

- A revision whose posts break the save rules (for example two posts with one id) can no longer be restored: the app, the API and AI apps answer with the same message a save gives, and the draft stays as it was.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/943

## Technical details

Screenshot: not needed, the answer of a route changes and no page does

- `server/routes/revisions.js`: restore runs the revision's posts through `validPosts` (`lockedPosts` for a locked draft) before the image check and the write.
- Test: `tests/api/draft-revisions-restore.test.js`.
