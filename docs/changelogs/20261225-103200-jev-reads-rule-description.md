# Jev reads what each rule wants

- Jev now gets the description of a rule next to its question, so it knows what you wrote there, such as that an embedded explainer post counts.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1099
Use: Write in a rule's description what counts as passing, then check a draft with Jev.

## Technical details

Implements docs/plans/rule-check-judges.md Task 2. `server/judge/jev.js` adds "What the rule wants: <description>" to the question that asks whether a post passes; the second question, whether the rule applies, is unchanged. Scores on our 24 examples before, on main: 22 right, 0 wrong, 2 with no clear answer (run 51769632419). The score after is in the Handoff, because the key is usable only on main. The panel, the API description and the docs now say that the descriptions are sent too.

Screenshot: ![Check rules says what Jev gets, at 390 px](img/20261225-103200-jev-reads-rule-description.png)
