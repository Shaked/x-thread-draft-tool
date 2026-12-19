# Marks listed under each post

- Each post shows its marks under it, with the colour, the marked words and the note, also while you edit the text.
- Tap a mark in the list to change its colour or note, or to remove it.
- The mark pop-up can add the word before or after the marked words.
- Marks on posts you removed are listed after the last post.

Use: Open a draft with marks and look under each post.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1001

## Technical details

Implements docs/plans/draft-marks.md Task 6: the marks list (`src/components/PostMarks.jsx`, drawn by `PostBox` in edit mode and by `MarkView` in mark mode, with "Marks on removed posts" after the last post), "Add word before" and "Add word after" in `src/components/MarkDialog.jsx`, and one dialog for both modes (`MarkDialogHost`, drawn by `MarksProvider` in `src/utils/marksContext.js`). Also fixes three gaps of Task 5 in `src/utils/useMarks.js`: a dialog whose mark a poll drops stays open with the typed note, Cancel during the Save of a new note leaves no mark, and a 403 or 409 shows the server's words. Behind the `marks` flag.

The pop-up with the word buttons: ![The mark pop-up at 390 x 664 with Add word before and Add word after under the colours](img/20261219-171238-marks-list-word-buttons-dialog.png)

Screenshot: ![Edit mode at 390 x 664: a Hebrew post with its two marks listed under it, one with a note](img/20261219-171238-marks-list-word-buttons.png)
