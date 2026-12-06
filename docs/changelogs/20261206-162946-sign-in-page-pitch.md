# The sign-in page now says what the product is: AI apps, the API for agents, private drafts

- A signed-out visitor sees five short lines: English and Hebrew, AI apps over MCP, the API, locked drafts, links that expire.
- A quiet link under the buttons, "For AI agents and developers", opens the page for agent builders.
- The page says nothing posts to X for you.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/issues/850
Screens: / signed out

## Technical details

- `src/components/LoginPage.jsx`: new subtitle, new `FEATURES` list, a ghost `Button` with `href="/llms.txt"`. Tests in `tests/unit/LoginPage.x.test.jsx`.
- Docs: `README.md` intro and `docs/features/platform-and-auth.md`.
