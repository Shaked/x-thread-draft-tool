# Encrypting old drafts and the encryption counts make fewer database calls

- Encrypting old drafts and the encryption counts finish a little sooner: they ask the database fewer times.
- Nothing changes on any page, and the two slowest automatic test files run faster.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PR_NUMBER
Screenshot: not needed, a server change with no page change

## Technical details

- `server/encrypt-job.js`: one update per table and batch instead of one per row (same values and backup rule per row; the read-back check is unchanged); the other-columns report reads its column list from `pg_catalog` (the same list as `information_schema`, about 4 times faster) and every count in one statement; the locked-backup counts are one statement.
- `server/encryption-stats.js`: the six count statements of one call are one statement, the same SQL per part.
- `server/metrics/record.js`: the hourly write starts one event-loop turn after the answer, so requests that end in the same turn share one insert. Same sums.
- Tests: `tests/api/encrypt-drafts.test.js` checks the `pg_catalog` list equals `information_schema` and each count; `tests/api/metrics-record.test.js` checks two requests in one turn make one insert.
- Statements per file (local count, issue #893): encryption-stats 1045 to 860, plaintext-leak-scan 1019 to 889. `FILE_LIMIT_MS`, `FILE_LIMIT_OVERRIDES` and `SHARD_TOTAL_LIMIT_MS` are unchanged.
