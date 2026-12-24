# The rule check's top line covers every answer

- The box at the top of Check rules now counts the questions for an AI too: it is green only when no rule and no question has a problem or is still open.
- Posts that share an answer are one row with a button for each post, not one row per post.
- Questions that need a look come first, and Hebrew rule names line up with the rest of the panel.

Use: Open a draft, tap Check rules, then Judge, and read the box at the top.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1079

## Technical details

Implements #1053 Task 7 (a fix to its panel). Reported by Shaked on 2026-12-24 with a screenshot: the box said "The app found no problems." above a question that Jev failed and one it was not sure about. `outcomeOf` in `src/utils/writingRules/check.js` read only the app's own rules; `summaryOf` replaces it and reads the questions too (`stateOf` gives where one question stands). The element around the box has `data-outcome`: `problems`, `open` or `clear`. An answer that failed or is not sure about the whole thread now has a row, "The whole thread". Rule names and row texts are in inline `bdi` elements instead of `dir="auto"`, which had put a Hebrew name at the other edge. The line about a locked draft moved into the box. Once a current answer passed a question, another judge's out-of-date or incomplete answer to it is not shown. Tests: `tests/unit/ruleCheckWords.test.js`, `tests/unit/RuleCheck.test.jsx`. Pictures: `docs/screenshots/ui-rule-check-panel/`.
Screenshot: ![The rule check after Jev answered, at 390 px](img/20261224-193711-rule-check-summary.png)
