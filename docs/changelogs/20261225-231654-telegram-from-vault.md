# Telegram notices take their keys from 1Password

- Telegram notices now take the bot key and the chat from 1Password each time they send, and only from the main branch.
- A notice that a label, a pull request or a deployment starts is sent by the main branch, after it checks the facts itself.
- The notice for the label that asks for Shaked works again: two of its keys were missing.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1135

## Technical details

- `.github/telegram-vault.sh` reads `TELEGRAM_NOTIFY_BOT_TOKEN` and `TELEGRAM_NOTIFY_CHAT_ID` from the vault `public-repos`, in jobs with the environment `vault-public`.
- New workflows: `notify-kinds-dispatch.yml` and `deploy-notice.yml`. `notify-label-kinds.yml`, the last step of `smoke-deployed.yml` and the `workflow_run` job of `speed-metrics.yml` only start a run on `main`.
- `notify-labels.yml` and `notify-dispatch.yml` call the shared workflows of Shaked/ai at owner-updates 0.3.1, pinned by commit.
- The GitHub secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are no longer read. They are deleted after the real notices are proven.
