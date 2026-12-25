# The checks before a release are steadier

- A change to the app no longer has to be checked twice because one slow set of tests ran past its time limit.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1088

## Technical details

`tests/api/marks.test.js` went over its 5000 ms file budget in two CI runs on 2026-12-24 (5128 ms and 5260 ms). It is now two
files: `marks.test.js` (what the routes answer and refuse) and `marks-storage.test.js` (resolve, the ETag, `has_marks`, statement
order, the lock race, sealing), with their setup in `tests/api/helpers/marks.js`. The same 69 tests run; no limit changed.
Each file alone takes about 1.3 s where the one file took 1.9 s on the same machine.
