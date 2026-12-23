# See how many tokens AI apps spend on each tool

- The admin Metrics page has a new section, AI app tokens: for each tool and each AI app, the tokens written and read per call, the most first.
- Only the numbers are kept, never the text of a draft. They are estimates, made to compare tools.
- Counting starts with this version, so older days show nothing there.

Use: Open Admin, then Metrics, and scroll to AI app tokens.
Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1046
Screenshot: ![The AI app tokens section with sample numbers](./img/20261223-081723-mcp-token-tracking.png)

## Technical details

- Migration 027 adds `n_sized`, `sum_in_tokens` and `sum_out_tokens` to `metrics_hourly` and `metrics_daily` (#1045, Task 1).
- `server/mcp/token-estimate.js` estimates tokens from the text; it was within 3% on average of o200k_base on 21 samples.
- `GET /api/admin/metrics` and `admin_metrics` return `tokens: { calls, in, out }` in each row.
