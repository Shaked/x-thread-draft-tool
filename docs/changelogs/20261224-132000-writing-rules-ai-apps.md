# AI apps can read your writing rules and check a draft against them

- With the Writing rules switch on, an AI app can list, add, change and test your writing rules, and check a draft or loose text against them.
- After it writes a new draft, the app is asked to check it against your rules before it shows it to you.
- The switch is still off. With it off, AI apps see the same tools as before.
- A quick check refused because the whole app reached its daily limit no longer counts against your own limit.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1063
Screenshot: not needed, only AI app tools and texts change

## Technical details

Implements #1053 Task 5: `server/mcp/rules-tools.js` with `get_writing_rules`, `edit_writing_rules`, `check_writing_rules` and `test_writing_rules`, listed only while `writing_rules` is on for the caller. They have their own discovery phrases, statistics and floors (`tests/eval/discovery/rules.mjs`); the normal list and its floors are unchanged. Questions of a check also have `scope`. `server/judge/limits.js` looks at the app's count first.
