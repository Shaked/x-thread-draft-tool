# Drafts list view in AI apps

- Listing drafts now shows a drafts list in hosts that support MCP Apps. It has one row per draft, with "Open in editor" and "View thread".
- "View thread" fetches the draft and then shows the thread view.
- The text and data results stay the same.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/221

## Technical details

# MCP drafts list view (#182, T5)
- `list_drafts` now shows a drafts list view in hosts that support MCP Apps: one row per draft, "Open in editor", and "View thread" (calls `get_draft`, then the thread view).
- New view `ui://x-thread/drafts.html`; the thread view is unchanged. `content` and `structuredContent` are unchanged.
