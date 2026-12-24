# The API can check a draft against writing rules

- With the Writing rules switch on, the API can check a draft or loose text, and test a rule on its own examples. The switch is still off.
- An AI app can answer the questions that the app cannot measure, and quote the words that need work. Answers are deleted when the draft is locked.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1059
Screenshot: not needed, nothing on screen changed

## Technical details

Implements #1053 Task 4: `server/routes/rule-check.js` with `GET /drafts/:id/rule-check`, `POST /drafts/:id/rule-check/verdicts`, `POST /writing-rules/check` and `POST /writing-rules/test`. The version of a default rule is never used again after a reset.
