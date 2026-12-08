# The editor tells you when you are signed out

- The editor now shows the signed-out banner as soon as your session ends, even if you have not typed anything. It no longer says Saved.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/931
Screens: /

## Technical details

- `src/utils/useDraftLive.js`: a check that rejects with status 401 stops the checks and calls `onSignedOut`; other failures retry. The checks start again when a later save clears the signed-out state.
- `src/pages/DraftEditor.jsx`: `onSignedOut` sets the signed-out state; checks are disabled while signed out.
- `tests/unit/DraftEditor.live.test.jsx`: 401 shows the banner without a save and stops; a 500 stays quiet and retries.
