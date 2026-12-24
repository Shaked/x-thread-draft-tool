# The API can ask for a quick yes or no check of a draft

- With the Writing rules switch on, you or an AI app can ask Jev, an outside service, if a post follows your writing rules. It says yes, no or unsure.
- The switch is still off, and the check needs a key that is not set yet.
- Text is sent only when someone asks, and never from a locked draft. The privacy page says so.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1061
Screenshot: img/20261224-122853-writing-rules-judge.png

## Technical details

Implements #1053 Task 4.1: `server/judge/`, `POST /drafts/:id/rule-check/judge`, and `judge: true` on `POST /writing-rules/check` and `POST /writing-rules/test`. Migration `029_judge_calls.sql` holds the daily counts. The workflow "Judge examples" scores the default questions in English and Hebrew once the key exists.
