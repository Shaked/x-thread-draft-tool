# The question lint no longer refuses real owner questions

- A plain question such as "What is wrong with keeping the old export format?" passes. Before, the lint took any line that starts with "What is wrong" for a form label.
- A question whose first sentence ends in `?"` (for example `Should the label say "Save?"`) passes.
- An issue number or a link inside an option of an owner question is now refused, as it already was inside the question text.

Area: Reply style

## Technical details

- `plugins/reply-style/scripts/reply-lint.mjs`: `FILL_IN` is case-sensitive. It matches one to five words then a colon at a line start, or `Your answer is needed`. A line that ends in `?` or the `If nobody answers:` line is not a label. `QUESTION_END` covers `?` followed by a closing quote or bracket. `question-link` runs on the option lines too.
- `plugins/reply-style/fixtures/golden/question` and `tests/unit/fixtures/reply-lint/golden/question` (the same files): `good-4`, `good-5` (the two real questions), `bad-label-what-is-wrong`, `bad-option-link`.
- `tests/unit/reply-lint-golden.test.js`: the two new bad fixtures are in `WANT`. The #817 label check is unchanged.
- Plugin `reply-style` 0.3.9 (plugin.json, marketplace.json, CHANGELOG). `docs/operations/reply-style.md` and the skill's question paragraph list the current rules.
