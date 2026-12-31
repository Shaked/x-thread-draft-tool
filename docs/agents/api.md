# Using X Thread Draft Tool as an agent

Agents can write, edit, share and export drafts as JSON over HTTP, as the signed-in GitHub user. Lock, unlock and share
links of a locked draft are browser only (`/llms.txt` lists them). Start with `/llms.txt` (short) or `/api/openapi.json` (every endpoint).

- Preview: `https://x-thread-draft-tool-preview.vercel.app`
- Local: `npm run dev:api` → `http://127.0.0.1:8787`

## Auth

Two ways to authenticate. The bearer header wins when present: an invalid, expired or revoked
token is always `401`, never a fallback to the cookie.

| Credential | How you get it | Used for |
|---|---|---|
| `Authorization: Bearer xta_...` | MCP connector (OAuth), or device flow / `npm run agent:login` | REST API (`<origin>/api`) and MCP (`<origin>/api/mcp`) |
| `Authorization: Bearer xt_...` | Web UI `/settings/tokens` (hand-made, quick tests) | Every endpoint |
| `xt_session` cookie | Sign in with GitHub in a browser | Browser use; required to create tokens |

An access token (`xta_`) lasts 1 hour and is bound to one resource: a token for the REST API
is refused on `/api/mcp`, and the reverse. It refreshes with a rotating refresh token (`xtr_`,
90 days unused), at `POST /api/oauth/token` with `grant_type=refresh_token`. Reusing a spent
refresh token revokes its whole connected app, with one exception for a lost answer (#907): the same refresh
token sent again within 60 seconds of its rotation gets the same new pair back, once, as long as that new refresh
token has not been used. A third use, a use after 60 seconds, or a use from another client still revokes. A loopback redirect URI (`localhost` or `127.0.0.1`, http) matches a registered one with any port, so a CLI can pick a free port. At the token endpoint `resource` is optional: when it is absent, the resource the code was issued for is used. The MCP connector's tools are listed in `server/mcp/tools.js`; `tests/api/mcp-coverage.test.js` fails when a REST route has neither a tool nor a documented exclusion.

Hand-made `xt_` tokens are personal (they act as the GitHub user who created them), expire after
7 days at most, and can be revoked at any time. At most 20 are active per user. The plaintext is
shown once; the server keeps only its SHA-256 hash. An invalid, expired or revoked token is always
`401`, never a fallback to the cookie. A hand-made token older than 7 days (including tokens
created before the cap) gets a `401` whose message says it expired and points to the device flow
or OAuth.

### Connect as an MCP connector
Setup recipes, the tool list and troubleshooting: [mcp.md](./mcp.md).


Add `$BASE/api/mcp` as a remote MCP connector. The client discovers the authorization server from
`$BASE/.well-known/oauth-protected-resource/api/mcp`, you approve once with GitHub sign-in, and the
client refreshes its access token by itself.

**Sign-in limit on long authorize requests.** If you are signed out, the server keeps your authorize request (`/api/oauth/authorize?...`) across GitHub sign-in only when it is 2,000 characters or shorter. A longer one is dropped: after GitHub sign-in you land on the app's home page, not the consent page. You are signed in by then, so start the connection again from your client and the consent page opens directly. To avoid the extra step, keep `client_id`, `redirect_uri` and `state` short. A registered `client_id` and a `state` of a few dozen characters stay well under the limit.

### Get a token without a browser (device flow)

```bash
curl -s -X POST $BASE/api/auth/device/start -H 'content-type: application/json' -d '{}'
# → { "device_code", "user_code": "ABCD-1234", "verification_uri", "interval", "expires_in" }
# Show the user: "Open https://github.com/login/device and enter ABCD-1234"
curl -s -X POST $BASE/api/auth/device/poll -H 'content-type: application/json' \
  -d '{"device_code":"DEVICE_CODE","name":"Claude agent"}'
# 202 { "status": "pending" } → wait `interval` seconds and poll again
# 201 { "access_token": "xta_...", "refresh_token": "xtr_...", "expires_in": 3600,
#       "client_id": "device:Claude agent", "token": "xta_...", "user": {...} }
#     → store the refresh token; "token" is a deprecated alias of access_token
```

The device name is a connected app: signing in again with the same name reuses it, and a revoked
one is replaced by a new one. Device flow needs "Enable Device Flow" on the GitHub OAuth App
(one-time, done by the app owner).
Device sign-in asks GitHub for `read:user user:email` and follows the web sign-in email rules: a verified
email held by a suspended account answers `403`, and an X-only account with the same verified email
gains the GitHub id.

### Or from the browser

Sign in at `/settings/tokens`, create a hand-made `xt_` token (7 days max), copy it.

### Local CLI helper

```bash
node scripts/agent-login.mjs --base $BASE --name "Claude agent"   # saves the pair (mode 600)
XT_TOKEN=$(node scripts/xt-token.mjs) npm run smoke              # prints a fresh access token
```

`agent-login` writes `~/.config/xt/credentials.json` (directory 700, file 600): the base URL, the
client id, the refresh token and the current access token. `xt-token` returns the stored access
token while it is valid, otherwise it refreshes, saves the rotated refresh token and prints the new
access token. If it fails, it says to run `npm run agent:login` again. Set `XT_CREDENTIALS_FILE` to
use another file. Do not run two refreshes at once: two at the same moment, or a third send of the same token, still
revoke the connected app. `xt-token` guards this twice. A lock file next to the credentials file
(`credentials.json.lock`) makes several commands started together refresh once. A lock older than 60 seconds is
treated as left by a crashed command; one waiter at a time removes it (guard file `credentials.json.lock.break`).
The lock and guard use exclusive creation and each has an owner token. Commands in one module instance share
one pending stale check per lock path. This stops a second waiter from taking a new guard just as its owner
releases it and then putting it back after release. Success and failure both end the shared check.
The stale check verifies the age again after renaming the file to a private name. It removes an old file and
puts a newer one back. The owner releases the lock in a final cleanup step even if the command fails. The second guard is a claim file
(`credentials.json.claim-<hash of the refresh token>`): a command creates it before it sends a refresh token, so
each refresh token is sent once, even if a lock was lost. The request stops after 20 seconds. If it stops, the server answers 5xx, or
a command is killed after claiming, the claim stays, the next command says an earlier command did not save its
result, and you run `npm run agent:login` again.

## Error format and status codes

Errors are JSON: `{ "error": "message" }`.

| Status | Meaning |
|---|---|
| 400 | Invalid input (the message says what) |
| 401 | Not signed in, or invalid/expired/revoked token |
| 403 | Refused (for example, creating a token with a bearer token, managing API tokens with an OAuth access token, or a foreign origin with a cookie) |
| 404 | Not found, or not yours (writes never reveal that another user's draft exists) |
| 409 | Token limit reached (20 active tokens): the message says to revoke one, then create a new token |
| 410 | Share link expired, stopped, already used, or unknown |
| 413 / 415 | Too large / wrong content type (images) |
| 502 | GitHub or the image host failed |
| 503 | Drafts are briefly unavailable: the server key of an environment that stores encrypted drafts is missing or wrong (#389). Nothing was written; try again later. A rotation of the server key (#756) re-wraps only the per-user keys: draft text, answers and ids stay the same |

## Limits

- Post text: the write endpoints reject text longer than 4000 characters. A post over 280 as X counts them is saved only with `"allow_long": true` in the request body, and only after the user agreed (X shows Show more, and posting it needs Premium). Without it the answer is 400: `Post is N characters as X counts them, over 280. Ask the user; send allow_long: true to keep it (X Premium shows Show more).` In a list of posts the answer names every one that is too long, with its place and length: `2 posts are over 280 characters as X counts them: post 2 (281), post 4 (300). …`. This holds for `POST /api/drafts`, `PATCH /api/drafts/:id`, `POST /api/drafts/:id/posts` and `PATCH /api/drafts/:id/posts/:postId` (and the MCP tools `create_draft`, `update_draft`, `add_post`, `update_post`); the browser editor needs no opt-in on the first two. One exception without the opt-in: `PATCH /api/drafts/:id/posts/:postId` accepts a post that is already over 280 when the new text is not longer (#661). Use `POST /api/threads/split` to split long text. Counts follow the X rules: a URL counts 23, an emoji counts 2, Hebrew and Latin letters count 1. `chars` in the answers uses the same count.
- Posts: each post in `posts` must be an object with a string `id`. Any other post makes a create or update answer `400` and write nothing. Drafts saved before this rule still read as they are.
- Images: 4 MB each, `image/*` only, up to 4 per post.
- Request bodies: 1 MB for JSON (100 KB for `/api/threads/split`).
- Draft lists: `limit` 1–200, default 100; there is no cursor yet.

## Endpoints

Set `BASE` and `TOKEN` first. "Owner" means the draft must belong to the token's user.

### Identity

```bash
curl -s $BASE/api/auth/me -H "Authorization: Bearer $TOKEN"        # { user, auth: "token" }; user.flags is what each feature flag gives you
curl -s -X POST $BASE/api/auth/logout                               # browser sessions only
```

`POST /api/auth/logout` ends this browser's session on the server (the cookie value stops working at once). It does not disconnect AI apps or API tokens: the Connected apps page (`/settings/apps`) does that for apps, and the API tokens page (`/settings/tokens`) for tokens.

### Tokens

```bash
curl -s $BASE/api/tokens -H "Authorization: Bearer $TOKEN"                     # list (no secrets); xt_ or session only, OAuth gets 403
curl -s -X POST $BASE/api/tokens -H 'content-type: application/json' \
  -H "Cookie: xt_session=..." -d '{"name":"laptop","expires_in_days":7}'       # session only
curl -s -X DELETE $BASE/api/tokens/TOKEN_ID -H "Authorization: Bearer $TOKEN"  # revoke
```

### Encryption of your drafts

```bash
curl -s $BASE/api/encryption -H "Authorization: Bearer $TOKEN"   # { mode, tables: { drafts, draft_revisions, draft_post_versions }, total }
```

Counts only, for your own drafts: `rows`, `plain`, `current` (sealed with your current key), `older` (sealed with another key) and `with_backup` (a plain backup copy is kept), `restored_backup` (a restored copy that still holds plain text on disk; `with_backup` does not count it) and `locked_with_backup` (a plain copy still kept for a locked draft), per table and in `total`; `mode` is your account's `encryption` mode (`shadow`, `no` or `yes`), set by the app's owner. Never draft text, a key or a backup. Locked drafts are not counted in the other five numbers.

### Drafts

For an embedded post, send `https://x.com/name/status/123` or `https://twitter.com/name/status/123`. Use a handle of up to 15 letters, digits or underscores and a numeric status ID. Omit query strings and fragments. Send `null` to clear it. Full draft writes also treat blank strings as empty and reject any other invalid address before saving the draft. Single-post edits require a link or `null`.

The draft parser accepts a legacy `chars` count from earlier `create_thread_from_text` output and discards it from the copy it saves. Only `id`, `text`, `images` and `embeddedTweet` belong on a post. Rejecting extra fields keeps unrecognized user text out of storage. If an older draft contains an unsupported address, omit that field on an update to keep the stored value until the writer replaces or clears it. Lock conversions and revision restores check the stored post structure and preserve older addresses. Readers still refuse to open them.

Draft text is stored encrypted with a server key where the environment has one (#389): titles, post texts and embedded tweets. Every answer is plain text as before, so a client changes nothing; a value in the `xenc1:` form is never sent and a plain one that looks like it is refused (400).

```bash
# List (published=true|false is required; limit optional)
curl -s "$BASE/api/drafts?published=false&limit=50" -H "Authorization: Bearer $TOKEN"

# Create
curl -s -X POST $BASE/api/drafts -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"title":"Launch","posts":[{"id":"p1","text":"Hello","images":[],"embeddedTweet":null}]}'

# Summaries of the list (no post text): add view=summary. Counts only, so it stays small.
curl -s "$BASE/api/drafts?published=false&view=summary" -H "Authorization: Bearer $TOKEN"

# Outline (owner only): per post index, chars, remaining, over_limit, image_count, images, embeddedTweet (the tweet url or null) and a 40-character preview
curl -s $BASE/api/drafts/DRAFT_ID/outline -H "Authorization: Bearer $TOKEN"

# Revisions (owner only, 404 for anyone else): newest first, limit 1..100 (default 30), before=<seq> for the next page (next_before in the answer).
# Each has seq, version, created_at, actor_kind, actor_name, label and summary (a line like "changed post 2, added post 5 after post 4"; no post text).
curl -s "$BASE/api/drafts/DRAFT_ID/revisions?limit=30" -H "Authorization: Bearer $TOKEN"
# One revision: the draft as it was then (state) and diff from the revision before. against=<seq> picks another one; against=current compares with the draft now.
curl -s "$BASE/api/drafts/DRAFT_ID/revisions/7?against=current" -H "Authorization: Bearer $TOKEN"

# Who opened your share links (owner only, 404 for anyone else): { total_views, unique_viewers, viewers }; a signed-in viewer by GitHub login, name and avatar (no IP), an anonymous one by ip_prefix and country, bots and AI apps as kind app (not counted). DELETE clears them.
curl -s $BASE/api/drafts/DRAFT_ID/share-views -H "Authorization: Bearer $TOKEN"
curl -s -X DELETE $BASE/api/drafts/DRAFT_ID/share-views -H "Authorization: Bearer $TOKEN"

# Restore a revision (owner only): the state at seq becomes the current state, as a new version and the revision "Restored revision 7".
# Send the version you read as If-Match (for example "21"); a stale one is 412 with the current draft and nothing is written.
# Answer: { draft, restored_from, images_not_restored, written }; written is false when the revision already equals the draft (a 200 with nothing written, even with a stale If-Match). Images whose file is gone are dropped from their posts and counted.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/revisions/7/restore -H "Authorization: Bearer $TOKEN" -H 'If-Match: "21"'

# Read by id (owner only: another user gets 404, no token or session gets 401). Each post has embeddedTweet: the tweet url or null, never "" or a missing key (#657)
# MCP get_draft: structuredContent has every post in full. In the text parts the post text is in the thread text only, or in the JSON too when the thread text is cut at about 8,000 characters.
# The answer is { draft, has_marks }: has_marks is true when the owner has marks on and the draft is not locked and has an open mark (see Marks below); a locked draft's answer has no has_marks.
curl -s $BASE/api/drafts/DRAFT_ID -H "Authorization: Bearer $TOKEN"

# Did it change? Send the ETag you hold as If-None-Match: 304 with no body when the version is unchanged (#360). A weak tag, * or a malformed value gets the draft.
curl -s -o /dev/null -w '%{http_code}\n' $BASE/api/drafts/DRAFT_ID -H "Authorization: Bearer $TOKEN" -H 'If-None-Match: "3"'

# Update title and/or posts (owner). Atomic; sending what the draft already holds is a 200 with no write.
# Each sent post is merged into the stored post with the same id: a key you leave out (text, images, embeddedTweet) keeps its stored value; send images [] or embeddedTweet null to clear. A post with an id the draft lacks is added with text "", images [] and embeddedTweet null. Stored posts you do not send are removed. The sent order is the saved order.
# Same If-Match rules as the per-post PATCH below (see "Concurrent edits").
# A published draft is read-only (#952): 409 "This draft is published. Duplicate it to edit." with no write, with the current tag, no tag or an old tag, and for a replay too. This holds for a locked draft's title (apps and tokens) as well.
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"posts":[{"id":"p1","text":"Edited"},{"id":"p2"}]}'

# Change the text, the embedded tweet or both of one post (owner). Only the keys you send are written; images and other posts stay as they are.
# embeddedTweet is a link like https://x.com/name/status/123 (no query string) or null to clear it. A replay of the same values is a 200 with no write.
# Send If-Match with the draft "version" you read; a stale one is 412 with the current version.
# Refused: 409 for a published draft, 404 for an unknown post, 400 for text over 280 characters without `allow_long: true` (unless the post is already over 280 and the new text is not longer), an embeddedTweet that is not null or a tweet link, no key (`Give text, embeddedTweet or both`), or any other field (`Only text and embeddedTweet can be changed here`).
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID/posts/p1 -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -H 'If-Match: "3"' -d '{"text":"Edited"}'

# Set or clear only the embedded tweet of that post:
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID/posts/p1 -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"embeddedTweet":"https://x.com/example/status/1111"}'
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID/posts/p1 -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"embeddedTweet":null}'

# Add, move and remove posts and images (owner). Each is one route with the rules of the MCP tools (#412).
# Same If-Match rules as above: a stale version is 412 with no write. 409 for a published draft, 422 for a broken rule.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/posts -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"text":"New post","after_post_id":"p1"}'    # after_post_id and post_id are optional
curl -s -X POST $BASE/api/drafts/DRAFT_ID/posts/p3/move -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"position":1}'                              # with "image_url": move that image to p3 at position
curl -s -X DELETE $BASE/api/drafts/DRAFT_ID/posts/p3 -H "Authorization: Bearer $TOKEN"  # a draft keeps one post
curl -s -X POST $BASE/api/drafts/DRAFT_ID/images -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"url":"https://example.com/a.png","post_id":"p1","position":2}'   # at most 4 per post
curl -s -X POST $BASE/api/drafts/DRAFT_ID/images -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"url":"https://example.com/b.png","replace":"OLD_IMAGE_URL"}'
curl -s -X DELETE $BASE/api/drafts/DRAFT_ID/images -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"post_id":"p1"}'                              # or {"url":"IMAGE_URL"}; → { draft, removed, deleted }
# A file is deleted only when no draft and no saved version of one of your drafts uses it (else deleted is 0).

# Duplicate (owner) → 201 with the copy, titled "<title> (copy)"
curl -s -X POST $BASE/api/drafts/DRAFT_ID/duplicate -H "Authorization: Bearer $TOKEN"

# Export (owner only): format=json (default), text, or formatted
curl -s "$BASE/api/drafts/DRAFT_ID/export?format=text" -H "Authorization: Bearer $TOKEN"

# Publish (owner): deletes the draft's images and clears them from posts. Atomic; publishing again is a 200 with no write.
# If-Match is optional ("No header means no check"); a stale one is 412 and nothing is published (see "Concurrent edits").
# The files go after the commit. If one cannot be deleted the draft is still published and the answer has `"images_not_deleted": true`
# (the key is absent otherwise): the file may stay in storage.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/publish -H "Authorization: Bearer $TOKEN"

# Delete (owner): deletes the draft and its images
# Same If-Match rules: optional, a stale one is 412 with the current draft and the draft stays. The row is deleted and committed
# first, its files after; if a file cannot be deleted the answer is still 200 `{ "ok": true, "images_not_deleted": true }`.
curl -s -X DELETE $BASE/api/drafts/DRAFT_ID -H "Authorization: Bearer $TOKEN"
```

Export and duplicate of a locked draft (`GET /api/drafts/:id/export`, `POST /api/drafts/:id/duplicate`) answer 409 for every caller: do it in the browser.
Lock and unlock (`POST /api/drafts/:id/lock`, `/unlock`, browser session only; a token gets 403): readable image copies are cleared by the image ledger first, then a folder listing. If the listing fails or is cut off at 1000 files, the swap still succeeds and the answer has `cleanup_incomplete: true` and a `notice` that says "Some old image copies of this draft may remain"; the next lock or unlock clears them (#733).

#### Locked drafts (write-only for a token, #394)
A locked draft is a private draft: its text is sealed to the user's key, and a token reads only its structure (ids, order,
X length, image counts). A token can still write it: send plain text and the server seals it at once and keeps no copy.
The user must have turned on private drafts in the browser first (else 409). This text is not covered by "cannot read":
it passes through the server once, and anyone with database access can replace the stored public key.
AI apps cannot read a locked draft's text while the app runs the public code on GitHub. They can create a locked draft, add or replace a post (its text and embedded tweet), change the title and add images from a link. All of that passes through this server and is not covered by the promise of a locked draft.
אפליקציות AI לא יכולות לקרוא את הטקסט של טיוטה נעולה, כל עוד האפליקציה מריצה את הקוד הציבורי שב-GitHub. הן יכולות ליצור טיוטה נעולה, להוסיף פוסט או להחליף פוסט (הטקסט והציוץ המוטמע שלו), לשנות את הכותרת ולהוסיף תמונות מקישור. כל זה עובר דרך השרת הזה ואינו מכוסה בהבטחה של טיוטה נעולה.
```bash
# Create: the server picks the draft id; no images here (add them from a URL below)
curl -s -X POST $BASE/api/drafts -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"locked":true,"title":"Plan","posts":[{"id":"p1","text":"First post"}]}'
# Replace one post whole (text; an omitted embeddedTweet is cleared), add a post, change the title
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID/posts/p1 -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"text":"New text"}'
curl -s -X POST $BASE/api/drafts/DRAFT_ID/posts -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"text":"Another"}'
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"title":"New title"}'
# An image from a public URL: the file is sealed before it is stored
curl -s -X POST $BASE/api/drafts/DRAFT_ID/images -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/a.png","post_id":"p1"}'
```

### Cleared marks and opening one again

Both need `marks` and `mark_kinds` on (else `403`). They are not open requests: do not act on them unless the owner asks.

```bash
# The cleared marks of a draft, the last cleared first. limit 1 to 100 (default 20), offset for the next page.
curl -s "$BASE/api/drafts/DRAFT_ID/marks/history?limit=20" -H "Authorization: Bearer $TOKEN"
# → { "draft_id", "marks": [{ "id", "closed_as": "resolved|dismissed|unknown", "place": "ok|moved|stale|gone|unknown", "quote", "note", "kind", ... }], "kinds", "total", "more" }
# Open one again at its old place. 409 {"code":"place_needed"} when what it was on changed or was not recorded.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/marks/MARK_ID/reopen -H "Authorization: Bearer $TOKEN"
# Or at a new place of the same kind: words, {"post_id","image"}, {"post_id","embed"} or {"post_id"}
curl -s -X POST $BASE/api/drafts/DRAFT_ID/marks/MARK_ID/reopen -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"post_id":"p1","start":6,"end":11,"quote":"brave"}'
```

`quote` is there only while the words, the image or the embedded post are still in the post: the history does not keep them.

### Sending selected marks

[Go and bot settings](../features/draft-marks.md#send-marks-to-a-grok-bot) require a browser session. Personal tokens, MCP and view-as sessions cannot access bot credentials, delivery status or sending. A routine reads the draft through its existing MCP connection. Apply only the explicitly selected IDs when a subset is provided.

### Marks: words the owner marked for you to fix (docs/features/draft-marks.md)

The owner marks words of a draft (mostly in the browser) to say what an AI app should fix, with a kind and an optional note. Read the marks, fix the text, clear the marks. Marks are owner only, are not part of the draft (no version change, no revision, never in a share link, export or duplicate), and work only while the `marks` feature flag is on for the account and the draft is not locked. `GET /api/drafts/:id` answers `has_marks: true` beside `draft` when the draft has open marks, and while the flag is on every draft of `GET /api/drafts` (full and `view=summary`) has `mark_count`, its open marks (0 for none; absent with the flag off). Over MCP, `get_draft` reads them for you (an extra text part in English and Hebrew, and the keys `marks` and `mark_kinds`) and `update_post` and `update_draft` clear them with `resolve_marks` ([mcp.md](./mcp.md#marks-what-the-user-marked-for-you-to-fix)).

```bash
# Read the marks (owner only). Sorted by post order, then start. 403 {"code":"marks_off"} with marks off; 409 {"code":"locked"} on a locked draft.
# The ETag is the version and a hash of the marks and of the markers they use: send it as If-None-Match to get 304 with no body when nothing changed.
curl -s $BASE/api/drafts/DRAFT_ID/marks -H "Authorization: Bearer $TOKEN"
# → { "draft_id", "version", "marks": [Mark], "kinds": { "<kind>": { "label", "label_he", "en", "he" } } }
# Mark: { id, post_id, post_index, target, kind, quote, note, start, end, image_index?, linked_mark_id?, options, status, created_at, updated_at }

# Add a mark (the browser does this for the owner; a client may too). 201 { mark }. The quote must be in the post.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/marks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"post_id":"p1","start":6,"end":11,"quote":"brave","kind":"hebrew","note":"optional"}'
# A mark on an image (its address as the post holds it), the embedded post, or a whole post: no start, end or quote.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/marks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"post_id":"p1","target":"image","image":"https://example.com/a.png","kind":"remove"}'
curl -s -X POST $BASE/api/drafts/DRAFT_ID/marks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"post_id":"p1","target":"post","kind":"diagram","note":"draft, review, post","options":{"language":"he","direction":"rtl"}}'

# Change a mark: kind, note and (a diagram) options, or start, end and quote together (words only). 200 { mark }; 404 "This mark was already cleared."
curl -s -X PATCH $BASE/api/drafts/DRAFT_ID/marks/MARK_ID -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"kind":"note","note":"say it twice"}'

# Clear marks after you fixed the text: 1 to 100 ids. Idempotent. Works with marks off and on a locked or published draft.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/marks/resolve -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"ids":["MARK_ID@REVISION"]}'
# → { "cleared": [ids], "not_found": [ids], "open": <marks left on the draft> }, and "changed": [ids] for marks the owner changed since you read them (they stay open)
# MARK_ID alone works too: it clears the mark whatever it asks now, and its history never says that an edit handled it
```

Use a new `request_id` UUID for each mark, including marks on words. A completed request cannot be reopened by replaying it. Its ID stays reserved for the life of the draft even if marker history is off. This field is optional. Retry with the same ID and body to get the same open mark, including after a lost response. Reusing the ID for different input returns `409 request_conflict`. Include `embed` with the expected embedded X post URL when retrying embed marks this way. An unexpected URL returns `409 stale_media`.

A single `find_mine` and `add_embed` on the same post link to each other with `linked_mark_id` in the list. Search the author’s earlier X posts and embed the result. If you cannot search, leave both open. An `add_gif` request is done when an animated GIF file is on the post; a GIF the writer uploads makes no mark. Two `add_image` requests each have their own ID and description. Resolve only the requests you completed.

`target` says what a mark points at: `text` (words, the default), `image`, `embed` (the post's embedded post) or `post` (the whole post). `kind` must fit the target (the table below). A mark's note is the owner's own request; a `note` mark always has one.

| Kind | Underline | What it asks for (English) | מה זה מבקש (עברית) |
|---|---|---|---|
| `hebrew` | solid | Fix the Hebrew: grammar, spelling, gender and number agreement and natural word order. Keep the meaning and every word that is already right. | לתקן את העברית: דקדוק, כתיב, התאמה במין ובמספר וסדר מילים טבעי. לשמור על המשמעות ועל כל מילה שכבר נכונה. |
| `voice` | wavy | Rephrase in the author's voice: think like the author and match the tone and words of the rest of the draft. Same idea, new wording. | לנסח מחדש בקול של הכותב: לחשוב כמוהו ולהתאים לטון ולמילים של שאר הטיוטה. אותו רעיון, ניסוח חדש. |
| `shorter` | dashed | Make it shorter: fewer words, the same meaning. | לקצר: פחות מילים, אותה משמעות. |
| `clearer` | dotted | Make it clearer: a reader should get it on the first read. | להבהיר: שקורא יבין את זה בקריאה הראשונה. |
| `note` | double | Do what the user's note says for this text. | לעשות מה שכתוב בהערה של המשתמש לגבי הטקסט הזה. |
| `remove` | (image, embed) | Remove it: take the marked image or embedded post out of the post. Keep the text. | להסיר: להוציא מהפוסט את התמונה או את הפוסט המוטמע שסומנו. לא לגעת בטקסט. |
| `add_image` | (post) | Add an image: this post needs one. Find or make an image that shows what the post says and add it to the post (at most 4). | להוסיף תמונה: לפוסט הזה חסרה תמונה. למצוא או ליצור תמונה שמראה את מה שהפוסט אומר ולהוסיף אותה לפוסט (עד 4). |
| `add_gif` | (post) | Add a GIF: this post should have an animated GIF. Find one that fits what the post says and add it with the address of the .gif file itself (at most 4 MB), not of a page about it. The note, if there is one, says what it should show. X shows a GIF only when it is alone in a post, so if the post has images, ask before you remove any. | להוסיף גיף: לפוסט הזה מתאים גיף מונפש. למצוא אחד שמתאים למה שהפוסט אומר ולהוסיף אותו לפי הכתובת של קובץ הגיף עצמו (עד 4 מגה), לא של דף שמציג אותו. ההערה, אם יש, אומרת מה הוא צריך להראות. אקס מציג גיף רק כשהוא לבד בפוסט, ולכן אם יש בפוסט תמונות, לשאול לפני שמסירים אותן. |
| `add_embed` | (post) | Embed a post: this post should quote a post from X. Find that post and set it as the embedded post. | להטמיע פוסט: הפוסט הזה צריך לצטט פוסט מאקס. למצוא את הפוסט ולהגדיר אותו כפוסט המוטמע. |
| `find_mine` | (post) | Find in my X posts: search the author's own earlier posts on X for one that fits here, then embed it or reuse its words, as the note says. | לחפש בפוסטים שלי: לחפש בפוסטים הקודמים של הכותב באקס פוסט שמתאים כאן, ואז להטמיע אותו או להשתמש במילים שלו. |
| `post_length` | (post) | Adjust the length as requested. With no note, fit within 280 weighted characters. Ask before saving a longer post. | לשנות את האורך לפי הבקשה. בלי הערה, להישאר עד 280 תווים לפי הספירה של אקס. לבקש אישור לפני שמירת פוסט ארוך יותר. |
| `diagram` | (post, image) | Make a diagram of the steps the note gives, with its words in the language and its flow in the direction of `options`, and add it as an image; on a marked image it takes its place. | ליצור תרשים של השלבים שבהערה, עם המילים בשפה ועם הזרימה בכיוון שנבחרו, ולהוסיף אותו כתמונה; על תמונה מסומנת הוא בא במקומה. |

The first five kinds mark words (`text`); `note` also fits every other target. `kinds` in the answer has the full text of each kind present.

- A mark that is not on words has `start` and `end` `null`, and the server sets its `quote`: the image's address (`image`, with `image_index`, its place from 1), the embedded post's link (`embed`) or empty (`post`). Its `status` is `ok`, or `stale` once the post no longer holds that image or that embedded post (`image_index` is then `null`). Creating one for an image or embed that is not in the post is `409` with `{"code":"stale_media"}`.
- `options` is for a `diagram` mark only: `{ "language": "post" | "he" | "en", "direction": "reading" | "rtl" | "ltr" | "ttb" }`, defaults `post` and `reading`; `null` for every other mark.

- `start` and `end` are UTF-16 code units of the post text as it is now (a JavaScript string index; an emoji counts as 2). `quote` is the marked text. The server stores the offsets it was sent and re-anchors on every read, so `status` says what the text looks like now: `ok` (the quote is at `start`..`end`), `moved` (the text changed and the quote is now at `start`..`end`, the occurrence nearest the old place), `stale` (the quote is not in the post any more: decide from the note, then clear the mark) or `gone` (the post was removed; `post_index` is `null`).
- On a write, `start`, `end` and `quote` that do not match the post text are moved to where the quote is found, and a quote that is not in the post is `409` with `{"code":"stale_text"}`. Other errors: `400` (shape, kind, lengths, a `note` mark with no note, a text that looks sealed), `404` (draft, post, mark), `409` for a locked draft (`locked`), a published draft, or a draft with 100 marks (`too_many`).
- The quote and the note are draft text: sealed with the user's key when sealing is on, and plain in every answer. Locking a draft deletes its marks.
- To remove an interior word from a custom mark, PATCH its exact current `kind`, `start`, `end` and `quote` with `split_word` containing the word’s `start` and `end` in the same post. If you added words on either side before the split, send that entire selection in `split_word.expanded` with its own start, end and quote. Only whole-word expansions containing the original are accepted. The server returns the original ID in `mark` and the right piece in `split_mark`. Both keep the original revision and note unless you supply an edited note. A stale range fails without creating a fragment. This also works after a marker edit. New applications still require the active revision.
- To undo a brush join, PATCH the text mark with its exact current `kind`, `start`, `end` and `quote`, and `restore_ranges` containing a fresh UUID `request_id`, the returned `updated_at` and an array `ranges` of 2–100 `{start, end}` pairs within the joined range. Offsets are UTF-16 positions in the post. The first pair keeps the ID and any note. The response has `mark` and `restored_marks`, all on the same revision. The extra ranges carry no notes. The change is atomic. After a conflict or a lost response, reload the marks before another change.
- After a fix, send the ids of the marks you fixed to `resolve`. A mark whose text changed under it stays open until someone clears it. Add `"as"` to say why: `resolved` when you saved an edit that did what the marks ask, `dismissed` when the owner does not want them any more, `cleanup` for a mark made by mistake. Leave it out when you do not know. It is kept only while `mark_kinds` is on and the draft is not locked. Another value is `400` and clears nothing.

### Markers of the account

Markers belong to one account. With `mark_kinds` off, creating or applying a marker returns 403 `mark_kinds_off`. Existing marks remain readable, editable and clearable. A user viewing as someone else cannot access markers.

`GET /api/mark-kinds` returns the active `markers`, the account's `limit` of 20 custom markers, legacy `candidates`, total `marks` and `kinds_used` ranked by saved applications. The ranking includes marks without notes and the original names of previous versions. It requires no scan.

```bash
curl -s "$BASE/api/mark-kinds" -H "Authorization: Bearer $TOKEN"
curl -s -X POST "$BASE/api/mark-kinds" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"label":"Needs a source","ask":"Link the study this comes from.","targets":["text","post"],"color":"#0891b2","request_id":"844c31ff-152c-4db3-96bb-53ea1949bc5e"}'
curl -s -X POST "$BASE/api/mark-kinds" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"slot":"shorter","label":"Cut repetition","ask":"Remove repeated ideas. Keep examples and numbers."}'
curl -s -X PATCH "$BASE/api/mark-kinds/$MARKER_ID" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"label":"Source please","version":1}'
curl -s -X DELETE "$BASE/api/mark-kinds/$MARKER_ID" -H "Authorization: Bearer $TOKEN"
```

A successful creation returns 201 with `marker`. A caller can supply one fresh UUID per creation and reuse it on retry. `marker_exists` means the name is taken, `too_many` means all 20 custom positions are used, and `slot_taken` means the default already has an override. A conflicting retry or a stale edit returns 409 `request_conflict`.

A `slot` of `hebrew`, `voice`, `shorter`, `clearer` or `note` replaces that text action for the account. These five replacements are separate from the custom limit. A replacement inherits the slot color unless you pass `color`. Deleting it restores the original kind. A native `note` always accepts a free-text instruction.

Use `marker.id` to edit or delete a marker. Use `marker.kind` to apply the current revision. Editing changes `kind` and increments `version`. A stale kind is rejected on new marks. A mark you already made includes the original `marker` even after editing or removal. `GET /api/drafts/:id/marks` also gives the original name and instruction in `kinds[mark.kind]` with `custom: true`.

Run a scan only when requested. TypeSafe receives nonblank notes from open and retained marks across unlocked drafts, their targets, active marker instructions, usage counts and questions about requests from the notes. Jev checks whether each request adds something new and whether other notes support it. A suggestion needs at least two distinct notes.

```bash
curl -s -X POST "$BASE/api/mark-kinds/suggest" -H "Authorization: Bearer $TOKEN"
curl -s -X POST "$BASE/api/mark-kinds/suggest" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"cursor\":\"$CURSOR\"}"
```

The response gives `scanned`, `total`, `partial`, `cursor`, `unmatched`, `suggestions`, `marks` and `kinds_used`. Each suggestion has `key`, `label`, `ask`, `targets`, `matches` and up to three original `examples`. Use `key` as `from` when saving a suggestion. Continue while `partial` is true. Each result replaces the previous one. On failure retry from the last successful cursor. A changed or expired scan returns 409 `scan_changed`. The existing daily limits apply, with 429 `judge_limit` when exhausted and 503 `judge_off` when Jev is unavailable.

### Split text into posts (no auth)

```bash
curl -s $BASE/api/threads/split -H 'content-type: application/json' \
  -d '{"text":"Long text ...","max_chars":280}'
# → { "posts": [{ "text": "...", "chars": 123 }, ...] }
```

### Share links

```bash
# Create (owner) → { token, expires_at, one_time }. No body: one-time, expires in 1 hour.
# On a locked draft the link is made in the browser only: a token gets 409 and no link is made.
curl -s -X POST $BASE/api/drafts/DRAFT_ID/share-tokens -H "Authorization: Bearer $TOKEN"

# Options, all optional: expires_in is 60 to 604800 seconds; one_time false means readable until it expires
curl -s -X POST $BASE/api/drafts/DRAFT_ID/share-tokens -H "Authorization: Bearer $TOKEN" \
  -H "content-type: application/json" -d '{"expires_in":86400,"one_time":false}'

# Read as markdown (default) or HTML. A one-time link answers 410 on the second read.
curl -s $BASE/api/share/SHARE_TOKEN.md
curl -s $BASE/api/share/SHARE_TOKEN.html

# Stop one link, or every link of the draft (owner). Both answer 204; a stopped link answers 410.
Each link is a row on the server with an `expires_at`: it stops at that time, or at once when revoked.
curl -s -X DELETE $BASE/api/drafts/DRAFT_ID/share-tokens/SHARE_TOKEN -H "Authorization: Bearer $TOKEN"
curl -s -X DELETE $BASE/api/drafts/DRAFT_ID/share-tokens -H "Authorization: Bearer $TOKEN"
```

The default lifetime is 1 hour. The server reads `SHARE_LINK_TTL_SECONDS` (60 to 604800) for the default, if it is set.

### Images

```bash
# Upload raw bytes for a draft you own (4 MB max)
curl -s -X POST "$BASE/api/images?draftId=DRAFT_ID" -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: image/png' --data-binary @photo.png        # → { url }

# Or let the server fetch a public image URL (no private addresses, no redirects)
curl -s -X POST $BASE/api/images/from-url -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"draftId":"DRAFT_ID","url":"https://example.com/photo.png"}'

# A one-time upload link for one post (30 minutes, up to the free slots, 10 links per hour)
curl -s -X POST $BASE/api/drafts/DRAFT_ID/posts/POST_ID/upload-links -H "Authorization: Bearer $TOKEN"   # → { url: ".../upload#<token>", post, slots, expires_at }
# The page behind the link uses the token after the # (never sent to a server) as a bearer token, with no session:
curl -s $BASE/api/upload-links -H "Authorization: Bearer $LINK_TOKEN"                                     # → { post, remaining, expires_at }
curl -s -X POST $BASE/api/upload-links/images -H "Authorization: Bearer $LINK_TOKEN" \
  -H 'content-type: image/png' --data-binary @photo.png                                                  # → { url, remaining }; 410 when the link is dead

# Delete one of your own images
curl -s -X DELETE $BASE/api/images -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"url":"IMAGE_URL"}'

# Delete only when no draft of yours still uses the URL (in an image or in text)
curl -s -X DELETE $BASE/api/images -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"url":"IMAGE_URL","if_unused":true}'   # → { ok, deleted: true|false }
```

`if_unused` is optional. With `true` the file is kept (`deleted: false`) while any of your drafts still has the URL; without it, or with `false`, the file is deleted and the answer is `{ ok: true }`. Another user's image is 403 either way.

### Discovery

```bash
curl -s $BASE/llms.txt
curl -s $BASE/api/openapi.json
curl -s $BASE/api/health
# Live commit, deploy time and database schema (public, no token)
curl -s $BASE/api/version
```

## How to test at each level

The pre-commit hook scans staged files with gitleaks when it is installed locally (`.gitleaks.toml`); CI's `gitleaks` job is the enforcing check.

| Level | Command | Needs network? | Needs secrets? |
|---|---|---|---|
| 1. Unit + API | `npm ci && npm run test:unit` | npm registry only | no |
| 2. Local headless | `npm run dev:api` in one terminal, then `XT_BASE_URL=http://127.0.0.1:8787 XT_TOKEN=$(curl -s -XPOST localhost:8787/api/dev/token -H 'content-type: application/json' -d '{"login":"agent"}' \| node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).token") npm run smoke` | no | no |
| 3. Deployed | `XT_BASE_URL=$BASE npm run smoke` | the app host | an API token |

`npm run smoke` creates drafts titled `[smoke] <timestamp>` in the token owner's account and
deletes them, even if a step fails. It prints PASS/FAIL per step and never prints the token.
Set `XT_SMOKE_PUBLIC=1` to run only the steps that need no account (account steps print SKIP).
The automatic deployed smoke test (`.github/workflows/smoke-deployed.yml`) runs the full test on Preview and Production deployments. It signs in with a GitHub OIDC identity (`auth: ci-oidc`), so it needs no stored token. No long-lived smoke token is stored (the XT_SMOKE_TOKEN* secrets were removed in Task 27).

`/api/dev/token` exists only on the local headless server. It is not part of the Vercel function.

## Agent access in Claude Code cloud

1. **Vercel preview protection:** the app owner disables Vercel Authentication on Deployment
   Protection (the app has its own GitHub auth), or stores a bypass secret.
2. **Enable Device Flow** on the GitHub OAuth App.
3. **Create a token** on `/settings/tokens` (preview or production), named for the agent.
4. **Claude cloud sessions:** an agent that needs level-3 access asks the environment for a
   network change covering exactly `x-thread-draft-tool-preview.vercel.app` and
   `x-thread-draft-tool.vercel.app`, then requests the bearer credential for those hosts. The proxy
   injects `Authorization: Bearer …`, and the agent runs `npm run smoke` without `XT_TOKEN`.

**Network reality:** Claude Code cloud sessions cannot reach `*.vercel.app` by default. Per-deployment
URLs (`x-thread-draft-tool-<hash>-….vercel.app`) cannot be allowed, because wildcards are not
permitted. Use the two stable domains.

**Databases behind previews:** each Preview deployment can get its own Neon branch. If a new
preview answers 401 to a token that worked before, create a new token on that preview.

Only `main` and the stable branch `claude/lucid-sagan-bbciuo` deploy (`vercel.json` `git.deploymentEnabled`). The preview domain belongs to that branch. `.github/workflows/stable-preview.yml` fast-forwards it to `main` after each push, unless it holds a pull request's head; run that workflow by hand with a sha to show a pull request there, or with `main` to put `main` back. Deploys come only from GitHub: never deploy or move the alias with the Vercel tools.

**Neon preview branches:** `.github/workflows/neon-preview-cleanup.yml` runs `scripts/neon-preview-cleanup.mjs`. A pull request event only starts a run of the workflow on `main` with the pull request's number, and that run reads the Neon key from 1Password. For an open pull request whose branch Vercel deploys it runs `preflight`: reuse the PR's `preview/<branch>`, or make room when the project is at its branch limit (`branches_limit`, 10 on the free plan), or stop with exit 2, which shows as a red run on `main`. For a closed one it deletes that PR's branch. A daily run deletes merged and closed-unmerged previews after 24 hours. `main`, the default, primary, delete-restricted or protected branches are never deleted by the cleanup. The cleanup script skips the stable preview only: `STABLE_PREVIEW` in `scripts/neon-preview-cleanup.mjs` (`preview/claude/lucid-sagan-bbciuo`) is a skip rule for the cleanup, not a protection against deletion. The Neon copy of the stable preview made on 2026-11-08 was deleted on 2026-12-03 (#752). A new preview deploy can still make a copy of production data.

## CI identity (GitHub Actions OIDC)

GitHub Actions can call the API without a stored token. The workflow requests a short-lived OIDC identity
token for the deployment's audience (`x-thread-draft-tool-ci-preview` or `…-ci-production`) and sends it as
`Authorization: Bearer <jwt>`. The server (`server/oidc-ci.js`) accepts it only when all of these hold:

- `CI_OIDC_ENABLED=1` and `CI_OIDC_REPOSITORY_ID` (the numeric repository id) are set for that environment.
- The token is RS256, issued by `https://token.actions.githubusercontent.com`, not older than 5 minutes.
- `repository_id`, `workflow_ref` and `job_workflow_ref` name this repository and `.github/workflows/ui-image-upload.yml`.
- The event is `workflow_dispatch` or `deployment_status`, on the runner `github-hosted`.
- The ref is `refs/heads/main`, or a branch on a preview only when `CI_OIDC_ALLOW_BRANCHES=1`.

The caller is the `ci-smoke` user, and it sees only its own drafts and images. CI tokens work only on the routes marked
`ci: true` in `server/routes/*.js`; other routes refuse them with 401. Cookies and `xt_` tokens are unchanged.

## Concurrent edits: ETag and If-Match

Every write (PATCH a draft, PATCH one post, publish, delete) runs in one transaction on a locked row and
adds 1 to the draft `version`. `GET /api/drafts/:id` and every write response carry `ETag: "<version>"`.
The full picture (who sends which version, the editor, the 304 check): [docs/architecture/draft-sync.md](../architecture/draft-sync.md).

- Send `If-Match: "<version>"` with a write to refuse it when the draft changed since you read it.
  A stale tag is `412` with `{ "error": "...", "version": <current>, "draft": <current draft> }` (and the `ETag` header); nothing is written.
  Re-read, then decide whether to repeat the change. Do not retry blindly.
- `If-Match: *` matches any current version. No header means no check. This holds for publish and delete too: the
  editor and the draft list send the version on screen, while API clients and AI apps (MCP `publish_draft`, `delete_draft`) may leave it out.
- Publish and delete remove image files after the database change commits. When a file or its ledger row cannot be
  removed, the answer is still a success and carries `images_not_deleted: true`; nothing is rolled back.
- A weak tag (`W/"3"`) never matches on a write (RFC 9110 strong comparison): `412`.
- Anything else (`3` without quotes, a list, text) is `400`.
- A replay is `200` with no write and no version change: the same text on a post, the same title and posts on
  a whole-draft PATCH, publish of a published draft. The replay check runs before If-Match, so a retry of a
  write that already landed succeeds even though its tag is now stale.
- Errors: `400` malformed header or body, `404` not found or not yours, `409` published draft (post routes),
  `412` stale version.
- The post and image routes (`POST /drafts/:id/posts`, `DELETE /drafts/:id/posts/:postId`, `POST /drafts/:id/posts/:postId/move`,
  `POST` and `DELETE /drafts/:id/images`) read the draft and write it with one UPDATE that re-checks the version it read.
  With `If-Match` a stale version is `412`; without it, a write that landed in between makes the route plan the edit again on the newer draft.
- MCP: `move_post`, `remove_image` and `add_image_from_url` with `replace` take an optional `version`, as do
  `update_draft` and `update_post` (from `get_draft`). A conflict is a tool error
  (`isError`) with the current `version`, telling you to call `get_draft` again. `add_post` takes an optional `post_id`: the same id and text
  again changes nothing; the same id with other text is a 409 tool error.

## Writing rules (docs/features/writing-rules.md)

A user's own rules for how to write, private to the account. Works only while the `writing_rules` flag is on for the account; otherwise `403` with `{"code":"writing_rules_off"}`. A rule is mechanical (`check_type: "deterministic"`) or a question for an AI (`llm_eval`). The format and its limits are in `/api/openapi.json` (`WritingRule`).

```bash
# The default rules, then the user's own. Examples come as counts; add ?examples=1 for the texts.
curl -s $BASE/api/writing-rules -H "Authorization: Bearer $TOKEN"
# → { "rules": [{ "id", "default_key", "title", ..., "presets", "example_counts", "version", "changed", "test_result" }], "presets": [{ "name", "rules", "default"?, "language"?, "fix_attempts"? }] }
# Only the rules of one preset (a kind of writing):
curl -s "$BASE/api/writing-rules?preset=X%20thread%2C%20Hebrew" -H "Authorization: Bearer $TOKEN"

# Up to 20 changes, all or nothing: a new rule, a default turned off, a rule deleted.
curl -s -X PATCH $BASE/api/writing-rules -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{
  "save": [
    { "title": "No hype", "category": "vocabulary", "check_type": "deterministic", "config": { "matcher": "banned_words", "words": ["game changer"] } },
    { "id": "default:voice", "enabled": false }
  ],
  "delete": ["RULE_ID"]
}'
# → { "saved": [rule], "deleted": [ids], "reset": [default rules that were deleted, as they are now] }
```

An error names the item and the field (`save[0]: config.words must be a list of 1 to 200 items`). `404`: not a rule of this account. `412` `rule_changed`: the optional `version` you sent is old. `409` `too_many`: over 100 rules of your own.

```bash
# Check a draft. "findings" come from the app; "questions" are for you to judge.
curl -s $BASE/api/drafts/$ID/rule-check -H "Authorization: Bearer $TOKEN"
# → { "version", "findings": [{ "rule_id", "post_id", "start", "end", "match", "message" }], "counts", "truncated", "unfinished",
#     "questions": [{ "rule_id", "rule_version", "scope", "question", "post_ids", "answers": [...] }], "unanswered": [rule ids] }

# Send your answers, all or nothing. A post that the rule covers and that is not in "failures" passed.
curl -s -X POST $BASE/api/drafts/$ID/rule-check/verdicts -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{
  "version": 3,
  "verdicts": [{ "rule_id": "default:voice", "rule_version": 1, "result": "fail",
    "failures": [{ "post_id": "p3", "evidence": "exact words of the post", "feedback": "what to change" }] }]
}'
```

`412` `draft_changed`: the draft is no longer at `version`. `409` `rule_changed`: a rule is no longer at `rule_version`, or is gone or off. `409` `locked`: the check works only on drafts that are not locked. Of evidence that is not exactly in the post, only the longest piece that is there is kept (split on `...`), or none; the answer still counts. Leave it empty when there is nothing to quote. Answers are kept per judge (`web`, `api`, or the AI app), and one becomes `outdated` when the posts it is about change.

```bash
# Or ask Jev, an outside yes or no judge (TypeSafe), to answer now. Only on request, and only while "judge_on" is true.
curl -s -X POST $BASE/api/drafts/$ID/rule-check/judge -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{ "version": 3, "post_id": "p3" }'
# → the whole check; its answers have "judge": "jev", "result", "posts": [{ "post_id", "result", "probability" }]
```

Leave out `post_id` to judge every post and the thread; `rule_ids` picks questions. Jev gives a probability and no words: 0.7 and up is `pass`, 0.3 and down is `fail`, and between is `unsure`, which is not a pass and stays in `unanswered`. It cannot see pictures, reads a quoted post only when X gives its words to the server, and gives no reasons, so treat its fail as a doubt: a current answer with reasons (`verdicts`) decides over it, which is how the editor and the AI app tools read a check. The check marks such an answer of Jev with `"overruled": true`. A check that has questions lists in `attached` the posts with an image or a quoted post (`post_id`, `post_index`, `images`, `quoted_post`); a private image is a link of the app that works for 10 minutes without a sign-in. A verdict may carry `"unseen": true` with `not_applicable`, when the judge could not open an image or a quoted post that the rule is about (400 when the rule's posts have none); the answer then shows `"unseen": true`, and so does an answer of Jev that skipped (`not_applicable`) a post with an image or with a quoted post whose words it did not get, also when it passed the other posts. While every current answer of a question is `unseen`, nobody checked the rule: it is not in `unanswered`, the editor says to look yourself, and the AI app tools ask the app about it when only Jev answered, and list it in `not_seen` once an app could not see it either. The text of the posts, of the posts they quote from X, of the questions and of the descriptions of their rules goes to TypeSafe. `partial` means that some posts of the rule have no current result, or were judged next to posts that changed since (such as a source in the first post). The question then stays in `unanswered` until the whole draft is judged again. `413` `too_long_to_judge`: ask about fewer rules or one post. `429` `judge_limit`: 200 requests a day for an account and 2,000 for the app. `502` `judge_failed`: no answer, nothing stored. `503` `judge_off`: this server has no key.

**Presets.** A preset is a set of rules for one kind of writing, for example "X thread, Hebrew". The account always has one default preset (named "Default" until it is renamed); a rule lists up to 5 presets by name in `presets`, and a rule that lists none is in the default preset. Names compare without case. Make, rename and delete presets with `PATCH /api/writing-rules` and `{ "presets": { "save": [{ "name": "X thread, Hebrew" }, { "name": "New name", "from": "Old name" }], "delete": ["LinkedIn"] } }`; a rule that names a new preset makes it too. A draft is attached to one preset: `PUT /api/drafts/$ID/rule-check/preset` with `{ "preset": "X thread, Hebrew" }` sets it, `GET` on the same address reads it, and a draft that was never attached is on the default preset. A check uses only the rules of the draft's preset; `preset` on a check (a query parameter on the `GET`, a body field on the `POST` routes) overrides it for that request. Every check answers `preset`, the name it used, and `presets`, every name with the default one first, when the account has more than one. A name that is not a preset is `400` `unknown_preset` with the names. A preset keeps two settings for AI apps, set in `presets.save`: `"language"`, a language tag such as `"he"`, and `"fix_attempts"`, a whole number from 0 to 10 that says how many times an AI app fixes a draft and checks it again (0: it only reports; 3 when not set); `null` takes one off. `GET /api/writing-rules` shows them on each preset, and every check answers `fix_attempts` and, when set, `language`.

`POST /api/writing-rules/check` with `{ "posts": ["text"] }` checks text that is not a draft and stores nothing. `POST /api/writing-rules/test` with `{ "ids": [...] }` tests rules on their own examples: the app scores its own, and a question comes back with its examples for you to judge; send `{ "verdicts": [{ "rule_id", "rule_version", "example_index", "result" }] }` to get the score. Both take `"judge": true` to let Jev answer the questions at once.

## Feature flags (#956)

Ten feature flags (`look`, `components`, `share_views`, `encryption`, `header`, `marks`, `mark_brush`, `slim_header`, `writing_rules`, `mcp_write_card`) each have one audience, `none`, the owner's account only, or `all`, and one on-value, stored once on the server. Your account gets the on-value only when the audience covers it; otherwise it gets the flag's default. `GET /api/auth/me` returns `user.flags_covered` (whether the audience includes you) and `user.flags`, for example `{ "look": "default", "components": "default", "share_views": "off", "encryption": "shadow", "header": "right", "marks": "off", "mark_brush": "off", "slim_header": "off", "writing_rules": "off", "mcp_write_card": "get_draft_only" }`: those are the values you get, with the audience already applied. A client never decides the audience. The owner sets the audience and the value; every change is audited. No agent sets an audience to `all` on Production. Test with `tests/api/flag-audience.test.js`.
