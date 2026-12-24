# The API can ask for a quick yes or no check of a draft

- With the Writing rules switch on, a person or an AI app can ask an outside service, Jev by TypeSafe, whether a post or a thread follows the writing rules. The answer is yes, no or unsure, with how likely it is. The switch is still off, and the check needs a key that is not set yet.
- Text is sent only when someone asks, and never from a locked draft. The privacy page says so. There is a daily limit.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1060
Screenshot: not needed, only text on the privacy page changed

## Technical details

Implements #1053 Task 4.1: `server/judge/`, `POST /drafts/:id/rule-check/judge`, and `judge: true` on `POST /writing-rules/check` and `POST /writing-rules/test`. Migration `029_judge_calls.sql` holds the daily counts. The workflow "Judge examples" scores the default questions in English and Hebrew once the key exists.
