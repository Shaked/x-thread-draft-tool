# Thread view looks like X

- The thread view draws each post as an X-style card with an avatar, a post number and a character counter.
- The counter turns red with "over by n" when the post is too long.
- It also shows links as buttons, images only from our own image store, an embedded-tweet card and light and dark themes.
- Each post gets Hebrew or English text direction.
- No tool uses the view yet. The share page looks the same.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/219

## Technical details

# MCP thread view looks like X (T3, #173)

- The MCP thread view draws each post as an X-style card: avatar, post number, counter (`chars/280`, red with "over by n"), links as buttons, images from our Blob store only, an embedded-tweet card, light and dark themes, and Hebrew or English direction per post. Still not linked to any tool (T4 does that).
- The X card CSS moved from `server/share/render.js` to `server/share/x-css.js` with CSS variables; the share page looks the same.
