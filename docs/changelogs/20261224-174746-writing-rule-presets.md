# Writing rules can belong to presets

- A rule can now be for one kind of writing, such as an X thread in Hebrew. An AI app reads and checks only the rules of what it writes.
- A rule with no preset stays general and applies to everything, so the rules you already have work as before.
- AI apps are told to read the rules that fit before writing, and to check the draft with the same ones.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1072
Use: Ask your AI app to add a writing rule for a preset, for example "X thread, Hebrew", then ask it to write a thread of that kind.
Screenshot: not needed, the web app does not show presets yet

## Technical details

Implements #1053 Task 9 (plan addendum: issue comment 8041457666). `presets` on a rule (`src/utils/writingRules/format.js`, `rulesFor`, `presetsOf`); `preset` on `GET /writing-rules`, on the four check routes, and on `get_writing_rules` and `check_writing_rules`. No migration: the field is in the rule body. The skill text names the two tools and got shorter elsewhere to stay under 8,192 bytes. The web app follows in Task 10.
