# AI apps get three more slash commands for the main intents

- Three prompts are added: a new thread on a topic, list my drafts, share a draft. Each has English and Hebrew words. Seven prompts now.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/issues/280

## Technical details

`docs/agents/mcp.he.md` (Hebrew section on the prompts, so both guides match). `server/mcp/prompts.js` (three prompts, `topic` limit), `server/mcp/skills.js` (prompt list), `public/llms.txt`, `docs/agents/mcp.md` (table, and the note that a client without MCP prompts shows none), `docs/architecture/capabilities.md`, `docs/features/platform-and-auth.md`. Tests in `tests/api/mcp-prompts.test.js` and `mcp-sdk-client.test.js`. Discovery score and `baseline.json` unchanged: prompts are not in the tool corpus. Part of #280; implements #273 Task 6. After review: `my_drafts` does not repeat a list a view already shows, `new_thread` passes the whole thread as one text, and a test checks that the new prompts mention `publish_draft` or `delete_draft` only in a "Do not" sentence.
