# App problems get fixed without a report

- Several times a day Claude looks for new problems in the app, fixes the real ones and puts the fix live.
- Shaked hears only about a problem that needs a decision.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1050

## Technical details

New skill `.claude/skills/sentry-triage/SKILL.md`, started by a scheduled Claude task. It reads Sentry through the connector, because webhooks and GitHub issues from Sentry need a paid plan.
