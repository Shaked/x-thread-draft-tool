# Checks stop failing on a slow test

- One test file was close to its time limit and could fail a change that had nothing to do with it.
- It is now two files. Every check in it still runs.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1044
Screenshot: not needed, only tests changed

## Technical details

`tests/api/plaintext-leak-scan.test.js` keeps the plain drafts, marks, revisions and key routes. `plaintext-leak-scan-locked.test.js` has the locked drafts (#394, #400). Both use `helpers/leak-scan.js`, and both call every admin route after writing their drafts. The time limit is the same.
