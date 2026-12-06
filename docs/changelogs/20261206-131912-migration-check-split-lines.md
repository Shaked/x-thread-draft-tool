# Database safety check now reads whole statements

- The database safety check now also refuses a dangerous change written over two lines, the same way the unit test already did.
- Nothing else changes: the one approved change (users.github_id, no longer required) still passes, and no other change is let through.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/833

## Technical details

- `.github/workflows/tests.yml`, step "Lint database migrations": each file is read as one text (allowed whole lines removed, then the lines joined with spaces), like `tests/api/oauth-migration.test.js`. Unicode spaces that JavaScript `\s` matches become spaces first, and the check runs under `LC_ALL=C`. The grep runs on a file, not a pipe. No pattern, expect or limit changed. Issue #833.
