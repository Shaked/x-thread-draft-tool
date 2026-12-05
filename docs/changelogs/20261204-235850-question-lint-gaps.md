# The question lint no longer refuses real owner questions

- A plain question such as "What is wrong with keeping the old export format?" now passes the lint.
- A question whose first sentence ends in a quote mark after the question mark now passes.
- An option of an owner question that links to an issue or pull request is now refused.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/829

## Technical details

- `plugins/reply-style/scripts/reply-lint.mjs`: `FILL_IN` ignores case. It matches one to five words then a colon at a line start. `ANSWER_NEEDED` matches `Your answer is needed` in any case. A label line fails even when it ends in `?`. A line that starts with the default phrase (`If nobody answers:`, `If you don't answer,`) is not a label. `QUESTION_END` covers `?` followed by a closing quote or bracket. `question-link` runs on the option lines too.
- `plugins/reply-style/fixtures/golden/question` and `tests/unit/fixtures/reply-lint/golden/question` (the same files). Ten new fixtures: `good-4`, `good-5`, `good-6`, `good-7` (the real questions, which pass), and the failing `bad-label-what-is-wrong`, `bad-label-default-line`, `bad-label-question`, `bad-label-lowercase`, `bad-answer-needed-caps`, `bad-option-link`.
- `tests/unit/reply-lint-golden.test.js`: the six new bad fixtures (`bad-label-what-is-wrong`, `bad-label-default-line`, `bad-label-question`, `bad-label-lowercase`, `bad-answer-needed-caps`, `bad-option-link`) are in `WANT`. The #817 label check is unchanged.
- Plugin `reply-style` 0.3.9 (plugin.json, marketplace.json, CHANGELOG). `docs/operations/reply-style.md` and the skill's question paragraph list the current rules.
