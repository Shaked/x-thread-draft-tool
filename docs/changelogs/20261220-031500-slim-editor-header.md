# A shorter editor header to try

- The admin can switch on a shorter top bar in the editor, so more of the thread fits on a phone.
- In mark mode the title and the save badge sit in the top bar, and the button back to editing says "Edit".
- It is off for everyone until the admin turns it on.

Use: Open Feature flags in the admin pages and set "Slim editor header" to On.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1023

## Technical details

Flag `slim_header` (`off`, `on`; audience `admin` by default). `PageHeader` props `compact` and `barStatus`; `DraftEditor` and `MarkToolbar` use them. Header height at 390 px with the flag on: mark mode 264 to 170 px, edit mode 183 to 150 px.

Screenshot: ![Mark mode at 390 px: Back, the title and the Saved badge in one bar, then the five colours and Edit](img/20261220-031500-slim-editor-header.png)
