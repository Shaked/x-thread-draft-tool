# A rule about a picture nobody could see is no longer passed

- When an AI app or Jev cannot open a picture or a quoted post, a rule about it is now reported as not checked, not as passed.
- Your AI app names those rules and asks you to look at them yourself. The Check rules dialog shows "Could not see it".
- An answer from an AI app that can see the picture settles the rule as before.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1101
Use: Ask an AI app that cannot open your pictures to check a draft with a picture. It should name the picture rules and ask you to look.
Screenshot: not needed, no page file changes; the Check rules dialog only gets a new badge text, "Could not see it"

## Technical details

Implements docs/plans/rule-check-judges.md Task 3. Seen on the iPhone 27.3.1 draft: Grok could not open the private image files and answered `not_applicable`, which closed the picture rules as passed. A verdict takes `unseen: true` with `not_applicable` (`server/routes/rule-check.js`, 400 when the rule's posts have no image or quoted post); an answer of Jev that skipped such a post is shown with `unseen: true`, and the AI app is asked. `stateOf` (`src/utils/writingRules/check.js`) gives `unseen` while only such answers are current. Once an app could not see it either, `check_writing_rules` lists the rule in `not_seen`, keeps them out of `passed`, says `next: report` when nothing else is left, and tells the app in the preset's language to send `unseen` and to tell the user. Stored answers of before are unchanged. Not tried in a real AI app; an app with a saved tool list does not see the new `unseen` field until the connector is added again, and an app that sends `not_applicable` without `unseen` still closes the rule.
