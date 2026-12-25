# Jev reads what each rule wants

- Jev now gets the description of a rule next to its question, so it knows what you wrote there, such as that an embedded explainer post counts.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Use: Write in a rule's description what counts as passing, then check a draft with Jev.
Screenshot: not needed, only what is sent to Jev changed

## Technical details

Implements docs/plans/rule-check-judges.md Task 2. `server/judge/jev.js` adds "What the rule wants: <description>" to the question that asks whether a post passes; the second question, whether the rule applies, is unchanged. Scores on our 24 examples before, on main: 22 right, 0 wrong, 2 with no clear answer (run 51769632419). The score after is in the Handoff, because the key is usable only on main.
