# The database link keeps its full security check

- The app now asks for the strictest check of the database's identity by name, so a library update cannot weaken it.
- The server log no longer marks normal requests as problems.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1095
Screenshot: not needed, no screen changes

## Technical details

`pg` 8 treats `sslmode=require` as `verify-full` and prints a warning at error level once per function instance; `pg` 9 will
check less. `poolOptions` in `server/db.js` now writes `verify-full` into the address it gives the pool. What the connection
checks today does not change. An address with `uselibpqcompat`, `disable` or `no-verify` stays as it is.
Tests: `tests/unit/db-pool.test.js`, and end to end `tests/api/database-tls.test.js`: the app saves and reads a draft over real TLS,
and refuses a wrong certificate before it sends the password.
