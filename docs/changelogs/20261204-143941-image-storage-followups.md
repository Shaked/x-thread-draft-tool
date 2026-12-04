# Private image checks and draft lists are lighter and safer

- Draft lists in the app and the MCP tool now show private images through short signed links, as a single draft does.
- Attaching a stored image to a post checks that it exists without downloading it.

Area: Security
Screenshot: not needed, the same images show; only the link behind them changes
Link: https://github.com/Shaked/x-thread-draft-tool/pull/791

## Technical details

- `server/blob.js`: new `head` backend call (`@vercel/blob` `head`, metadata only; `BlobNotFoundError` gives null). `privateBlobExists` uses it, so the body is never read. A backend without `head` answers false.
- `server/routes/drafts.js`: `GET /api/drafts` (full, not summary) runs `signPosts` on the posts, as `GET /api/drafts/:id` already does. The MCP `list_drafts` tool calls this route, so both surfaces are fixed.
- `server/mcp/ui/index.js`: comment only. The view CSP takes the image host from `PUBLIC_APP_URL` alone. The store config has no app origin, so this stays; without `PUBLIC_APP_URL` the views show no private image. Checked in code, not on a deployment (`PUBLIC_APP_URL` in production: not checked).
- Browser duplicate (`src/components/DraftList.jsx`) calls `POST /api/drafts/:id/duplicate` through `draftsApi.duplicate`, so a copy stores the private addresses, never the signed links of the list.
- Matrix: `docs/architecture/client-matrix.md`, the Tool results cells name the new test.
- Tests: `tests/api/private-images.test.js` (3 new; the fake store has `head` and counts `get` calls). The three fail without the server change.
- Docs: `docs/features/media-attachments.md`.
