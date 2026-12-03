# Private drafts, step 3: AI apps and share links with a locked draft

- AI apps now say what they can and cannot do with a locked draft. They see "Locked draft, 7 posts", no title and no text.
- A write to a locked draft says "Saved to a locked draft. You cannot read it back." in English and Hebrew.
- The slash commands that read a draft tell the assistant to answer that the draft is locked.
- You can share a locked draft from your browser. The link has a key after the # sign that is never sent to our server.
- The other person's browser opens the thread with that key. The markdown link answers "This draft is private. Open the link in a browser."

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/724

## Technical details

#397 (H17 of #273): `server/mcp/locked-text.js`, `server/mcp/tools.js`, `server/mcp/prompts.js`, `server/mcp/state-line.js`, migration `020_locked_share.sql` (`share_tokens.snapshot`).
Also `POST /drafts/:id/share-tokens { snapshot }`, `GET /share/:token?format=sealed`, `src/utils/lockedShare.js`, the Share menu and the preview page.
Design: `docs/architecture/private-drafts.md`.

Screenshot: not needed, no new screen; the preview page is the same frame.
