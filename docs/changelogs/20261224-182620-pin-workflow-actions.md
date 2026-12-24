# Checks run pinned versions of their tools

- The checks that run on every change now use fixed versions of their outside tools, so a changed tool cannot slip in.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1074

## Technical details

Applies the shared default `workflow-safety` of Shaked/shared-board. Every action from outside the account in
`.github/workflows` is pinned to the full commit id its tag pointed to on 2026-12-24, with the tag in a comment.
The checkouts in `data-migrate.yml` and `supabase-backup.yml` set `persist-credentials: false`.

Left as it is: `tests.yml` keeps the checkout credentials, because it runs `git fetch` after the checkout, and it sets
no `permissions` at the top.
