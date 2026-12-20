# More room for the thread on a phone

- In mark mode the title and the save badge sit in the top bar, so the thread starts about 94 px higher.
- The button that goes back to editing now says "Edit", not "Done".
- In edit mode the save badge sits in the top bar, one row less.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/tree/claude/trusting-tesla-2nd12w

## Technical details

`PageHeader` props `compact` and `barStatus`; `DraftEditor` and `MarkToolbar` use them. Header height at 390 px: mark mode 264 to 170 px, edit mode 183 to 150 px.

Screenshot: ![Mark mode at 390 px: Back, the title and the Saved badge in one bar, then the five colours and Edit](img/20261220-031500-slim-editor-header.png)
