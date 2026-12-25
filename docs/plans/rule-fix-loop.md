# Rule checks that an AI app follows to the end

Shaked, 2026-12-25: after a rule check Grok listed the problems and asked whether to fix them. It should go on and fix until the draft passes, up to a limit that is a setting. Hebrew and English. The language is a setting of the preset that the AI app or the user sets, not the builders. And there should be a way to evaluate this.

## What was measured first

`npm run eval:rules` (Task 2) gives a real model one user message and the real MCP endpoint. With the text as it was (fix, check again once, said only in the tool result), Haiku passed 6 of 12 cases: in every case where something had to be fixed it reported and asked, as Grok did. Three things changed that, in this order of effect:

1. The definition of `check_writing_rules` says to follow `next` without asking, in the description of its `attempt` argument. A model trusts the definition of a tool more than text inside a result. The sentence is not in the tool's own description, because there it lowered the discovery score of normal phrases (`tests/eval/discovery/rules.mjs`); in the argument the scores are what they were.
2. The result has `next` in one word: `answer`, `fix`, `report` or `done`.
3. The text of the result opens with the step ("Next: fix, without asking.").

After them, with tool results only, Sonnet passed 12 of 12 on each of three runs and Haiku 50 of 60 over five runs of every case (21 of 24, then 29 of 36); Haiku with the skill text passed 12 of 12. After `next: answer` was added (open questions alone use no fix), Haiku passed 12 of 12 on one run, and 5 of 6 on three more runs of the question case. Haiku does not answer the same way twice: in its misses it still reported and asked, most often on the question rule and on the rules that cannot pass. The grading of the limit case counts the rounds that happened (a check after a write), not the number the model sends. These are Claude models through Claude Code. Grok and ChatGPT are not measured: no key for them is in this repository.

## Tasks

- [x] Task 1. The loop and the preset settings. A preset keeps `language` (a tag such as `he`) and `fix_attempts` (0 to 10, 3 when not set; 0 only reports), through `PATCH /writing-rules`, `edit_writing_rules` and the preset page. A check answers `language` and `fix_attempts`; `check_writing_rules` takes `attempt`, the count of fixes so far, and answers `next` and `fixes_left`. The next-step text comes only in the language of the preset when that is Hebrew or English. The skill text says the same.
- [x] Task 2. The evaluation: `tests/eval/rule-loop/` and `npm run eval:rules`, graded by the tool calls and a last check of the draft, with no judge. Its grading is unit tested offline (`tests/unit/rule-loop-eval.test.js`).
- [ ] Task 3. Not started: the same cases against Grok and ChatGPT. It needs an API key for each, which is Shaked's to give.

## Decisions (Claude's, not Shaked's)

- The count of fixes is carried by the AI app in `attempt`, and the server keeps no state: no migration, and it works for text that is not saved. An app that never sends `attempt` is told "3 more fixes" each time; no case in the evaluation did that.
- Jev does not grade the evaluation. Whether a draft passes is the app's own answer, and whether the model wrote before it was allowed to is in its tool calls. Jev would add a cost and a second opinion to something that is counted.
- The limit is per preset, not per call, so the user sets it once and every AI app follows it.
