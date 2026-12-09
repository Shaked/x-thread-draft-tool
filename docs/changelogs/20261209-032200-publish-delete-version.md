# Publish and delete check the version you see

- Publish in the editor and Delete in the draft list now refuse when the draft changed in another app.
- The editor then shows the usual "changed in another app" choice.
- If an image file cannot be deleted, publish and delete still work and say that some files may stay in storage.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/951

## Technical details

Screens: /

- `server/routes/drafts.js`: delete runs in one transaction with `If-Match` (no header means no check); files are removed after the commit; publish and delete answer `images_not_deleted: true` when a file or its ledger row failed.
- `src/utils/api.js`, `src/pages/DraftEditor.jsx`, `src/components/DraftList.jsx`: both buttons send the version on screen.
- Tests: `tests/api/drafts-atomic-writes.test.js`, `tests/unit/DraftEditor.ifMatch.test.jsx`.
