# A read-only screen for marking words

- A draft has a new Mark words button that opens a read-only screen with five colours to choose from. It shows only when the admin turns the Marks switch on.
- The screen works in Hebrew and right to left, and remembers the mode and the colour on your device.
- Tapping words does nothing yet.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/999

## Technical details

Implements docs/plans/draft-marks.md Task 4: the mark mode screen behind the `marks` flag (`src/components/MarkView.jsx`, `MarkedText.jsx`, `MarkToolbar.jsx`, `src/ui/SwatchPicker.jsx`, the `below` prop of `src/ui/PageHeader.jsx`, `src/utils/useMarkMode.js`, `markWords.js` and `textDir.js`), the mark colour tokens and `--line-height-loose` in `src/styles/tokens.css`, and 30 more contrast pairs. No marks request is made.

Screenshot: ![Mark mode at 390 x 664: the colour toolbar and the read-only posts](img/20261219-122628-marks-mode-screen.png)
