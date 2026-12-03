# Private drafts, step 3: AI apps and share links with a locked draft

- AI apps now say plainly what they can and cannot do with a locked draft: they see "Locked draft, 7 posts", no title and no text, and a write says "Saved to a locked draft. You cannot read it back." (English and Hebrew).
- The slash commands that read a draft tell the assistant to answer that the draft is locked instead.
- You can share a locked draft from your browser. The link carries a key after `#` that is never sent to our server, and the other person's browser opens the thread with it. The markdown link and the AI-app link answer "This draft is private. Open the link in a browser."

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/issues/397

## Technical details

#397 (H17 of #273): `server/mcp/locked-text.js`, `server/mcp/tools.js`, `server/mcp/prompts.js`, `server/mcp/state-line.js`, migration `020_locked_share.sql` (`share_tokens.snapshot`), `POST /drafts/:id/share-tokens { snapshot }`, `GET /share/:token?format=sealed`, `src/utils/lockedShare.js`, the Share menu and the preview page. Design: `docs/architecture/private-drafts.md`.

Screenshot: not needed, no new screen; the preview page is the same frame.
