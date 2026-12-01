# Daily check starts a cleanup review

- A workflow was added that runs each day at 04:17 UTC.
- It opens one Cleanup review issue when a commit changed files outside the changelog folder and no earlier cleanup issue is open.
- Manual runs print only by default, and the marker tag moves after the issue exists.
- A later change made the cleanup review on demand only.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/262

## Technical details

- Daily cleanup review, step 1 (#256, C1): a scheduled workflow (04:17 UTC) that does nothing when no commit changed outside docs/changelogs/, and otherwise opens one `Cleanup review <date>` issue.
- The decision logic is in `scripts/cleanup-review-check.mjs` and is unit-tested without GitHub.
- Manual runs default to `dry_run: true` (print only). The tag `cleanup-review-last` moves only after the issue exists.
