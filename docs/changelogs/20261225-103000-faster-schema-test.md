# A slow database test is much faster

- The automatic checks on a change no longer stop now and then because one database test ran out of time.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1100

## Technical details

Weekly cleanup (#1094). `tests/api/admin-schema.test.js` found foreign keys through `information_schema` views, one slow query per table. It now
reads `pg_constraint`. The four checks and their expected values are the same. In CI it took 2.9 to 5.5 s of the 5 s allowed; the limit is the same.
