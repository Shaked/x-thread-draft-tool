# Accounts can now exist without a GitHub sign-in, ready for sign in with X

- The database safety check now lets through one change that Shaked approved on 2026-12-06: an account no longer needs a GitHub id.
- That change deletes nothing. Every other change that could delete data is still refused.
- Nothing changes for people yet. Sign in with X uses this in a later change.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/832

## Technical details

- `tests/api/oauth-migration.test.js`: `ALLOWED_LINES` holds one whole-line pattern, `alter table users alter column github_id drop not null;`. `destructiveMatches(sql)` drops allowed whole lines, then runs every `DESTRUCTIVE` pattern on the rest. Issue #830.
- `.github/workflows/tests.yml`, step "Lint database migrations": the same whole line is removed with `grep -aviE` (`-a` so a NUL byte cannot hide the rest of the file) before the same patterns run.
- New test: the approved line passes (also in capitals with extra spaces). Another column, another table, `drop default`, `drop column`, a second statement on the same or the next line, and the statement split over two lines all fail.
