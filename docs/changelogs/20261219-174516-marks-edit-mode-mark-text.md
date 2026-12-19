# Mark selected text while you edit

- While you edit a draft, select words in a post and tap Mark text under it to say what should change there.
- The note pop-up opens at once on exactly the selected characters, and Enter saves the mark.
- Your typed text is saved first, so the mark matches what you see.

Use: Open a draft, select a few words in a post, tap Mark text and write a note.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1002

## Technical details

Implements docs/plans/draft-marks.md Task 7: a "Mark text" button in each post's toolbar (`src/components/PostBox.jsx`, named "Mark text in post N"), shown only while mark features are available. It reads the textarea's selection on `pointerdown` (or the key that presses it), trims white space at the ends and opens the shared mark dialog (`openNew`) on a note mark with the note focused; with nothing selected it says "Select text in the post first.", and over 1000 characters "Select at most 1000 characters.". Save waits for the editor's pending save (`createNow` in `src/utils/useMarks.js` takes the provider's `flush`), then creates the mark (Cancel during that save sends nothing); a 409 `stale_text` says "The post changed. Select the text again.". The post toolbar wraps (`src/components/PostBox.css`), so nothing scrolls sideways at 320 px with a post over the limit. Behind the `marks` flag. Not checked on WebKit or a real phone.

The note pop-up it opens: ![The mark pop-up at 390 x 664 over edit mode, quoting the two selected words, with a note typed](img/20261219-174516-marks-edit-mode-mark-text-dialog.png)

Screenshot: ![Edit mode at 390 x 664: two Hebrew words selected in a post, with Mark text in the post toolbar under it](img/20261219-174516-marks-edit-mode-mark-text.png)
