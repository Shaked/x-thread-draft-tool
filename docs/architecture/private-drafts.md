# Private drafts: the key and locked drafts

Plan: [docs/plans/revisions-and-encryption.md](../plans/revisions-and-encryption.md) sections 3.2 C, 3.3, 3.5, 3.6.
Step 1 (#393): the key. Step 2 (#394): the locked draft format on the server (this page), then sealed writes from AI apps
and the browser editor (a second PR of #394).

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
- a key proof: `xt-keyproof|<user id>`.

It is not bound to a revision: a restore copies an old ciphertext into a new revision and must still open.

## A locked draft (#394, `server/locked-drafts.js`)
- `drafts.locked` is true. The title column holds `''` (no title) or the JSON of a sealed title.
- Each post is `{ id, sealed, xlen, images }`. The id is 1 to 64 letters, digits, `_` or `-` and unique in the draft;
  each image is `{ url }` with an https address (at most 4). `xlen` is the X length as a plain number; image URLs stay plain, so the
  "still used" image check and the admin counts keep working.
- **The server never opens a sealed value.** It checks shapes only (`isSealed`), moves whole posts and copies ciphertext.
- Only the browser (a signed-in session that is not viewing as) writes sealed values. Plain `text`, `title` or
  `embeddedTweet` on a locked draft is 400; a sealed value on a normal draft is 400. The check is in the same `UPDATE` as
  the write (`locked = <format of the body>`).
- A locked draft is created by the browser with `POST /drafts { locked: true, id, title?, posts }`: the browser picks the
  id because every seal is bound to it. It needs a key record (409 without one).
- Reads: the browser gets the sealed title and posts. Every other caller (AI apps, API tokens, CI) gets only
  `{ id, locked: true, message, is_published, published_at, created_at, updated_at, version, post_count,
  posts: [{ id, index, x_length, image_count }] }`, with the message "This draft is locked. Open it in the browser to read
  it." (`structureOf`, an allowlist). Outlines and summaries use `x_length` and show no preview and no title.
- Work on ciphertext: move and remove a post, remove an image, publish, delete, and restore a revision. A restore into a
  locked draft takes only a state in the locked format (409 otherwise). Revisions store the ciphertext; `GET` of a
  revision gives the browser the sealed state with `diff: null` (the browser makes the diff), and other callers the
  structure. The list summary compares ciphertext, so "changed post 2" still shows, with no words.
- Refused with 409 for a locked draft: duplicate (new ids would break every seal; the browser duplicates), export,
  share links (and a share link read answers as gone), and adding text or images (`POST /drafts/:id/posts`,
  `POST /drafts/:id/images`, `POST /images`, `POST /images/from-url`, upload links) until sealed writes ship. No plain
  image file is ever stored for a locked draft.
- Replays: sending the same ciphertext again is a no-op. A text sealed again is a new ciphertext, so it makes one more
  revision even when the text is the same (accepted).

## What this does not promise
Limits of the key proof (#394, Opus review of PR 721), known and not fixed in this PR:
- `POST /keys/me/challenge` has no rate limit, and a new challenge replaces the pending one. A session can make the server
  seal often, or cancel the owner's pending challenge (the owner then asks for a new one). It cannot replace the wraps.
- A stolen session on an account that has no key record yet can create the first record with a key of its own. Text that
  AI apps add to locked drafts (PR B) would then be sealed to that key. The owner sees it: their browser cannot unlock.
- A personal API token can read the wraps (`GET /keys/me`). Whoever holds the token can guess passphrases offline; the
  16-character minimum and the 600,000 PBKDF2 rounds slow that down, they do not stop it.

Text that AI apps add (the second #394 PR) passes through the server once, and anyone with database access can replace
the stored public key; tool texts must not claim more (plan 3.2 C). The shape of a locked draft still shows: post count,
order, ids, X length, image count and save times (plan 3.5).
