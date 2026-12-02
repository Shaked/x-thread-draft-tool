# Sharing and Export

- The post header on a share page puts the handle and date in an LTR span (`dir="ltr"`), so an RTL post shows "@handle · date" in order (`server/share/render.js`).
- Drafts are private: only the owner can open or export a draft by id. Other people see a draft only through a share link.
- Share links are stored on the server, each with an expiry time (`/x-thread-preview/<token>`, rendered by `/api/share/<token>?format=html`, or `/api/share/<token>.md`). The **Share** button makes a reusable link that stops after 15 minutes, 1 hour (default), 1 day or 7 days, and copies the preview link. The API accepts any lifetime from 60 seconds to 7 days.
- The **X Thread** and **Agent link** buttons make one-time links that stop after 1 hour, whichever is first: one read, or the expiry.
- In an app that shows MCP views, `create_share_link` shows a share card with the links, Copy and the time left. Showing the card does not use up a one-time link.
- In an AI app that shows no views, `list_drafts` adds a table, `export_draft` a fenced block and `create_share_link` a link with its expiry, as one text part after the JSON (#293). A long text is cut at 8000 characters.
- In the thread view, "Create share link" sits in the same action row as "Open in editor" and "Full screen" (#357). The buttons use the purple accent from `src/styles/tokens.css`, copied into `server/mcp/ui/tokens.js`.
- The owner can stop a link at once (API: `DELETE /api/drafts/:id/share-tokens/:token`, or all links of a draft; MCP: `revoke_share_link`).
- **Export** is a button next to Share, on phones and on desktop. Its menu has four actions: Copy thread, Copy with numbers (clipboard), Download Markdown and Download JSON. The menu opens above the bottom bar on phones.
- The share-link view table (#669) holds no token, no draft text, no raw IP and no raw user agent: a /24 or /48 prefix, a short reference of the link, and a summary of the browser. Nothing records a view yet. The admin switch `share_views` is off by default and is only stored.
- When the owner's `share_views` switch is on, the HTML share page shows a notice in English and Hebrew, below the thread: the author can see when the link was opened and how often, the viewer's country and part of their IP address, their browser and device, and their GitHub name and picture if signed in. Each line has its own direction. The notice is not in the markdown answer, and it sits at the bottom of the thread, so a long thread may hide it (`server/share/render.js`, `server/routes/share.js`, #670). Nothing is recorded by this change yet.
