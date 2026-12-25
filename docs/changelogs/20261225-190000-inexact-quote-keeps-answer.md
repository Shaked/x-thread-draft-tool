# A rule check no longer drops an AI app's answers over one shortened quote

- When an AI app answers your rules, it quotes the words of the post that break a rule. A quote shortened with "..." used to send the whole set of answers back.
- Now the answers are kept. The part of the quote that is in the post is saved, and a quote that is not in the post is left out.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Use: Nothing to do. A check by your AI app should need fewer tries.
Screenshot: not needed, no page changes; only how a rule check takes an AI app's answers

## Technical details

Implements docs/plans/rule-check-judges.md Task 6. Seen in Grok's own log of 2026-12-25: `check_writing_rules` with evidence that had "..." got 400 and a second call followed 8 seconds later. `POST /drafts/:id/rule-check/verdicts` now stores the longest piece of the evidence that is in the post, or an empty quote (`quotedIn`); it never stores words that are not in the post, as before. The MCP schema of `evidence` now says to copy the words. Not tried in a real AI app.
