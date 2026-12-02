# Server-key encryption of draft text (design A, task H13, #389)

Planner: Opus 5.5, 2026-12-02. Issue: #389. Epic: #273. Parent plan: [`revisions-and-encryption.md`](./revisions-and-encryption.md)
sections 3.2 A, 3.6 and 3.7. **Design note only. Nothing here is built yet.**

Sources: #389 and Shaked's comment there (2026-11-21: "setup the key somehow automatically, and support key rotation.
Maybe the rotation should be like what S3 does, since we don't want to reencrypt all of our data"), and the #273
decision of 2026-11-27 ("Phase 1: a server key for every draft, built as one master key that locks one key per user (the
S3 model) ... Rotation makes a new master key and re-locks only the small per-user keys").

This note replaces the crypto part of #389's body ("one secret `DRAFT_DATA_KEY`", "output `k1:...`"). The rest of the
body still holds (what it promises, files, tests, production check), except where this note says otherwise.

"Checked" means I read it in the code on 2026-12-02 (main at `e9dfd8d`). "Not checked" means I did not.

## 1. What it protects, and what it does not

- **Protects against:** a leaked database dump, a leaked connection string, a leaked Neon backup or history branch.
  Whoever has only the database sees ciphertext, wrapped keys, and the shape (counts, ids, order, times).
- **Does not protect against the server, so not against the owner.** The master key is in a Vercel environment
  variable. The running server can open every draft, and so can anyone who can read Vercel environment variables or
  deploy code. The UI sentence is the "normal draft" sentence of plan section 3.4, never "cannot read".
- Locked drafts (phase 2, H15 to H19) are the only design that supports "cannot read". Nothing here changes them.

## 2. Key hierarchy (the S3 model)

```
DRAFT_MASTER_KEY_<m>   (Vercel env, 32 random bytes, base64; made by Shaked; never in the database)
   └─ wraps ─ user key <user, k>   (32 random bytes; made by the server; stored wrapped in user_data_keys)
                 ├─ HKDF "x-thread draft enc v1" → AES-256-GCM key for the text
                 └─ HKDF "x-thread draft mac v1" → HMAC-SHA-256 key for "same text?" checks
```

### 2.1 Master keys
- One Vercel variable per master key: `DRAFT_MASTER_KEY_1`, later `DRAFT_MASTER_KEY_2`, and so on. `<m>` is the master
  number. **The highest number present is the active master**; lower numbers stay readable until removed.
- Each value must decode (base64) to exactly 32 bytes. Anything else is a startup error that names the variable,
  never its value.
- Imported once per function instance with WebCrypto as a non-extractable `CryptoKey`. Never logged, never in an
  answer, never in the database.
