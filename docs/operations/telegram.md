# Telegram notices

The owner gets Telegram messages from the owner-updates plugin of the shared stack (`Shaked/ai`, tag `owner-updates-v0.2.1`).
Its `notify.py` builds and sends each message; this repo only decides when a workflow calls it.

- Plugin docs at the tag: [SKILL.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.1/plugins/owner-updates/skills/owner-updates/SKILL.md), [config.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.1/plugins/owner-updates/skills/owner-updates/references/config.md),
  [setup.md](https://github.com/Shaked/ai/blob/owner-updates-v0.2.1/plugins/owner-updates/skills/owner-updates/references/setup.md).
- Settings: the `telegram` section of [`.claude/stack.json`](../../.claude/stack.json).

| Workflow | Kinds sent |
|---|---|
| `notify-labels.yml` | Sends nothing itself. For the label `owner` it starts `notify-dispatch.yml` on `main` with the kind `needs-you` (the reusable workflow of `Shaked/ai`, pinned by commit, release `owner-updates-v0.3.1`) |
| `notify-dispatch.yml` | Started by `notify-labels.yml` or by hand, for one issue or pull request: `needs-you`, `incident` or `status` (`handoff` is off in `telegram.kinds`) |
| `notify-label-kinds.yml` | Sends nothing itself. For the owner's label `try-preview` or `cleanup-pr` on a pull request it starts `notify-kinds-dispatch.yml` on `main` |
| `notify-kinds-dispatch.yml` | `preview`: label `try-preview`; `needs-you`: label `cleanup-pr`. It checks again that the pull request is open, carries the label, and that the owner added it |
| `smoke-deployed.yml` | Sends nothing itself. After a production smoke test its last step starts `deploy-notice.yml` on `main` with its run id |
| `deploy-notice.yml` | `deploy` (production live and tested); `incident` (production smoke test failed). It reads the smoke run's result from GitHub |
| `metrics-daily.yml` | `incident`: one per new metrics alert |
| `speed-metrics.yml` | `alert`: a stage over its limit. The run that the smoke test starts only starts the workflow again on `main`, which measures and sends |
| `cleanup-review-daily.yml`, `weekly-review.yml` | `status`: a review issue was opened (the job `notify`, on `main` only) |

## Where the two values come from

1Password only: the items `TELEGRAM_NOTIFY_BOT_TOKEN` and `TELEGRAM_NOTIFY_CHAT_ID` of the vault `public-repos`
([secrets.md](secrets.md)). No workflow reads a Telegram secret from GitHub. A job that sends has the environment `vault-public`, and its
send step sources `.github/telegram-vault.sh`, which reads the two values into that step only.

The vault is read only by `main`'s own code: on a push, a schedule or a hand-started run on `main`. A pull request,
an issue, a deployment and another run's end never read it. A workflow that starts on one of those holds no secret:
it starts a workflow on `main` and passes a number or a fixed name (the pull request number, the label, its run id, a
commit sha). `main` trusts none of it: it accepts only that shape, and reads the rest from GitHub itself.

What a run prints: `vault read` and then `notify sent`. `vault not read: ...` means the run was not `main`'s own; the
send then prints a skip line. A read that fails makes the step red.

Deploy messages come from `scripts/deploy-message.mjs`, read from git: the entry's title and first bullet, and its screenshot when it names one.

Dry run (sends nothing): run notify.py with `NOTIFY_DRY_RUN=1` and `--config <a copy of .claude/stack.json with "transport": "direct">`.

Turn off: set `telegram.enabled` to `false` in `.claude/stack.json`, or one kind to `false` in `telegram.kinds`.
