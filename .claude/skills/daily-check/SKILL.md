---
name: daily-check
description: What the daily o11y and maintenance run reads and may merge in this repository. Use it in a daily check, together with the shared skill of Shaked/shared-board, and when a service, a connector or a plan of this repository changes.
---
# Daily check

Read after [the shared daily check](https://github.com/Shaked/shared-board/blob/main/docs/daily-check.md). It has the rules, the
steps and the report. This skill says only what a run reads here. How to read each source is in
[`observability.md`](../../../docs/operations/observability.md).

## Check

| Service | What to read | Where |
|---|---|---|
| Browser errors | Issues that are new, came back or are the most frequent | Sentry, organization `shakeds`, project `x-thread-draft-tool` |
| Server errors | Runtime errors, and whether each came from production or a preview | Vercel, team `team_XZuLIpA3Z8i7cuKg0U7zoug8`, project `x-thread-draft-tool` |
| Deployments | Failed ones, and the count of the day | Vercel, the same project |
| Database | Compute, storage, incidents. Numbers of the project only, never a row | Neon, project `winter-recipe-73479043` |
| Speed, CI and requests | The summary of 24 hours | `admin_metrics_summary` of the app's own connector |
| Slow merges | Stages over their limit in the last 48 hours (a merge can take 15 hours to show up) | `admin_metrics_events` of the same connector, with `source` `speed`, `status` `over`, `since` 48 hours ago and `limit` 100 |
| Visits | A change that stands out | PostHog, project 839376 |
| AI app calls | Failures, and a tool whose tokens stand out | PostHog, the same project, `$mcp_tool_call` |

To fix a Sentry issue, follow the skill `sentry-triage`.

## Slow merges

- A finding is the same stage over its limit in two or more merges. The summary does not show it: it judges only the total.
- Count only merges after the last merged fix for that stage: the 48 hours still show the slow ones before it.
- One merge alone is not a finding. Say it in one line.
- First read the steps of the slowest job. A checkout, download or set-up step that stalled in one merge is the network,
  not slow tests, and that merge does not count. The same step slow in two or more merges is a finding.
- A finding gets a fix of the cause, with the diagnosis in the pull request. Never raise a limit, skip a test or change the
  measurement. After two fixes for one cause, report the diagnosis instead.
- Never open an issue for it. The stages and limits are in [`speed.md`](../../../docs/plans/speed.md#1-definitions).

## Limits

- Vercel Hobby: 100 deployments a day, and log lines for 1 hour.
- Neon free plan: 100 CU-hours of compute a month, and 1 GB of storage.

## Normal here

- Vercel's list of runtime errors mixes production and previews. Check one line before you call it production.
- Route latency and billing numbers are not on this Vercel plan. Do not report that again.
- Server errors do not reach Sentry. Read them in Vercel.
- Dead code is the job of the weekly cleanup task, not of a daily run.

## Merging

Shaked's decision for the daily run:

- Pull requests of Dependabot follow the
  [shared default](https://github.com/Shaked/shared-board/blob/main/docs/daily-check.md#merging): green checks, then merge
  without asking and without an AI review. `merge-dependabot.yml` merges the package updates by itself.
- The check "Codex review" stays red on them, because Codex does not start by itself for a bot. It is an AI review, not a
  test, and it is optional here, so this one check does not block them while it says that Codex has not reviewed the
  commit. A finding of Codex does.
- A run also merges a pull request that it opened itself, after all its checks are green and the separate review that
  `AGENTS.md` asks for has passed at the current head commit.
- A merge here deploys to production, so then check the live app as `observability.md` says.
- Every other pull request waits for Shaked: of the weekly AI cleanup task, of other threads, of earlier runs and of
  anyone else.
- A run never changes this section.

## Change this skill

Change it in the pull request that adds or removes a host, a database, an error tracker, an analytics source or a
plan. Never add a date of a run, a finding or a count.
