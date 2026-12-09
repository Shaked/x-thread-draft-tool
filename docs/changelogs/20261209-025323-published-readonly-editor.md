# A published draft is read-only in the editor

- A published draft can no longer be changed in the editor: the title, the posts, the images, History restore and the lock button are switched off.
- If a draft was published in another app while you typed, the editor says "This draft is published. Duplicate it to edit." and keeps nothing in this browser.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/950

## Technical details

Screens: /

- `src/pages/DraftEditor.jsx`: `published` (from `is_published`, or a save answered 409) joins `frozen`; a 409 save sets the notice and skips the IndexedDB write. `LockDraftButton` takes `disabled`, `HistoryPanel` takes `readOnly` (restore button disabled).
- A save that gets 412 with a published draft (the usual shape of a save that raced a publish, since publishing raises the version) shows the same sentence, merges nothing and writes no browser copy; a published draft sends no save. `PATCH /api/drafts/:id` still has no published check (not changed here).
- Part of #911 (Task 2); the server part is Task 1.
- Tests: `tests/unit/DraftEditor.live.test.jsx`, `tests/unit/HistoryPanel.test.jsx`.