- **Fingerprint:** the first 16 hex characters of `SHA-256("x-thread master check v1" || key bytes)`. The table
  `data_key_masters(master_no int primary key, fingerprint text not null, created_at)` stores the fingerprint of every
  master that was ever used. The first time a master number is seen, its fingerprint is inserted. On every later
  start, a master whose fingerprint differs from the stored one is refused ("`DRAFT_MASTER_KEY_1` does not match the
  key this database was set up with"). This stops a wrong paste (for example the Preview value in Production) from
  wrapping new user keys under a second, different "master 1", which would split the data across two keys.
  A fingerprint of a 256-bit random key tells nothing about the key.

### 2.2 User keys (made automatically)
- Table `user_data_keys(user_id uuid references users on delete cascade, key_no int, master_no int, wrapped text,
  created_at, primary key (user_id, key_no))`.
- The server makes a user's key the first time it seals a value for that user: 32 bytes from
  `crypto.getRandomValues`, wrapped with AES-256-GCM under the active master, random 12-byte nonce, associated data
  `udk1|<user_id>|<key_no>|<master_no>`. `wrapped` is base64url of `nonce || ciphertext || tag`.
- Two first writes at once: `insert ... on conflict do nothing`, then read the row back; both requests use the
  same key. This costs one extra statement, once per user, ever.
- **The active user key** is the one with the highest `key_no`. Older user keys stay to read old values.
- Unwrapped user keys may be cached in memory per function instance (at most 1,000 users, 10 minutes), as
  non-extractable `CryptoKey`s. Never in `globalThis` state that a log or error could print.

### 2.3 What a sealed value looks like
A sealed field is a string:

```
xenc1:<key_no>:<mac>:<payload>
```
- `<key_no>`: the user key number (decimal).
- `<mac>`: base64url of the first 16 bytes of `HMAC-SHA-256(mac key, "<draft_id>|<post_id>|<field>|" + plain text)`.
  Bound to the field, so two equal texts in different posts or drafts get different MACs.
- `<payload>`: base64url of `nonce (12 bytes) || ciphertext || tag (16 bytes)`, AES-256-GCM under the enc key,
  associated data `xenc1|<user_id>|<draft_id>|<post_id>|<field>|<key_no>`. A sealed value copied to another field,
  post, draft or user does not open.
- `<field>` is `title` (with an empty `<post_id>`), `text` or `embeddedTweet`. `embeddedTweet: null` stays `null`.
- No padding: the database shows the length of each sealed value. The shape already shows post counts, and the X
  length is not stored; a length leak to whoever holds the database is accepted for design A.
- **No ambiguity with plain text.** A value is sealed only if it matches
  `^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$`. Every write route refuses (400) a plain title, text or
  embedded tweet URL that matches this pattern, so no new plain value can look sealed (from H13a on, section 5).
  **Old plain values are checked before any sealed read is trusted** (Codex finding on PR 664): a matching value can
  be only 69 characters long, and today's validators accept it.
  - A value is read as sealed only if it matches the pattern **and** its owner has a `user_data_keys` row with that
    `key_no`. Before H13b no user has a key, so H13a reads every existing value as plain, whatever it looks like.
  - H13a adds a read-only collision scan (dry run, counts only, never the values): every `drafts.title`, post `text`
    and `embeddedTweet`, `draft_revisions.title` and `draft_post_versions.body` field that matches the pattern.
    Admin status shows the count.
  - **H13b merges only when that count is 0** on Production, read after H13a's 400 rule is live (so no new match can
    appear between the scan and the cutover). If the count is not 0, H13b stops and the rows are listed by draft id
    for an owner decision; nothing is rewritten without it.

## 3. What is sealed, and what stays plain

