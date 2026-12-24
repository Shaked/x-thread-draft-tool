# A rule check tells the AI app to fix, and sends back less

- After a check, an AI app is now told to fix what failed without asking you (unless you asked only for a report), to check again once, and to report in at most three lines.
- The check names only what needs work. What passed is a count, and a failed answer comes with its question, so the app does not read the rules a second time.
- When Jev was unsure about some posts only, the app is asked about those posts and not the whole thread, until the draft changes.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1083
Use: Ask your AI app to check a draft against your writing rules. It should fix what failed and tell you in a few lines what it changed.
Screenshot: not needed, only what AI apps get changed

## Technical details

Implements #1053 Task 11. `check_writing_rules` (`server/mcp/rules-tools.js`): `answers` and probabilities are gone; `failed`, `passed`, `judged_by`, and `unsure_posts` on a question take their place. REST and the web panel are unchanged. Measured on an 11-post Hebrew draft with 14 question rules and a stand-in Jev: a check that Jev answered went from 6,679 to 5,566 characters; a first check with no answers went from 4,499 to 4,878, because the next-step text is longer. The skill text says to fix without asking and to check once more, and got shorter in three other lines to stay under 8,192 bytes. Not tried in a real AI app.
