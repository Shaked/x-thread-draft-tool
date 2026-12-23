# Owner updates come from the shared stack

- Owner messages for deploys, previews, labels, metrics and speed alerts now come from the shared stack plugin, with the same chat and secrets.
- The app's own message scripts and their tests are gone; the production message is built from the changelog and git.
- Dropped lines, owner-approved: preview "What changed", cleanup "What it removes", the status second line, and link previews.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/985

## Technical details
- Production messages are built by `scripts/deploy-message.mjs`; the plugin is pinned at tag `owner-updates-v0.2.0`.
- `.github/workflows/notify-labels.yml` is the stack example (reusable workflow, `owner` label). `notify-label-kinds.yml` sends `try-preview` and `cleanup-pr` through `notify.py` from the pinned tag.
- `smoke-deployed.yml`, `metrics-daily.yml`, `speed-metrics.yml`, `cleanup-review-daily.yml` and `weekly-review.yml` run `notify.py` from a sparse checkout of the same tag. Speed alerts are written to `OWNER_UPDATE_FILE` first.
- `.claude/stack.json` `telegram` section is enabled with the seven kinds; `handoff` stays off. `docs/operations/telegram.md` is now a pointer.
- Tests move with the code: `tests/unit/deploy-message.test.js`; `tests/unit/notify-label-kinds-workflow.test.js` is new.
