# Your writing rules have their own page

- With the Writing rules switch on, the menu opens a page that lists your rules by category, and each has its own on and off switch.
- You can add a rule, change it, give it examples, delete it, or put a default rule back as it was. The switch is still off.

Use: Turn on Writing rules on the admin flags page, then open Writing rules in the menu.
Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1058

## Technical details

Implements #1053 Task 6: `/settings/rules` (`src/pages/WritingRulesPage.jsx`, `src/components/WritingRuleForm.jsx`), behind the flag `writing_rules`. New shared components: Switch and Textarea. The "Test rules" button comes after Task 4.
Screenshot: ![The writing rules page, at 390 px](img/20261224-120042-writing-rules-page.png)
