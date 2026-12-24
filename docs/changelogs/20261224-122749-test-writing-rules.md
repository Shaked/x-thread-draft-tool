# Test your writing rules, and keep a half-written one

- "Test rules" runs your rules on their own examples and shows which they got wrong. Rules that an AI checks are not tested yet.
- If you leave a rule without saving, your text is there when you open it again, until you close or reload the app. The switch is still off.

Use: Open Writing rules in the menu, then tap Test rules.
Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1060

## Technical details

Implements #1053 Task 6, second part: `writingRulesApi.test` (20 rules in one request) and `testOf` / `testSummary` in `src/utils/writingRules/form.js`; unsaved forms stay in memory (`src/utils/writingRules/unsaved.js`) until the page is loaded again.
Screenshot: ![Test results on the writing rules page, at 390 px](img/20261224-122749-test-writing-rules.png)
