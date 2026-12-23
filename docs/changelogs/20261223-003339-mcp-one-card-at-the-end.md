# AI apps show one card, after the last change

- Saving or editing a draft no longer shows a card each time. The assistant asks for one card after its last change, and it shows the finished thread.
- That last card sends the assistant only the totals, not the posts it just wrote. In a test with 20 posts the answer was about 95% shorter than a full read.
- An admin can bring back a card after each change on the Flags page.

Use: Ask an AI app to change a few posts of a draft, then look at the one card at the end.
Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1029

## Technical details

Implements #1021 Task 2 and #984.

- Flag `mcp_write_card` (`get_draft_only` by default, or `every_write`), read with the token check in `server/mcp/rate.js`.
- If that read fails because the table or column is missing or not allowed, the check runs again without the flag.
- By default the nine write tools have no view key, and their state line asks for one `get_draft` with `view: "card"`.
- `view: "card"` keeps the posts in `_meta` for the view. When an app drops `_meta`, the view reads the draft itself.

Screenshot: ![The MCP write card section on the admin flags page, at 390 px](img/20261223-003339-mcp-one-card-at-the-end.png)
