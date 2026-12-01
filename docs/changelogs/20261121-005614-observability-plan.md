# Plan for metrics in the admin panel

- A new plan, docs only, for showing metrics such as response times in the admin panel.
- The app will keep its own hourly latency numbers, since Vercel and Neon give almost nothing for free on the current plans.
- It plans admin routes, two admin tools, a metrics page and three Telegram alerts.
- Seven build tasks are written and held until the owner has discussed the plan.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/339

## Technical details

- New plan `docs/plans/observability.md` (#331): what Vercel and Neon give us for free (checked: almost nothing on Hobby and Neon Free), and how the app will keep its own hourly latency histograms in Neon for p50 to p99.9.
- Admin surfaces planned: `GET /api/admin/metrics`, `GET /api/admin/metrics/series`, tools `admin_metrics` and `admin_metrics_series`, page `/admin/metrics`; three Telegram alerts.
- Build tasks O1 to O7 are issues #332 to #338, labelled `held` until the owner has discussed the plan.
