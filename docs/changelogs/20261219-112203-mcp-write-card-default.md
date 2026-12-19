# AI apps show the thread card once, after the last write

- Saving or editing a draft no longer shows a card each time. The assistant reads the draft once after its last change, and that card shows the finished thread.
- An admin can bring back a card after each change with the mcp_write_card setting on the Flags page.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/995
Screens: /admin/flags

## Technical details
- `server/admin/flags.js`: flag `mcp_write_card` (get_draft_only default, every_write). Read in `server/mcp/rate.js`.
- `server/mcp/tools.js`, `server/mcp/state-line.js`, `server/mcp/server.js`, `server/mcp/skills.js`, `server/mcp/prompts.js`: no view key for the nine write tools by default; the next step in the state line and the instructions.
- Tool descriptions are unchanged, so the discovery floors hold.
