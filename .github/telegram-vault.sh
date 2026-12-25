#!/usr/bin/env bash
# Source this file in the one step that sends a Telegram notice: `. .github/telegram-vault.sh`.
# It reads the bot token and the chat id from 1Password into that step only, masks them, and removes the
# 1Password token from the step. It reads only for main's own code: a push, a schedule or a hand-started
# run on main. Anywhere else it reads nothing, and notify.py then prints its skip line.
# A read that fails returns 1, so the step fails and the run is red.
# Needs op, jq and OP_SERVICE_ACCOUNT_TOKEN, the secret of the environment `vault-public` (docs/operations/secrets.md).
telegram_vault() {
  local bot chat
  case "${GITHUB_EVENT_NAME:-}@${GITHUB_REF:-}" in
    push@refs/heads/main | schedule@refs/heads/main | workflow_dispatch@refs/heads/main) ;;
    *) echo "vault not read: only a push, a schedule or a hand-started run on main"; return 0 ;;
  esac
  bot=$(.github/op-secret.sh TELEGRAM_NOTIFY_BOT_TOKEN) || return 1
  echo "::add-mask::$bot"
  chat=$(.github/op-secret.sh TELEGRAM_NOTIFY_CHAT_ID) || return 1
  echo "::add-mask::$chat"
  export TELEGRAM_BOT_TOKEN="$bot" TELEGRAM_CHAT_ID="$chat"
  echo "vault read"
}
if telegram_vault; then unset OP_SERVICE_ACCOUNT_TOKEN; else unset OP_SERVICE_ACCOUNT_TOKEN; return 1; fi
