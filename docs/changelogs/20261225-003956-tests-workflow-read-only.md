# The Tests workflow only reads the code, and Telegram can be sent by hand

- `.github/workflows/tests.yml` sets `permissions: contents: read` for every job, and no checkout keeps its credentials.
- New `.github/workflows/notify-dispatch.yml`: one handoff, incident or status message for an issue or a pull request, started by hand, through the shared owner-updates workflow. It reads `TELEGRAM_NOTIFY_BOT_TOKEN` and `TELEGRAM_NOTIFY_CHAT_ID`, and skips cleanly while they are not stored.
- New `.github/labels.json` with the label `owner`, as the shared defaults ask.

Area: ci
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1089
