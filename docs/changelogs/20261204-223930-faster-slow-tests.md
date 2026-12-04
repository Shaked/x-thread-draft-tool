# The OAuth migration test runs in about half the time

- The unit test run is less likely to go over its time limit on a slow runner.
- No test was removed, skipped or weakened, and no limit changed.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

`tests/api/helpers/global-setup.js` also writes an empty, initialised PGlite data dir (`pglite-empty-<version>.tar`), built from the same instance as the migrated snapshot. `tests/api/oauth-migration.test.js` loads it instead of running `new PGlite()` (initdb, 1.6 to 2.4 s). Its migration checks still run on a fresh database. Measured with `npx vitest run <file>`, two runs each: 2.81 s median before, 1.27 s median after. `encrypt-drafts-modes` did not reach 30% (see the PR body, Task 1 of #816).
