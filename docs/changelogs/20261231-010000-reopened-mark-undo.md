# Undo no longer clears a mark you reopened

- After you reopen a mark from History, Undo leaves it alone.
- When a mark cannot be reopened, the reason no longer blames your connection.
- With a keyboard, you stay in the list when older marks load.

Use: Nothing to do. For accounts with Markers on.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1194

## Technical details

Implements #1170 Task 1, from the review of #1192. `useMarkUndo` wraps `reopen` and forgets the last action, as it does for `update` and `remove`.

Screens: /draft/sample mark mode
