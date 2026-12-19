# Changelog entries can say how to try a change

- An entry can now name how to try its change, in one line.
- The owner's production message shows that line as "Try it".

Use: Add a line that starts with Use: to an entry, and the check accepts it.
Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/992

## Technical details

The picture limit is 200000 bytes in `scripts/changelog-check.mjs` and `scripts/changelog-screens.mjs` (the owner-updates
notice's `pictureBytes`). `Use:` is a field in `scripts/changelog-lint.mjs`. Still open, in the owner-updates plugin: a
photo send that times out is not retried as plain text.
