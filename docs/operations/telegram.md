# Telegram notices

The owner gets Telegram messages from the owner-updates plugin of the shared stack (`Shaked/ai`, tag `owner-updates-v0.2.0`).
Its `notify.py` builds and sends every message. This repo only decides when a workflow calls it.

- Plugin docs at the tag: [SKILL.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.0/plugins/owner-updates/skills/owner-updates/SKILL.md),
  [config.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.0/plugins/owner-updates/skills/owner-updates/references/config.md),
  [setup.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.0/plugins/owner-updates/skills/owner-updates/references/setup.md).
- Settings: the `telegram` section of [`.claude/stack.json`](../../.claude/stack.json).

| Workflow | Kinds sent |
|---|---|
| `notify-labels.yml` | `needs-you`: label `owner` (the reusable workflow of the tag) |
| `notify-label-kinds.yml` | `preview`: label `try-preview`; `needs-you`: label `cleanup-pr`. Owner labels only |
| `smoke-deployed.yml` | `deploy` (production live and tested); `incident` (production smoke test failed) |
| `metrics-daily.yml` | `incident`: one per new metrics alert |
| `speed-metrics.yml` | `alert`: a stage over its limit |
| `cleanup-review-daily.yml`, `weekly-review.yml` | `status`: a review issue was opened |

Secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, nothing else. Without them a send prints a skip line and the job stays green.
Deploy messages are built by `scripts/deploy-message.mjs` from git: the title and the first bullet of the changelog entry, and the screenshot when the entry names one.

Dry run (sends nothing):
`NOTIFY_DRY_RUN=1 python3 -I .owner-updates/plugins/owner-updates/skills/owner-updates/scripts/notify.py --kind deploy --message <file.json> --item 1`

Turn off: set `telegram.enabled` to `false` in `.claude/stack.json` (nothing is sent), or one kind to `false` in `telegram.kinds`.
