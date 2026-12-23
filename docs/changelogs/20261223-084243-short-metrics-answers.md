# The admin metrics tools answer in fewer tokens

- When an admin asks an AI app for request metrics, the answer leaves out zeros and empty fields, so it is much shorter.
- In a test the table answer was about 74% shorter, and a 7-day hourly history about 93% shorter. The numbers are the same.

Use: As an admin, ask an AI app which tools were used most this week.
Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1049
Screenshot: not needed, nothing on screen changed

## Technical details

- `server/mcp/short-metrics.js` shapes the answers of `admin_metrics` and `admin_metrics_series` (#1045, Task 3).
- The REST answers and the Metrics page do not change. Times are rounded to 0.1 ms.
