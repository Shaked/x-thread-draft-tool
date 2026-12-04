# AI apps can fix a long post and read the fix back

- An AI app can fix a small typo in a post that is already over 280 characters, and the app shows the fixed text when it reads the draft.
- The Hebrew MCP guide now says the same about long posts (`allow_long`) as the English guide.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/796

## Technical details

Issue #789 (follow-ups of #661). `tests/api/post-long-edit.test.js`: the MCP accept cases read the draft back with `get_draft` instead of the database. `docs/agents/mcp.he.md`: one paragraph on the 280-character rule and `allow_long`.
