# A slow test no longer stops the checks by chance

- One test file ran a little over its time limit on slow days and turned the checks red. It is now two shorter files.
- The tests, what they check and the limit are the same.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1146
Screenshot: not needed, only tests change

## Technical details

`tests/api/rule-check.test.js` took 5045 ms on `main` (limit 5000 ms for one file). The race with a lock, text that is not a draft and testing rules on their examples moved to `tests/api/rule-check-race-and-examples.test.js`. The shared setup is `tests/api/helpers/rule-check.js`, as `lock-draft` does it. `tests/shard-timings.json` has the two files.
