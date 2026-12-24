# Groundwork for your own writing rules

- The admin page has a new switch, Writing rules. It is off, and turning it on shows nothing yet.

Area: Drafts
Screens: /admin/flags
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1055

## Technical details

Implements #1053 Task 1: flag `writing_rules`, migration `028_writing_rules.sql` (tables `writing_rules` and `draft_rule_verdicts`), sealed fields `ruleBody` and `ruleVerdict`, the rule format with its limits, and the seven default rules in `src/utils/writingRules/`.
