# Telegram notices

The owner gets Telegram messages from the owner-updates plugin of the shared stack (`Shaked/ai`, tag `owner-updates-v0.2.1`).
Its `notify.py` builds and sends each message; this repo only decides when a workflow calls it.

- Plugin docs at the tag: [SKILL.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.1/plugins/owner-updates/skills/owner-updates/SKILL.md), [config.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.1/plugins/owner-updates/skills/owner-updates/references/config.md),
  [setup.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.1/plugins/owner-updates/skills/owner-updates/references/setup.md).
- Settings: the `telegram` section of [`.claude/stack.json`](../../.claude/stack.json).

| Workflow | Kinds sent |
|---|---|
| `notify-labels.yml` | `needs-you`: label `owner` (the reusable workflow of the tag) |
| `notify-label-kinds.yml` | `preview`: label `try-preview`; `needs-you`: label `cleanup-pr`. Owner labels only |
| `notify-dispatch.yml` | Started by hand, for one issue or pull request: `incident` or `status` (`handoff` is off in `telegram.kinds`). It uses the reusable workflow of `owner-updates-v0.2.2` and reads `TELEGRAM_NOTIFY_BOT_TOKEN` and `TELEGRAM_NOTIFY_CHAT_ID`. While they are not stored it prints `notify skipped: no Telegram secrets` |
| `smoke-deployed.yml` | `deploy` (production live and tested); `incident` (production smoke test failed) |
| `metrics-daily.yml` | `incident`: one per new metrics alert |
| `speed-metrics.yml` | `alert`: a stage over its limit |
| `cleanup-review-daily.yml`, `weekly-review.yml` | `status`: a review issue was opened |

Secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, nothing else. The one exception is `notify-dispatch.yml`, which reads the two `TELEGRAM_NOTIFY_*` names. Without them a send prints a skip line and the job stays green.
Deploy messages come from `scripts/deploy-message.mjs`, read from git: the entry's title and first bullet, and its screenshot when it names one.

Dry run (sends nothing): run notify.py with `NOTIFY_DRY_RUN=1` and `--config <a copy of .claude/stack.json with "transport": "direct">`.

Turn off: set `telegram.enabled` to `false` in `.claude/stack.json`, or one kind to `false` in `telegram.kinds`.
