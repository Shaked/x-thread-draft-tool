# Thread Composition

- Compose multi-post threads.
- Embedded tweet via API/MCP (#658): `PATCH /api/drafts/:id/posts/:postId` and `update_post` take `embeddedTweet` (a strict tweet link to set, `null` to clear), alone or with `text`; only the sent keys change.
- Character counting for 280-char constraints. The count reads "120/280" and turns red with "(n over)" past the limit. With the Components flag on (admin only: Admin > Feature flags), the digits roll when they change (Rare UI's animated counter, `src/ui/Count.jsx`); the text for a screen reader is the same and it is not a live region, so it does not announce each keystroke.
- A post over 280 is kept when the user decides so (#719). The editor keeps the red counter and shows a one-time, non-blocking notice per post ("Over 280. X shows this post with Show more, and only Premium accounts can post it. Keep it?", Keep or Shorten; Shorten hides the notice only until the page is reloaded); Save is never blocked and the publish dialog lists posts over 280. API and MCP callers need `allow_long: true` for a post over 280; a post that is already over 280 can be edited to a text that is not longer without it (#661). The 4000 raw-character cap is unchanged.
- Thread numbering workflows.
- Emoji picker support.
- Embedded tweet support. When an embedded link is not a tweet or the widget fails, the error shows "View tweet on X/Twitter" as an underlined link at least 44 px tall (in the light look the accent equals the body text, so the underline marks it as a link).

- Copy buttons (#662): On a picture, Copy image and Remove image are icon buttons: copy, and trash in the danger tone. Remove image shows only when the post can be edited. Copy image shows a check icon for two seconds. Copy link (beside Remove embed) and Copy on the post header, which copies text, link and images as one clipboard item (`text/plain` and `text/html`). Each says "Copied" for two seconds; a failure shows a toast. For X's composer: Copy for the text, then Copy image per picture. Code: `src/utils/clipboard.js`.
