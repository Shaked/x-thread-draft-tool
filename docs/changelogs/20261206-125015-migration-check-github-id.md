The database migration check now lets one approved line through, so accounts can exist without a GitHub id (for sign in with X).

- Allowed, as a whole line only: `alter table users alter column github_id drop not null;`. It deletes no data.
- Shaked approved exactly this line on 2026-12-06, for [#830 sign in with X](https://github.com/Shaked/x-thread-draft-tool/issues/830).
- Every other `drop`, `truncate` and `delete from` is still refused, in `tests/api/oauth-migration.test.js` and in CI.
- New test: the approved line passes; another column, another table, `drop default`, `drop column`, and the line with a second statement all fail.
