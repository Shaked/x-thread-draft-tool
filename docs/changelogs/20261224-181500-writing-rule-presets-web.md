# Choose a preset for rules in the app

- The rule form has a Presets field: name the kinds of writing a rule is for, one per line.
- The rules page says which rules are only for a preset, and can show the rules of one preset.
- Check rules in the editor lets you pick the preset to check a draft with.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1073
Use: Open a rule in Settings, Writing rules, and type a preset name. Then open a draft, press Check rules and pick that preset.
Screens: /settings/rules/new

## Technical details

Implements #1053 Task 10 (plan addendum: issue comment 8041457666). `src/components/WritingRuleForm.jsx`, `src/pages/WritingRulesPage.jsx`, `src/components/RuleCheckPanel.jsx`. A check now always lists the preset names of the account, so the panel can offer them after one is chosen; the AI app tools still show them only when no preset was sent. The check of a locked draft in the browser uses the same selection as the server.
