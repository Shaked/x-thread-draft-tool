# Private drafts: the key and locked drafts

Plan: [docs/plans/revisions-and-encryption.md](../plans/revisions-and-encryption.md) sections 3.2 C, 3.3, 3.5, 3.6.
Step 1 (#393): the key. Step 2 (#394): the locked draft format on the server (PR 721), then sealed writes from AI apps
and API tokens (the second PR of #394, this page). Step 4 (#398): the browser editor, below.

## The key (#393)
The browser makes an ECDH P-256 key pair (`src/utils/privateKeys.js`). The server keeps the public key and two wraps of the
private key (passphrase, recovery code) that it cannot open (`server/routes/keys.js`, table `user_keys`).

### Replacing the wraps needs proof of the key (#394)
Opus's review of PR 718 found that any valid browser session could replace both wraps with junk for the same public key,
which would lock the owner out of every locked draft. Two fixes were on the table: keep the previous wraps, or ask for
proof. We chose **proof of possession**: keeping old wraps only delays the attack (a second replace pushes the good copy
out) and keeps a passphrase copy the user may have changed on purpose.

1. `POST /keys/me/challenge` (browser session only): the server makes 32 random bytes, seals them to the stored public key
   (the sealed box below, place `xt-keyproof|<user id>`), keeps their SHA-256 and an expiry of 5 minutes on the
   `user_keys` row, and answers the sealed value. The random value itself is never stored or logged.
2. The browser opens it with the unlocked private key (`keyProof` in `src/utils/privateKeys.js`) and sends it as `proof`
   with `PUT /keys/me`.
3. The replace is one `UPDATE` that also checks the hash and the expiry and clears them, so a proof works once.
   No proof, a wrong one or an old one is 403 and nothing changes; another public key is still 409.

An attacker with only a session cannot open the challenge, so cannot replace the wraps. Creating the record the first
time needs no proof (there is no key to prove). Tests: `tests/api/user-keys.test.js`.

## The sealed box (`src/utils/sealedBox.js`)
WebCrypto only, the same code in the browser and in Node. A value is sealed to the user's public key: a fresh ephemeral
P-256 key pair, ECDH, HKDF-SHA-256 (empty salt, `info` = the place), AES-256-GCM with a random 12-byte nonce. The JSON is
padded with spaces to a 64-byte step, so the size shows no more than the X length already does. The sealed form is
`{ v: 1, epk, n, c }` (base64url: the raw ephemeral public key, the nonce, the ciphertext with its tag).

Places (the HKDF `info`), so a sealed value moved elsewhere does not open:
- a post: `xt-post|<draft id>|<post id>`, value `{ text, embeddedTweet }`;
- a title: `xt-title|<draft id>`, value the title text;
- an image file the server sealed (an image from a link): `xt-image|<draft id>|<file id>` (`sealBytes`, below);
- an image file the browser sealed (#398): `xt-post-image|<draft id>|<post id>|<file id>`, so it does not open in another post;
- a key proof: `xt-keyproof|<user id>`.

An image file is sealed as bytes (`sealBytes` / `openBytes`): the raw ephemeral public key (65 bytes), the nonce (12 bytes),
then the AES-256-GCM ciphertext with its tag. It is not padded, so the file size shows. The file id is the UUID that starts
the file name (`<file id>.sealed`; the store may add a suffix after it). The browser finds the image type in the opened bytes
and refuses a file that opens to anything that is not a PNG, JPEG, WebP or GIF.

It is not bound to a revision: a restore copies an old ciphertext into a new revision and must still open.

## A locked draft (#394, `server/locked-drafts.js`)
- `drafts.locked` is true. The title column holds `''` (no title) or the JSON of a sealed title.
- Each post is `{ id, sealed, xlen, images }`. The id is 1 to 64 letters, digits, `_` or `-` and unique in the draft;
  each image is `{ url }` with an https address (at most 4). `xlen` is the X length as a plain number; image URLs stay plain, so the
  "still used" image check and the admin counts keep working.
- **The server never opens a sealed value.** It checks shapes only (`isSealed`), moves whole posts and copies ciphertext.
- Only the browser (a signed-in session that is not viewing as) writes sealed values. Plain `text`, `title` or
  `embeddedTweet` from the browser on a locked draft is 400; a sealed value on a normal draft is 400. The check is in the
  same `UPDATE` as the write (`locked = <format of the body>`). AI apps and API tokens send plain text instead, and the
  server seals it ("Sealed writes", below).
- A locked draft is created by the browser with `POST /drafts { locked: true, id, title?, posts }`: the browser picks the
  id because every seal is bound to it. It needs a key record (409 without one).
- Reads: the browser gets the sealed title and posts. Every other caller (AI apps, API tokens, CI) gets only
  `{ id, locked: true, message, is_published, published_at, created_at, updated_at, version, post_count,
  posts: [{ id, index, x_length, image_count }] }`, with the message "This draft is locked. Open it in the browser to read it." followed by the same in Hebrew (`structureOf`, an allowlist). Outlines and summaries use `x_length` and show no preview and no title.
- Work on ciphertext: move and remove a post, remove an image, publish, delete, and restore a revision. A restore into a
  locked draft takes only a state in the locked format (409 otherwise). Revisions store the ciphertext; `GET` of a
  revision gives the browser the sealed state with `diff: null` (the browser makes the diff), and other callers the
  structure. The list summary compares ciphertext, so "changed post 2" still shows, with no words.
- Refused with 409 for a locked draft: duplicate (new ids would break every seal; the browser duplicates), export,
  share links (and a share link read answers as gone), image bytes (`POST /images`, the bytes path of
  `add_image_from_url`) and upload links. No plain image file is ever stored for a locked draft. The one exception to the
  `POST /images` refusal is a file the browser sealed itself (#398, below). The browser adds no post
  with `POST /drafts/:id/posts` (409): it writes sealed posts with `PATCH /drafts/:id`.
- Replays: sending the same ciphertext again is a no-op. A text sealed again is a new ciphertext, so it makes one more
  revision even when the text is the same (accepted).

## Sealed writes from AI apps and API tokens (#394, second PR; `server/sealed-writes.js`)
Write-only (plan 3.2 C, way 2). An AI app (OAuth, MCP or REST), a personal API token or CI sends plain text; the server
seals it at once to the user's stored public key with the same sealed box and keeps no copy. The plain text exists only in
that request's memory: no log line, error, metric or answer holds it (the leak scan checks every table, answer, log line and
stored file, `tests/api/plaintext-leak-scan-locked.test.js`). Reads stay structure only.
- No query carries the plain text either: a database's parameter or slow-query log would keep it. For an app or a token the
  route first reads the draft (a query with no text) and, when it is locked, goes straight to the seal. Only a user with a
  key record can have a locked draft (it is created or locked only with a key; keys are never deleted), so
  the token and OAuth lookups load `hasKey` in the statement they already run, and for a user with no key the route skips
  that read (no extra query). CI callers have no flag and always get the read. The leak scan keeps every query parameter
  of these calls and checks them too.
- A stored public key that is not a valid key is a 409 with nothing stored (text and images).
- `POST /drafts { locked: true, title?, posts? }` (MCP `create_draft` with `locked: true`): the server picks the draft id,
  seals the title (`''` for no title) and each post, and stores `xlen`. At most 200 posts (each costs one key agreement;
  add more with `add_post`). Images, an `id` or a sealed value from the app are 400; no key record is 409.
- `PATCH /drafts/:id/posts/:postId { text, embeddedTweet? }` (`update_post`): the server cannot read the post, so the text
  replaces it whole: an omitted `embeddedTweet` is cleared, `embeddedTweet` alone is 400; images stay.
- `POST /drafts/:id/posts` (`add_post`): a sealed new post. A `post_id` that exists is 409: the sealed text cannot be
  compared, so a retry cannot be told from a different text.
- `PATCH /drafts/:id { title }` (`update_draft`): a sealed title. Posts there are 400 (use the post routes).
- The long-post rule (#719) runs on the plain text before sealing; the "already over 280, not longer" edit (#661) uses
  the stored `xlen`.
- `POST /images/from-url` and `POST /drafts/:id/images` (`add_image_from_url` with `url`): the fetched bytes are checked
  (type, metadata removed), sealed with `sealBytes`, and only the sealed file is stored. The image URL in the post stays
  plain. The source URL is stored nowhere and the answer for a locked draft leaves it out; the browser (H18) can seal it
  inside the post, the server cannot (it cannot open the post to add it). For a locked draft the route always fetches the
  URL; it never attaches a file the caller already has, which may be plain. A browser session gets a sealed file from
  `POST /images/from-url` too; `POST /drafts/:id/images` is 409 for it on a locked draft, as it writes its posts sealed.
- A sealed write makes a new revision even when the text is the same (a new seal is a new ciphertext).

## What AI apps and share links do with a locked draft (#397, step 3; `server/mcp/locked-text.js`)
Every MCP result for a locked draft says what works and what does not, in English then Hebrew, and never more than the design gives.
- `list_drafts`: the row "Locked draft, 7 posts", no title; `detail=full` adds "This draft is locked. Open it in the browser to read it. You can still add a post or replace a post's text." and the `x_length` of each post.
- `get_draft`: the same sentence and the structure; no post text. `get_draft_outline`: "Locked draft, 7 posts. X length of each post: ...", an empty preview, no `embeddedTweet` or image list. `export_draft`: an error with the same sentence.
- `update_post`, `add_post`, `update_draft` (title), `create_draft` (`locked: true`), `add_image_from_url` (`url`): "Saved to a locked draft. You cannot read it back." No post text, no change list, no posts in the thread view `_meta` (`x-thread/posts`, `x-thread/changes`).
- Prompts `tighten_draft`, `review_before_publish`, `rewrite_hook` never read data, so they tell the model to call `get_draft_outline` first and, when it says the draft is locked, to answer that and stop.
- The state line says "Saved. You cannot read it back" and offers no `get_draft` for the text. The server instructions are unchanged (1021 of 1024 bytes).

### Share links (browser only)
1. The snapshot is taken in the browser when the link is made. In the editor it is the draft as the editor shows it at that moment, so unsaved edits are in the link; the Share button with no open draft (a fallback) opens the SAVED server copy with the unlocked key, which can be a second behind an autosave. Either way the link holds a frozen copy: later edits do not change it, and a new link is needed to share them. The browser makes a random 256-bit share key and encrypts the snapshot `{ title, posts: [{ id, text, embeddedTweet }] }` with it (AES-256-GCM, padded to a 64-byte step, `src/utils/lockedShare.js`). Images are not in the snapshot: their files are sealed to the owner's key.
2. It uploads only `{ v: 1, n, c }` with `POST /drafts/:id/share-tokens { snapshot, expires_in?, one_time? }` (browser session only; 403 for a token or an AI app, 400 on a normal draft). The server checks the shape and keeps the ciphertext in `share_tokens.snapshot` (migration 020).
3. The link is `/x-thread-preview/<token>#k=<share key>`. A browser never sends the part after `#`, so neither the server nor its logs see the key. The page asks `GET /share/<token>?format=sealed`, decrypts in the recipient's browser, and draws the thread with `renderHtml` in the sandboxed frame. A missing key, a wrong key or a damaged value shows an error and no text.
4. `GET /share/<token>.md`, `.html` and `?format=html` for a link of a locked draft answer 410 "This draft is private. Open the link in a browser." (and Hebrew) and do not use up a one-time link. `create_share_link` and `POST /drafts/:id/share-tokens` without a snapshot answer 409 with the same sentence and who makes the link.

What it does not promise: whoever holds the whole link (the key included) reads the thread, and a copy of the link in a chat, a history or a log of a service that sees the whole URL carries the key. A one-time link is used up by one read, also a read with a wrong key. The server still sees that a link exists, who made it, the size of the snapshot, when it was read and (with the owner's `share_views` switch on) the view log. The page's own script and the app's build decide what the page does with the key; this is the same trust as for the editor.

## The editor of a locked draft (#398; `src/utils/lockedDrafts.js`, `src/utils/lockedImages.js`, `src/pages/DraftEditor.jsx`)
- No unlocked key in the tab: `UnlockDraft` asks for the passphrase or the recovery code (`unlock` of `privateKeys.js`) and
  shows nothing of the draft. The key goes to `privateKeySession.js` (this tab's memory only).
- `openLockedDraft` opens the title and every post. A value that does not open is an error screen, never ciphertext.
- `sealChanges` builds the save: a post whose text and embed equal what its stored ciphertext opens to is sent with that
  ciphertext and `xlen`, so the `PATCH` merge leaves it as it was and the revision trigger sees it unchanged; a changed or
  new post is sealed again. The title is sent only when it changed (`null` clears it). Seals go to `publicJwk` from the
  unwrapped key. The save sends `If-Match` as for any draft; a 412 answer and a live update are opened before use.
- The editor writes nothing of a locked draft to IndexedDB (no cache, no kept conflict text) and deletes a copy cached
  before the draft was locked. Export is built from the opened draft in the browser.
- Images (part 2): the editor resizes the file on a canvas (which drops its metadata), checks that it is a PNG, JPEG, WebP
  or GIF, and seals it with `sealBytes` (a fresh key for each file, AES-256-GCM) for the place
  `xt-post-image|<draft id>|<post id>|<file id>`, with a file id it picks. It sends only the sealed bytes to
  `POST /images?draftId=<id>&fileId=<file id>`. That route takes a `fileId` only from a browser session on a locked draft
  (an AI app or a token stays 409, a browser upload without `fileId` stays 409, a `fileId` on a normal draft is 400) and
  checks the shape only: at least 94 bytes, starting with 0x04 (the raw ephemeral key). No image type starts with 0x04, so a
  plain image sent by mistake is refused and never stored. It stores the bytes as they came, as `<file id>.sealed`.
- To show an image the editor fetches the sealed file, opens it with the unlocked key and draws it on a canvas of at most 2048 px on its longer side (no address of the opened file is put in the page; the canvas is emptied when the picture goes away).
  It tries the post's place first and then the draft's place (`xt-image|...`), because a file the server sealed (an image
  from a link, added by an AI app or by this editor) is bound to its draft only: the server is not told the post. A file the
  browser sealed and moved to another post or draft does not open either way. "Download image" saves the opened file
  (`image-<n>.<type>`) for posting to X. The opened files live in the page's memory and are freed when the editor closes.
- Copy menus leave a locked draft's images out (their bytes are sealed); "Copy all image addresses" and the Markdown
  download keep the stored address, which does not open outside the editor.
- History (part 2): the list and restore work as for a normal draft (the server copies ciphertext). For a browser session
  `GET /drafts/:id/revisions/:seq` of a locked draft answers the sealed state, `diff: null` and `against` (the seq the diff
  starts from); Compare reads that state too (or the current draft), opens both in the browser and diffs them with
  `src/utils/revisionDiff.js`. A restore answer and its 412 come sealed and are opened before use. Every revision of a locked
  draft holds sealed posts only: a draft is created locked, or locked whole with its history (#400, below), and a restore
  into it takes only a locked state.
- Not built here: duplicate of a locked draft. Share links are step 3 (#397, above).
- Image URLs of a locked post must be https, or a file of this app's store (the local dev store is http).

## Lock or unlock an existing draft, history included (#400; `server/routes/lock.js`, `src/utils/lockDraft.js`)
Browser session only (a token, an AI app or view-as gets 403; another user's draft is 404). MCP: no tool, since locking needs
the user's key, which only the browser has. The editor's lock button (`src/components/LockDraftButton.jsx`, part 2) asks with
the issue's confirm text in English or Hebrew, saves pending edits, swaps and reopens the editor; with no unlocked key in the tab
it says to turn on or unlock private drafts in Settings. Every result and error is a fixed text, never the server's.
While it runs the editor takes no edit, no restore, no Publish, no conflict choice and no live update; a live answer in the other
format reloads the editor. It refuses while an image uploads or a conflict is open. With no answer it says so and reloads anyway.
1. `GET /drafts/:id/rows` gives the draft and every kept history row as stored: `titles` (each revision that holds a title,
   by `seq`) and `versions` (each post row by its history key and `seq`; `null` is a removed post). Server-key values are
   opened for a normal draft; a locked draft comes sealed.
2. The browser seals (lock) or opens (unlock) every title and post version, and every image file of the draft and its history.
   Files go up first in the new format: `POST /images?draftId=<id>&for=lock&fileId=<file id>` (sealed bytes, to a draft that is
   not locked yet) or `POST /images?draftId=<id>&for=unlock` (plain bytes, to a locked draft). A file that is gone (404) is left
   out of that post, as a restore does.
3. `POST /drafts/:id/lock` or `/unlock` with `{ title, posts, titles, versions }` and `If-Match` (428 without it). One transaction:
   the row is read `for update`; a stale version is 412; the post ids in order, the title seqs and the `(key, seq)` set must be
   exactly the stored ones, each removed row still removed and each post id the same (else 409); with
   `app.revision_mode = 'rewrite'` (the history trigger writes nothing, so a draft with no history gets no plain revision 0)
   every row is written and `locked` flips. **Last**, one statement counts every row of the draft in `drafts`,
   `draft_revisions` and `draft_post_versions` that is not in the new format (after a lock: plain text and server-key `xenc1:`
   values; after an unlock: sealed values). Any such row is a 409 and the transaction rolls back: a locked draft never keeps a
   readable copy in our database. Image addresses must fit too: after a lock only sealed files of this draft, after an unlock no
   sealed file (409).
4. After the commit the server removes (from the folder as listed before the swap, so a file another tab uploads meanwhile stays), when no draft of this user still uses them (a duplicate may share a file, which is
   then kept in its old form): the old files of the rows, and every other file in the draft's folder of the old format (after a
   lock any file that is not sealed, also a plain file no row used; after an unlock any unused file, also a plain file that a
   refused or interrupted unlock left next to the locked draft). A failure here is logged with no value and never undoes the
   swap. A rolled-back swap deletes nothing.
5. The browser deletes the files it uploaded only after a certain refusal (a 4xx answer, or a failure before the swap was
   sent), and only files no draft uses. With no answer or a 5xx the swap may still commit with those files, so it keeps them
   and says "We could not tell whether this worked. Reload the page and check the draft."; the next swap of the draft removes
   any that stayed unused. After a lock the browser forgets the editor's offline copy (IndexedDB `draft-<id>`, `draft-<id>-mine`).

The plain backup columns of the server-key migration (#391) do not exist on main, so there is nothing of them to clear; the last
check covers any server-key value in the three draft tables. Old share links of the draft answer as gone while it is locked (as
for any locked draft) and work again after an unlock. A write that read the draft before the lock and writes after it is
refused: every plain write checks `not locked` or the version in its `UPDATE`, a restore checks that `locked` did not change,
and a duplicate inserts its copy only while the source is not locked (`for share`, so it waits for a lock in progress).
The plain text of an unlock passes through the server, as any normal draft's text does. Where server-key sealing is on (#389, H13b), the unlock stores it sealed with the server key: the draft, every revision title and every post row. Not swept: a plain file that a refused
unlock left stays next to the locked draft until its next swap; deleting the draft removes only the files its rows use. The
listing is one page of the user's folder (at most 1000 files across drafts): past that, an orphan of the draft can be missed.

Copies the lock cannot clear: Neon's history (6 hours) and backups (30 days), and Neon preview branches. Checked on 2026-12-03
with the Neon API: the stable preview branch was made from production data (`init_source: parent-data`, 2026-11-08). The owner approved deleting that branch, `preview/claude/lucid-sagan-bbciuo`,
and it was deleted on 2026-12-03 (#752), so drafts that existed on 2026-11-08 are no longer copied there. The check before the deletion,
a read-only Opus safety check of 2026-12-03, found the branch archived, not the default branch, with no child branches and no compute
use since 2026-11-17. The Neon project listed no snapshot on 2026-12-03, so the deletion cannot be undone. A new preview deploy can still make a new copy of production data, so the lock confirm keeps its sentence about a test copy. The lock confirm names it: "A test copy of our database made before you
lock it may keep an older copy too, with no fixed end date." Not done: the sweep lists the Blob folder (one page of 1000 files); listing the draft's
files from the `image_files` table instead is a possible follow-up.

## What this does not promise
Limits of the key proof (#394, Opus review of PR 721), known and not fixed in this PR:
- `POST /keys/me/challenge` has no rate limit, and a new challenge replaces the pending one. A session can make the server
  seal often, or cancel the owner's pending challenge (the owner then asks for a new one). It cannot replace the wraps.
- A stolen session on an account that has no key record yet can create the first record with a key of its own. Text that
  AI apps add to locked drafts (PR B) would then be sealed to that key. The owner sees it: their browser cannot unlock.
- A personal API token can read the wraps (`GET /keys/me`). Whoever holds the token can guess passphrases offline; the
  16-character minimum and the 600,000 PBKDF2 rounds slow that down, they do not stop it.
  Whether tokens should keep that read is an open owner decision (#787); nothing changed yet.
- The page clears the suggested or typed passphrase from its state once private drafts are on, and after Start over
  (#787). The browser's own memory may keep a copy until it is reused; JavaScript cannot wipe a string.

Text and images that AI apps and API tokens add pass through the server once, in plain form. At that moment a changed
server could read them. Anyone with database access, the owner included, can replace the stored public key without
changing any code; every later sealed write is then sealed to that key and can be read. A stolen session on an account
with no key record can create the first record (above). So text added by AI apps is never covered by "cannot read"; the
MCP tool texts say so (`SEALED_NOTE` in `server/mcp/tools.js`). The server instructions say nothing about locked drafts
(they are at 1021 of their 1024 bytes), so they claim nothing either. The shape of a locked draft still shows: post count,
order, ids, X length, image count and save times (plan 3.5).
