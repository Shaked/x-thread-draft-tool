# Private drafts, step 4: images and History of a locked draft

- You can add images to a locked draft. Your browser encrypts each image before it is uploaded and decrypts it to show it.
- "Download image" saves the plain picture, ready to post to X.
- History works for a locked draft: the list, restore, and Compare. Your browser decrypts both versions to compare them.
- On a phone the lock notice starts short; "Details" shows the full text.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/725

## Technical details

#398 part 2 (H18 of #273): `src/utils/lockedImages.js` (per-file seal bound to draft, post and file id; open with a `blob:`
address), `POST /images?fileId=` for browser-sealed files of a locked draft (every other caller still 409), History opens
sealed states and diffs with `src/utils/revisionDiff.js`. Review notes from part 1: Copy all posts skips sealed images,
the save error log holds a code only, the editor is keyed by draft id, the lock notice reads the page language.
Tests: `tests/unit/lockedImages.test.js`, `tests/unit/DraftEditor.locked.test.jsx`, `tests/unit/HistoryPanel.test.jsx`,
`tests/api/locked-drafts.test.js`, `tests/e2e/locked-images-history.spec.ts`.

Screenshot: img/20261203-035813-locked-images-history.png