| Where | Sealed | Plain, and why |
|---|---|---|
| `drafts.title` | the whole value | |
| `drafts.posts[]` | each post's `text` and `embeddedTweet` | `id`, `images`, order: structure that admin counts, image ledger (`usedImageUrls`) and the revision trigger read. Image URLs are H12's job (#387) |
| `draft_revisions.title` | yes: the trigger copies `drafts.title` as it is | `seq`, `version`, actor fields, `label`, `post_order`: system text and ids, not draft text |
| `draft_post_versions.body` | yes: the trigger copies the post object as it is | `post_id`, `seq` |
| `users.name`, `users.login` | no | GitHub profile, not draft text |
| Image files in Blob | no | H12 makes them private; encrypting files is not in design A |
| Share tokens, OAuth, sessions | no | not draft text; already hashed where needed |
| Logs, `ops_events`, metrics | must hold no text at all | the leak scan (H10, `tests/api/plaintext-leak-scan.test.js`) proves it |

The revision trigger (`db/migrations/015_draft_revisions.sql`, checked) needs no change: it copies whatever strings
`drafts` holds, and compares bodies with `is distinct from`. That only works if **an unchanged field keeps its sealed
string byte for byte** (a new random nonce would make every post look changed). Rule: a write seals only fields whose
MAC differs from the stored one; for every other field it keeps the stored string. This runs inside the existing
`UPDATE` statement (a SQL function in the H13 migration that takes the old and the new post and keeps the old sealed
field when the `<mac>` part matches), so no read is added before the write.

Restore (`server/routes/revisions.js`, checked) rebuilds a state in SQL from old bodies of the same draft and the
same post ids. The associated data does not include `seq`, so restored sealed values still open (plan 3.6).

## 4. What the server still reads, and why

At runtime the server can open every sealed value, because it holds the master key. It must, for:
- the editor and home list (`GET /drafts`, `GET /drafts/:id`, every write answer and 412 answer);
- AI apps: every MCP tool, prompt and `_meta` thread view (`get_draft`, `export_draft`, outline previews, ...);
- export, share pages (`GET /share/:token`, `.md`, `.html`), duplicate, revisions and their word diffs;
- "same text?" checks: `patchPostText` compares the MAC, never the ciphertext or the plain text in SQL (today it
  compares `e.p->'text'` in SQL, `server/routes/drafts.js`, checked).

Every answer is plain, as today. A sealed string never leaves the server: if a value does not open, the answer is an
error (section 6), never the sealed string as text.

Plain on purpose:
- **Admin counts** (`server/admin/queries.js`, `server/draft-stats.js`) count posts, images and drafts. They never
  read text, so they keep working on sealed rows. Outline previews (first 40 characters) are made after opening.
- **Missing master in an environment that was never set up** (`data_key_masters` is empty): writes stay plain and a
  startup warning names `DRAFT_MASTER_KEY_1`, as #389 asks. Local dev, tests without a key and fresh Preview
  branches keep running. A test pins this.

## 5. New writes first: rollout

Built in two PRs, so that a rollback never shows sealed strings to users:

1. **H13a, read both forms.** Adds `server/data-crypto.js`, migration 016 (`data_key_masters`, `user_data_keys`,
   the keep-unchanged SQL function), the auth statements that also return the caller's wrapped active user key,
   reading of sealed values, the 400 for plain values that look sealed, the collision scan (section 2.3), admin status
   lines. **Writes stay plain**
   even with a key set. Safe to deploy and to roll back.
2. **H13b, seal new writes.** Merges only when the collision scan reads 0 on Production. Turns on sealing where an
   active master is set. From this deploy on, every new or
   changed title, text and embedded tweet is sealed. Old rows stay plain and still read. Rolling back H13b leaves
   H13a, which reads sealed rows: safe. **Never roll back past H13a once H13b wrote sealed rows**: older code would
   show `xenc1:...` as post text to users and AI apps. Fix forward instead.
3. **H14 (#391)** seals old rows and old revision rows in batches, with a dry run and a plain backup column;
   clearing the backup column is Shaked's yes (deleting data). Unchanged by this note, except that it uses the
   format above and runs with `app.revision_mode = 'rewrite'` (already in the trigger).

Query budget (`tests/api/query-budget.test.js`, checked: raising a number needs an Opus APPROVE and a reason): no
number rises.
- Signed-in routes: the auth statement (`stateOf` in `server/session.js`, checked: one statement for revoked,
  suspended and found; and the token and OAuth equivalents) also selects the caller's wrapped active user key, the
  way suspension was added without a round trip.
- Share pages: the share statement joins the owner's user keys.
- A value sealed under an older `key_no` (only after a user-key rotation) costs one extra statement for that request.
- The first sealed write of a user costs one extra statement once. The budget test seeds the key first.

## 6. Failure and recovery

| Case | What the app does | Recovery |
|---|---|---|
| No master, database never set up | plain writes, warning at startup naming the variable | set the variable when wanted |
| Master variable removed or misspelled after setup (`data_key_masters` has rows) | **fails closed** (owner question Q4): reads and writes of drafts that hold sealed values answer 503 "Drafts are briefly unavailable"; startup error names the missing variable; never a plain write | Shaked adds the value back from his password manager; new deployment |
| Wrong value pasted (fingerprint mismatch) | same as above; no user key is made or opened under that number | paste the right value; the admin status fingerprint must match his own (section 7, step 4) |
| Master value lost everywhere (Vercel and password manager) | every sealed value is lost for good; plain rows remain | none. This is why step 3 of section 7 exists |
| Old master removed while user keys still use it | those users get 503; admin status shows "user keys under master 1: N" | add the old value back; re-wrap; then remove |
| One user key row missing or corrupt | 503 for that user only; error log with the user id, no text | restore that row from Neon history (6 hours) or a backup (30 days) |
| A sealed value does not open (tampered, moved, wrong key) | that draft answers 500 "This draft could not be opened"; an ops event with draft id and field name; never the sealed string | restore the row or the revision from Neon history |
| Neon restore to a point before a master rotation | the restored user keys are wrapped under the old master | keep every old master value in the password manager for at least 35 days after removing it from Vercel (Neon backups: 30 days) |
| Preview branch that copies production rows (whether it does: not checked, plan section 1) | production rows are wrapped under the Production master, so on Preview they fail closed (503 for those users); Preview's own new users work | none needed: Preview must not open production text |
| Plain input that looks sealed | 400 "This text cannot be saved" | none needed |
| Two first writes of one user at once | one key, `on conflict do nothing` then read back | none needed |
| Rollback past H13a after sealed writes | old code shows sealed strings | do not do it; fix forward (section 5) |

### 6.1 Rotation
- **Master rotation (the S3 model, no data re-encryption):** Shaked adds `DRAFT_MASTER_KEY_2`; after the next
  deployment, new user keys are wrapped under master 2. "Re-wrap user keys" (an admin action: REST route, admin MCP
  tool and an admin UI button, per the UI/API/MCP rule; dry run first) opens each user key under its old master and
  wraps it under master 2, in batches of 500, one statement per batch. Only the 32-byte user keys change; no draft row
  is touched. Admin status shows how many user keys still use each master. At 0, Shaked removes the old variable.
- **User-key rotation (rare, after a suspected leak of one user's key):** a new `key_no` for that user; new writes use
  it; old values still open with the old key. Re-sealing that user's rows and dropping the old key is an H14-style
  batch. Not in the first build.
- **Automatic:** everything except making a master key. The app makes user keys, wraps, re-wraps on one admin tap and
  reports progress. A master key is a secret, and only Shaked makes secrets (owner question Q1).

## 7. Owner steps (Shaked only; nobody else makes or sees these values)

Do these once, before H13b merges. H13a needs nothing from you.

1. On your own computer, in a terminal, run `openssl rand -base64 32` **twice**: one value for Preview, one for
   Production. Do not paste them in chat, an issue, a PR or the repository.
2. Save each in your password manager, as "x-thread draft master key 1, Preview" and "x-thread draft master key 1,
   Production". **If the Production value is lost, every sealed draft is lost.**
3. Vercel → project `x-thread-draft-tool` → Settings → Environment Variables → Add:
   - Key `DRAFT_MASTER_KEY_1`, the Preview value, environment **Preview** only, **Sensitive** on. Save.
   - Key `DRAFT_MASTER_KEY_1`, the Production value, environment **Production** only, **Sensitive** on. Save.
   - If you already added `DRAFT_DATA_KEY` (the old #389 body asked for it; not checked), delete it. Nothing reads it.
4. Optional check, after H13a is deployed: admin status shows "Master 1 fingerprint: <16 hex>". On your computer, run
   `read -rs K; ( printf 'x-thread master check v1'; printf '%s' "$K" | base64 -d ) | sha256sum | cut -c1-16; unset K`
   and paste the Production value at the silent prompt. The two must match. The fingerprint is safe to share; the
   value is not.
5. Comment "draft master key 1 set" on #389.

**Rotation, when you want it** (not on a schedule unless you choose one, Q3):
1. Make a new value as in step 1, save it as "master key 2" (per environment).
2. Add `DRAFT_MASTER_KEY_2` in Vercel for that environment, Sensitive on. Keep `DRAFT_MASTER_KEY_1`.
3. Comment "draft master key 2 set" on #389 (or the rotation issue). An agent deploys and runs "Re-wrap user keys".
4. When admin status says "user keys under master 1: 0", delete `DRAFT_MASTER_KEY_1` in Vercel. Keep its value in
   your password manager for at least 35 days (backups), marked "retired".

## 8. Tests the build needs (no network, no model, no person)

`server/data-crypto.js` unit tests:
- Round trip of title, text and embedded tweet, English, Hebrew, emoji with ZWJ, empty string, 4,000 characters.
- A sealed value never contains the plain text or any 4-character piece of it (Hebrew too).
- Wrong master, wrong user key, wrong `key_no`: open fails.
- Associated data: a value moved to another field, post, draft or user fails to open.
- The MAC is equal for equal text in the same field, different across fields, posts and drafts.
- Fingerprint: a known test vector, and the shell command of section 7 step 4 gives the same 16 hex characters.
- Master variable not 32 bytes: startup error names the variable, the message holds no part of the value.
- The sealed pattern: every sealed value matches it; plain samples (including `xenc1:` text typed by a user) do not.
- A plain value that matches the pattern, owned by a user with no key (or no key of that `key_no`), reads as plain;
  the collision scan counts it.

Route and database tests (`tests/api/`, PGlite, a test master set in the test only):
- Every write route (REST and MCP: create, PATCH draft, PATCH post, add post, duplicate, restore, publish) stores
  sealed title, text and embedded tweet; every read answers plain text equal to what was written.
- Old plain rows read as before; a draft with mixed plain and sealed posts reads.
- An unchanged field keeps its sealed string byte for byte after `PATCH /drafts/:id` with the same posts; the
  trigger writes no `draft_post_versions` row for it.
- Replay: `PATCH /drafts/:id/posts/:postId` with the same text is a 200 with no write and no new version, on a sealed
  post and on an old plain post.
- Revision rows hold only sealed values; restore of an old revision opens; revision diffs are computed on plain text.
- Duplicate re-seals under the new draft and post ids; the copy opens, the old sealed strings are not reused.
- Plain input matching the sealed pattern: 400 on every write route.
- No master and no setup: plain writes and one startup warning naming `DRAFT_MASTER_KEY_1`, no value.
- Setup done, master missing: 503 on drafts with sealed values, never a plain write.
- Fingerprint mismatch: no user key is made; 503; the log names the variable.
- First write of a user: exactly one key row, also under two concurrent first writes.
- Master rotation: with masters 1 and 2, new user keys use 2; re-wrap dry run counts and changes nothing; re-wrap
  moves every key to 2; no draft row changes (compare `drafts` and revision tables before and after); with master 1
  removed afterwards, everything still opens.
- A tampered sealed value: 500, ops event without text, no sealed string in the answer.
- Admin status shows counts and 16-hex fingerprints only; admin delete of a user removes the key rows.
- Leak scan (`tests/api/plaintext-leak-scan.test.js`): with a master set, the marker is absent from **every** table,
  so `drafts`, `draft_revisions` and `draft_post_versions` leave the allow-list for the sealed fields; also absent
  from every log line, error answer and admin answer.
- Query budget unchanged for every measured route (seed the user key; one test pins the one-time cost of the first
  key separately).
- Rollout safety: H13a code reads rows written by H13b code (fixture rows sealed by the test helper).

Production check of H13b: the deployed smoke run of the merge commit is green, and admin status on production shows
master 1 with sealed counts rising. Quote the job log in the Handoff.

## 9. Owner questions (each has a default; the build uses the default unless Shaked answers otherwise)

- **Q1, who makes the master key?** (a) Shaked, on his own computer, as in section 7 (**default**; the rule is that
  only Shaked makes secrets, and it puts a copy in his password manager); (b) an agent makes it with the Vercel
  connector and writes it straight into Vercel as a sensitive variable that nobody sees (more automatic, but no copy
  exists outside Vercel: if the Vercel project is lost, every sealed draft is lost); (c) a GitHub Actions job makes it
  (needs a Vercel token, which is itself a secret Shaked makes).
- **Q2, Preview and Production at once, or Preview first?** (a) both in one sitting before H13b merges (**default**:
  one owner step; H13b's PR preview proves it on Preview before the merge turns it on in Production); (b) Preview
  first, Production after an agent reports the Preview check.
- **Q3, how often to rotate the master?** (a) only when you want to or after a suspected leak, plus a yearly reminder
  issue labelled `owner` (**default**); (b) every year on a fixed date; (c) never.
- **Q4, master missing after setup:** (a) fail closed: drafts with sealed values answer 503 until the key is back
  (**default**; a silent fallback to plain writes would undo the protection without anyone noticing); (b) keep
  working with plain writes and a warning.
- **Q5, old master values after rotation:** (a) keep in the password manager at least 35 days, then delete
  (**default**); (b) keep forever (safest for old backups, one more secret to guard).

Decisions taken by Opus in this note (Shaked can change them): the two-PR split (H13a, H13b); the variable name
`DRAFT_MASTER_KEY_<m>` instead of `DRAFT_DATA_KEY`; the `xenc1:` format with the MAC inside the value (no extra
columns, and the trigger works unchanged); no padding in design A; the fingerprint table; re-wrap as an admin action
on all three surfaces.
