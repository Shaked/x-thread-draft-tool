# The preview site's image test can see its picture

- The automatic image test on the preview site could upload a picture but was not allowed to view it. Now it can.
- The one-time step that removed the preview site's old key is gone.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1092
Screenshot: not needed, no screen changes

## Technical details

`GET /api/images/:uid/:draft/:file` came with private images (2026-12-19) without `ci: true`, so the router answered the CI
identity 401 before the owner check. The route now has the mark. The owner check is unchanged: the `ci-smoke` user gets
its own files and a 404 for any other. The step "Remove Preview's bad draft key" ran once on 2026-12-25 (run 51758464982)
and is removed from `.github/workflows/sync-secrets.yml`.
