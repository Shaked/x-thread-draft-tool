# Drafts open offline from this browser's copy

- When the server cannot be reached, a draft you opened before now opens from this browser's copy, with a note saying so.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/938

## Technical details

`DraftEditor.jsx` reads `draft-<id>` from IndexedDB when `draftsApi.get` fails with anything but 401 or 404. Tests in `DraftEditor.live.test.jsx`.
Screenshot: not needed, the banner shows only when the server is unreachable, which a page screenshot cannot reach.
