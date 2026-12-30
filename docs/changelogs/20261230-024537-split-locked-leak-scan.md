# The privacy test of locked drafts is faster

- The test that looks for private text of locked drafts is now two files, so each has more room under its time limit.

Use: Nothing to do.
Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1185

## Technical details

`tests/api/plaintext-leak-scan-locked.test.js` keeps what every surface does with a locked draft. The drafts that a token or an AI app writes as locked and the draft that the owner locks moved to `plaintext-leak-scan-sealed.test.js`. Both files run the admin sweep and scan every answer, log line, query parameter and table. `helpers/leak-scan-locked.js` has what they share.

Screenshot: not needed, only tests change
