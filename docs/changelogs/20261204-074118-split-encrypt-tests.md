# The drafts encryption tests run in three files, so CI is green again

- One test file for the drafts encryption job took 5.4 seconds, over the 5 second limit per file, and turned the main checks red.
- Its four tests for the locked-draft cleanup now sit in their own file. Every test still runs and none was skipped or weakened.
- The limit stays at 5 seconds. The three files now take about 1.3, 2.0 and 1.6 seconds.

Area: Speed
Screenshot: not needed, tests only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/768

## Technical details

The describe block for the locked-draft backup cleanup moved unchanged from encrypt-drafts-modes.test.js to encrypt-drafts-cleanup.test.js, with the same shared setup helper.
