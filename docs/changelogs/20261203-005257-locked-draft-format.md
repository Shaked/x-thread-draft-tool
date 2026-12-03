# Private drafts, step 2: the locked draft format

- The server can now hold a locked draft: its title and text are stored only as ciphertext that your browser seals to your key. AI apps and API tokens see its shape only (posts, order, lengths, image counts), never its text.
- Changing your passphrase or recovering now needs proof that your browser opened your key, so someone with only your session cannot replace your key copies.
- Locking a draft from the editor, and AI apps adding text to a locked draft, come in the next step.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pulls

## Technical details

#394 (H16 of #273), PR A: migration `019_locked_drafts.sql` (`drafts.locked`, key proof columns), `src/utils/sealedBox.js` (ECDH P-256, HKDF-SHA-256 `xt-post|draft|post`, AES-256-GCM, 64-byte padding), `server/locked-drafts.js`, the draft, edit, revision, share and image routes, `POST /keys/me/challenge` with the `proof` check on `PUT /keys/me`, leak scan extended to locked drafts. Design: `docs/architecture/private-drafts.md`.

Screenshot: not needed, the page looks the same; the one new button (Start over) shows only after a key conflict and is covered by the page test.
