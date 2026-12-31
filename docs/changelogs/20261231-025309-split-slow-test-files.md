# Checks pass on slow machines too

- Two long test files now run in two parts each, so a slow machine no longer stops the checks.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1197

## Technical details

`tests/unit/AdminFlagsPage.test.jsx` and `tests/api/marker-discovery.test.js` went over the limit of 5 seconds per file on a slow runner. Their tests are the same, in two files each, with the shared parts in `tests/unit/helpers/flagsPage.jsx` and `tests/api/helpers/marker-discovery.js`. The limit is unchanged.
