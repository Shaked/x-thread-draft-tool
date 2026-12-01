# Restore tells the assistant whether it wrote anything

- An assistant that restores a revision can now tell from the result whether the draft changed, or whether the revision was already the current state.
- No change for people using the app.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/642

## Technical details

`restore_revision` puts the route's `written` flag in `structuredContent` (it was only in the text). Tests: `tests/api/mcp-revisions.test.js` (flag and the "Post N now, not in revision M:" wording of get_revision), `tests/api/draft-revisions-restore.test.js` (the REST flag). The text of restore_revision is unchanged.

Screenshot: not needed, API and MCP only
