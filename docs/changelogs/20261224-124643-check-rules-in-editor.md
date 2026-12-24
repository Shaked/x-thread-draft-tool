# Check a draft against your writing rules

- With the Writing rules switch on, "Check rules" in the editor lists what breaks your rules, post by post. Tap one to go to the words.
- A locked draft is checked in your browser, and its text is not sent. The switch is still off.

Use: Open a draft and tap Check rules, next to Lock this draft.
Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1062

## Technical details

Implements #1053 Task 7: `src/components/RuleCheck.jsx` and `RuleCheckPanel.jsx`, on `GET /drafts/:id/rule-check`. Its "Judge" button shows only when the server can ask Jev (Task 4.1). Also here: smaller fixes to the rule form from the review of #1060.
Screenshot: ![The rule check of a draft, at 390 px](img/20261224-124643-check-rules-in-editor.png)
