# The Hebrew guide for AI apps now explains long posts

- A test now checks that an AI app reads back the fixed text of a long post, the way the app shows it.
- The Hebrew MCP guide now explains long posts the same way as the English guide.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/796

## Technical details

Issue #789 (follow-ups of #661). `tests/api/post-long-edit.test.js`: the MCP accept cases read the draft back with `get_draft` instead of the database. `docs/agents/mcp.he.md`: one paragraph on the 280-character rule and `allow_long`.
