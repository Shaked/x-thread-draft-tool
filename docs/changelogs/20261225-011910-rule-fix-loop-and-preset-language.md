# AI apps keep fixing a draft until your rules pass

- After a rule check, an AI app now fixes the draft and checks again, until every rule passes or it reaches the limit of the preset.
- A preset has two new settings: its language, and how many times an AI app may fix. None means it only reports.
- With a preset in Hebrew or English, the AI app writes and fixes in that language, and gets its instructions in that language only.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1091
Use: Open Settings, Writing rules, open a preset and set Language and Fixes by an AI app. Then ask your AI app to check a draft.
Screens: /settings/rules/preset

## Technical details

Implements docs/plans/rule-fix-loop.md Task 1 and Task 2. A preset keeps `language` and `fix_attempts` in the `@presets` row (no migration); `PATCH /writing-rules` and `edit_writing_rules` take them in `presets.save`, and `src/components/WritingRulePreset.jsx` has a field for each. A check answers `fix_attempts` and `language`. `check_writing_rules` takes `attempt` and answers `next` (`answer`, `fix`, `report`, `done`) and `fixes_left`; the description of `attempt` says to follow `next` without asking, and the text opens with the step. The server keeps no count of fixes.

New: `npm run eval:rules` (`tests/eval/rule-loop/`), which gives a real model one user message and the real MCP endpoint and grades the tool calls. With the text as it was, Haiku passed 6 of 12 cases (it reported and asked, in every case that needed a fix). With this change, tool results only: Sonnet 12 of 12, Haiku 50 of 60 over five runs of every case; Haiku with the skill text 12 of 12. Claude models only; Grok and ChatGPT are not measured.

Sizes: the list of the four rules tools grew from 6,756 to 7,373 characters. The next-step text of a first check with findings is 443 characters for an English preset and 604 for a Hebrew one, and 1,047 with no language (both). Discovery with the four tools listed is unchanged: the tool descriptions are the same. The skill text lost three short phrases elsewhere to stay under 8,192 bytes (8,183).
