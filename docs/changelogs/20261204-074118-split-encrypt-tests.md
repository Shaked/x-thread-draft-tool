# Split the encrypt-drafts mode tests under the 5 s file limit (#768)

- `tests/api/encrypt-drafts-modes.test.js` took 5383 ms in unit shard 3/4, over `FILE_LIMIT_MS` (5000 ms), and turned main CI red.
- The four #765 locked-draft cleanup tests now live in `tests/api/encrypt-drafts-cleanup.test.js`. All 29 tests across the three encrypt-drafts files still exist and pass; locally the files take about 1.3 s, 2.0 s and 1.6 s.
- Test-only change. No product code, no limit, no test skipped or weakened.

Area: Tests
Screenshot: not needed, tests only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/768

## Technical details

Moved the `locked-draft backup cleanup hardening (#765)` describe block unchanged from `encrypt-drafts-modes.test.js` to `encrypt-drafts-cleanup.test.js`, using the same `useEncryptSetup` helper. The helper header comment names the third file.
