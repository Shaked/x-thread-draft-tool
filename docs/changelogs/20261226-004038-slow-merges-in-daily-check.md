# Slow merges go to the daily check, not to an issue

- A merge that is slower than its limit no longer opens an issue or sends a Telegram message.
- The daily check reads the slow merges, finds the cause and fixes it.
- One slow merge alone, or a stalled download, no longer counts as slow tests.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1145
Screenshot: not needed, only workflows and docs change

## Technical details

`speed-metrics.yml` runs only by hand and has no write permission. `--merge`, the gate issue and its state are removed from `scripts/speed-metrics.mjs`. `metrics-daily.yml` already stores each merge's stages with `ok` or `over`. The limits and the measurement are the same. The daily check has a new row and rules, "Slow merges".
