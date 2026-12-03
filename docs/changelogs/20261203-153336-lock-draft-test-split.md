# Split the lock-draft API test into three files (#746)

Main was red once: `tests/api/lock-draft.test.js` took 5817 ms against the 5000 ms per-file budget after PR 738 grew it.
The 23 tests now live in three files with the same assertions: `lock-draft.test.js` (6), `lock-draft-failures.test.js` (7)
and `lock-draft-cleanup.test.js` (10). The shared setup is in `tests/api/helpers/lock-draft.js`. No limit was raised and no
test was skipped or changed. One file alone now takes 1.2 to 1.5 s where the old file took 2.3 s on the same machine.

Area: Tests
Screenshot: not needed, tests only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/746
