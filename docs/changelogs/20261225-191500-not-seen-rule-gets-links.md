# An AI app now gets the picture links again for a rule it could not check before

- If your AI app could not open a draft's pictures in an earlier check, the next check now gives it the links again.
- The app is told to open them first and to answer the rule itself, instead of asking you to look.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1111
Use: Ask your AI app to check a draft whose picture rule was reported as not seen.
Screenshot: not needed, no page changes; only what a rule check gives an AI app

## Technical details

Implements docs/plans/rule-check-judges.md Task 7. Seen in production on 2026-12-25 after PR 1108: a draft whose picture rule was stored as `not_seen` got `questions: []`, no `attached` and `next: report`. `shortCheck` in `server/mcp/rules-tools.js` now passes `attached` on also when a rule is in `not_seen`, each `not_seen` item has `rule_version`, `scope` and `question`, and the text says to open the links and answer, or to tell the user when they still do not open. `next` stays `report`. Not tried in a real AI app.
