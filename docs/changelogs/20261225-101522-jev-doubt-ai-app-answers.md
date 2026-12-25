# An AI app settles what Jev did not pass

- When Jev does not pass a rule, your AI app now judges that rule itself and says where and why, before it rewrites anything.
- An answer that comes with reasons decides over Jev, which gives none and reads only text. The app tells you when it passed a rule that Jev did not.
- The decision trees of a rule check are on a whiteboard, linked from the README.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1098
Use: Ask your AI app to check a draft with Jev. For a rule Jev does not pass it should answer the rule itself, then fix or tell you why it passes.
Screenshot: not needed, no page file changes; the Check rules dialog only greys out a Jev answer that is not counted

## Technical details

Implements docs/plans/rule-check-judges.md Task 1. Seen on the iPhone 27.3.1 draft: Jev failed a thread rule, `check_writing_rules` said `next: fix` with no post and no reason, and Grok could only pass the doubt on. `deciding` (`src/utils/writingRules/check.js`) picks the answers that decide a question; `stateOf` (the panel) and `shortCheck` (`server/mcp/rules-tools.js`) use it. A fail of Jev alone is an open question with `jev: "fail"` and `fail_posts`; `passed_over_jev` counts rules the app passed over it. Stored answers are unchanged; the REST check adds `overruled: true` on such an answer of Jev, which the panel shows as "not counted". Not tried in a real AI app.
