# The rules list an AI app reads is shorter

- When an AI app reads your writing rules, a rule that is turned off now comes as a name only, not in full.
- The app still gets every rule that is on, as before, and can ask for the full list.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Use: Nothing to do. Your AI app reads fewer words before it writes.
Screenshot: not needed, no page changes; only what the rules list gives an AI app

## Technical details

Implements docs/plans/rule-check-judges.md Task 8. Grok's own log says its connector cut the answer of `get_writing_rules` at about 16 KB. That is not confirmed from here. `shortRule` in `server/mcp/rules-tools.js` now gives `id`, `version`, `title` and `enabled` for a rule that is off, unless `full` or `ids` asks for more. In an account with the 7 built-in rules off this takes about a quarter off the list with `preset: "*"`. Paging is not built.
