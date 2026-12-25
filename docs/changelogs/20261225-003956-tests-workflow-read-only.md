# Tests only read the code

- The automatic tests can no longer change the code, only read it.
- A Telegram update for one task can now be started by hand.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1089

## Technical details

- `.github/workflows/tests.yml` sets `permissions: contents: read` for every job, and no checkout keeps its credentials.
- New `.github/workflows/notify-dispatch.yml` calls the shared owner-updates workflow at `owner-updates-v0.2.2`.
- It reads `TELEGRAM_NOTIFY_BOT_TOKEN` and `TELEGRAM_NOTIFY_CHAT_ID`, which are not stored yet.
- Until then `incident` and `status` print `notify skipped: no Telegram secrets`. `handoff` is off in `telegram.kinds`.
- New `.github/labels.json` with the label `owner`. Nothing reads it yet.
