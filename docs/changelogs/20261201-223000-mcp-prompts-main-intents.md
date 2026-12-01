# AI apps get three more slash commands for the main intents

- Three prompts are added: `new_thread` (a thread on a topic), `my_drafts` (list saved drafts) and `share_draft` (a share link), each with English and Hebrew words in its description. Prompts are seven now.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/issues/280

## Technical details

`server/mcp/prompts.js` (three prompts, `topic` limit), `server/mcp/skills.js` (prompt list), `public/llms.txt`, `docs/agents/mcp.md` (table, and the note that a client without MCP prompts shows none), `docs/architecture/capabilities.md`, `docs/features/platform-and-auth.md`. Tests in `tests/api/mcp-prompts.test.js` and `mcp-sdk-client.test.js`. Discovery score and `baseline.json` unchanged: prompts are not in the tool corpus. Part of #280; implements #273 Task 6.
