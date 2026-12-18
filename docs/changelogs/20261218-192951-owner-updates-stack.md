# Owner updates come from the shared stack

- Telegram messages to the owner about production, labels, previews, metrics, speed and reviews now come from one shared sender, with the same chat and secrets.
- The production message takes its title and first line from the changelog entry that the deploy shipped.
- Dropped lines, approved by the owner: preview "What changed", cleanup "What it removes", the second status line and link previews.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/985

## Technical details
- `.github/workflows/notify-labels.yml` is the stack example (reusable workflow, `owner` label). `notify-label-kinds.yml` sends `try-preview` and `cleanup-pr` through `notify.py` from the pinned tag.
- `smoke-deployed.yml`, `metrics-daily.yml`, `speed-metrics.yml`, `cleanup-review-daily.yml` and `weekly-review.yml` run `notify.py` from a sparse checkout of the same tag. Speed alerts are written to `OWNER_UPDATE_FILE` first.
- `.claude/stack.json` `telegram` section is enabled with the seven kinds; `handoff` stays off. `docs/operations/telegram.md` is now a pointer.
- Tests move with the code: `tests/unit/deploy-message.test.js`; `tests/unit/notify-label-kinds-workflow.test.js` is new.
