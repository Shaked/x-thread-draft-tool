# The sign-in page now says what the product is: AI apps, the API, private drafts

- A signed-out visitor sees five short lines: write in English or Hebrew, connect your AI app as an MCP connector, everything in the web app is also open to agents through the API, locked drafts are encrypted by your browser, share with a link that expires.
- A quiet link under the buttons, "For AI agents and developers", opens the page for agent builders.
- The page says nothing posts to X for you.

Area: UI
Link: https://github.com/Shaked/x-thread-draft-tool/issues/850
Screens: / signed out

## Technical details

- `src/components/LoginPage.jsx`: new subtitle, new `FEATURES` list, a ghost `Button` with `href="/llms.txt"`. Tests in `tests/unit/LoginPage.x.test.jsx`.
- Docs: `README.md` intro and `docs/features/platform-and-auth.md`.
