# Remove one word from a mark

- With the mark brush on, tap a marked word and choose "Remove word" to take just that word out of the mark.
- From the middle of a mark it becomes two marks with the same colour and note; from an end it gets shorter.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1016

## Technical details

Implements docs/plans/draft-marks-brush.md Task 4, behind the flag `mark_brush` (off until the admin sets it). `MarkView` tells the dialog which word was tapped (`openMark(id, { word })`); `MarkDialog` shows it in bold and offers "Remove word" while the mark is still where it was. A trim is one `PATCH`; a split is a `POST` of the right part, then a `PATCH` of the left one. `Dialog` actions get an optional `ariaLabel`. `clearQuietly` no longer drops a mark from the screen when its resolve fails, so a half-done split shows both parts (plan R7).

Screenshot: ![The mark dialog on a long Hebrew mark, with the tapped word in bold and the four actions: Save, Cancel, Remove word, Remove mark](img/20261219-234846-mark-brush-remove-word.png)
