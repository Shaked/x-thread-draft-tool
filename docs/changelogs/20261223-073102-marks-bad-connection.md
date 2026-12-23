# Marks stay on a bad connection

- When several mark changes cannot be saved at once, the editor stays open and your other marks stay on the screen.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1039
Screenshot: not needed, nothing looks different

## Technical details

`rollback` in `src/utils/useMarks.js` read the server's copy of the mark inside the state update. React can run that update after a later 404 has dropped the copy, so the list got an empty entry and the editor's render threw. It now reads the copy first and puts it back with `settle`. Found by the weekly cleanup's reviewer (#1032).
