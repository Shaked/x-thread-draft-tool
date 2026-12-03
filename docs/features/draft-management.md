# Draft Management

- Create, edit, list, and delete drafts.
- Published/archive state for completed drafts.
- Owner vs shared-view behavior separation.
- Locked drafts, server format (#394, PR A of 2): a locked draft's title and post text are ciphertext sealed in the browser to the user's key; the server checks shapes, never opens them, refuses plain text on a locked draft and ciphertext on a normal one (400), and gives every caller but the browser the structure only (ids, order, X length, image counts) with "This draft is locked. Open it in the browser to read it." Move, remove, publish, delete and restore work on the ciphertext; duplicate, export, share links, image bytes and upload links answer 409. Details: [docs/architecture/private-drafts.md](../architecture/private-drafts.md).
- Locked drafts, sealed writes (#394, PR B): an AI app or an API token writes a locked draft with plain text (`create_draft` with `locked: true`, `update_post`, `add_post`, `update_draft` title, and the REST routes); the server seals it at once to the user's public key and keeps no copy, and seals an image fetched from a URL before storing it. Reads stay structure only. Not covered by "cannot read": the text passes the server once, and anyone with database access can replace the stored key. The browser editor for locked drafts is H18.
- Live updates in the open editor (#363): while the page is visible and nothing is unsaved or saving, it checks the draft every 4 s with `If-None-Match` (304 when unchanged), with 15 s checks after 2 min idle and a pause after 10 min (Resume or any input restarts). A newer version replaces the editor's copy, highlights the changed posts and shows "Updated just now".

## The app bar

Every signed-in page (the draft list, the editor and API tokens) shows the same bar. It holds the page's actions and a small sign-out button.

Sign out ends this browser's session on the server (the old cookie value stops working), removes drafts cached in this browser (IndexedDB `draft-*`) and shows the login page. It does not disconnect AI apps or API tokens; the settings page does that. The OAuth approval page has "Not you? Sign out" for the same purpose.

- **Phones (768 px and narrower):** a fixed bar at the bottom of the screen, 44 px high plus the phone's safe area, one row. Menus (Share, Export) open as a sheet above it.
- **Wide screens (769 px and wider):** no fixed bar. The same actions sit in the page header.
- **Hide:** the chevron at the end of the phone bar hides the actions. A small tab stays in the same corner to bring them back. The choice is kept in this browser only (`localStorage` key `xt-bar`) and holds on every signed-in page after a reload.
- The login page and shared previews (`/x-thread-preview/<token>`) have no bar.

## The menu

Every signed-in page has a menu button at the start of its header. It opens a left drawer (closed on load) with Drafts, Theme (Light, Dark, Match device), API tokens, Connected apps, and Sign out. Escape, a press on the dark area, a drawer link and a route change close it. While it is open the page behind cannot be focused and does not scroll; focus returns to the menu button on close. The phone bottom bar keeps its own Sign out.
- Post edits over REST and MCP (#412): `POST /api/drafts/:id/posts` adds a post, `POST /api/drafts/:id/posts/:postId/move` moves it, `DELETE /api/drafts/:id/posts/:postId` removes it. Each honours `If-Match` (412 on a stale version) and refuses a published draft (409). The editor still saves the whole draft.

- Partial post updates (#660): `PATCH /drafts/:id` (and `update_draft`, which calls it) merges each sent post into the stored post with the same id in one SQL statement: a key left out (`text`, `images`, `embeddedTweet`, any other) keeps its stored value; `embeddedTweet: null`, `images: []` and `text: ""` clear. A post with an id the draft lacks is added with `""`, `[]`, `null`. Stored posts not sent are removed and the sent order is the saved order. Sending only ids in stored order is a 200 with no write. The `update_draft` tool text is unchanged on purpose (a longer text moves the tool-discovery floors); the rule is in `docs/agents/mcp.md`, `docs/agents/api.md` and the OpenAPI summary.
- Damaged post list (#688): a stored `posts` that is not a JSON array is read as an empty list by the no-op check and the merge, so `PATCH /drafts/:id` saves the posts sent, `[]` included (it used to fail with a 500). A non-array row is never a no-op.
- Damaged post text (#710): `PATCH /drafts/:id/posts/:postId` on a draft whose stored `posts` is not a JSON array answers 404 "Post not found in this draft" and writes nothing (it used to fail with a 500).
- Read embeds (#657): reads (`GET /drafts/:id`, `list_drafts` with full posts, `get_draft`) give each post `embeddedTweet`, the tweet URL or `null` (never `""` or a missing key). Stored data is not changed; `export_draft` returns the stored posts.
- Outline embeds (#659): `GET /drafts/:id/outline` and `get_draft_outline` give each post `embeddedTweet`, the tweet URL or `null`, next to `images`; the write results do not.
- Draft history (#375, no UI yet): every write that changes posts or title stores a revision in the database (`docs/architecture/draft-revisions.md`). Nothing is deleted automatically.
- Who made each change (#376, no UI yet): a browser session is `Editor`, an OAuth client is named by its client name, a personal API token is `API token`, CI is `CI`, a one-time upload link is `Upload link`, and the Supabase import is `Import`. Each revision stores it (`docs/architecture/draft-revisions.md`).
- Read the history (#378; the History panel comes later): `GET /drafts/:id/revisions` lists revisions newest first with a one-line summary, and `GET /drafts/:id/revisions/:seq` returns the draft as it was then and the diff against the revision before, another one or the draft now. Owner only (404 otherwise), refused for view-as (403, via `redactForViewAs`). AI apps read it with `list_revisions` and `get_revision` (#380): one line per revision, and each changed post as its text before and after.
- Restore a revision (#379; AI apps use `restore_revision`, #380, which always sends the draft version): `POST /drafts/:id/revisions/:seq/restore` writes the state at `seq` as the new current state, as a new version and a revision "Restored revision <seq>". Nothing is deleted; later revisions stay. Owner only; `If-Match` with the version you read (a stale one is 412 with the current draft, nothing written); a published draft is 409; restoring the current state is a 200 with no write. Images whose file is gone are dropped from their posts and counted in `images_not_restored`.
- Kept images (#666): a removed image file stays in storage while any saved version of the same draft, or of another draft of the owner, still shows it; publishing or deleting the draft itself deletes files only its current posts use.

## History panel (editor)
The editor header has a History button. The panel lists revisions newest first (who, when, summary, Load more), shows one read-only, compares it with the current text ("Now" and "In revision N") or the revision before ("Before" and "After"), with a legend for the marks; rewritten and removed posts show their earlier text ( moved posts badged, every post box `dir="auto"`), and restores it after a confirm (If-Match; a 412 shows the conflict banner). Code: `src/components/HistoryPanel.jsx`. English only.
