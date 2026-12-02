# Thread view has one action row

- In the AI app thread view, Open in editor, Full screen and Create share link, where the app offers them, are now one wrapping row.
- The view's buttons and focus ring use the purple accent from the design tokens. A test fails if the copied values drift.
- Spacing changed for the heading, the action row and the share card only.
- Checked only in a test host, not in ChatGPT, Grok or Claude. The action row is not in the screenshots.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/424

## Technical details

# Thread view: one action row and purple accent (#357, #273 V1)
- The MCP thread view puts "Open in editor", "Full screen" and "Create share link" in one wrapping row, and its buttons and focus ring use the purple accent from the design tokens (copied in `server/mcp/ui/tokens.js`, checked by `tests/unit/mcp-ui-tokens.test.js`).
- Before and after screenshots at 390 px, light and dark: `docs/screenshots/v1/`. The fixture draft has no editor link or share capability, so the action row itself is not in those screenshots.
