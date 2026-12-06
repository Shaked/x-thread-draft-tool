# The agent guide names the browser-only features

- Agents reading the API guide now see that lock, unlock and share links of a locked draft are browser only, and that a token is refused for them.
- Agents can write, edit, share and export drafts through the API, as the signed-in user.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/858

## Technical details

- `public/llms.txt`: the intro no longer says everything the web UI does is available through the API; a "Browser only" list names lock, unlock (403 for a token) a share link of a locked draft (409 for a token, no link made), and export or duplicate of a locked draft (409). The quickstart share-link example says it is for a draft that is not locked.
- `docs/agents/api.md` and the `/api/openapi.json` description say the same.
- `tests/api/llms-txt.test.js` reads `public/llms.txt` and fails if the old sentence returns or the browser-only list is missing.
- Issue #857.
