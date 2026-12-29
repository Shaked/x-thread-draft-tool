# December 28 reply review

[The weekly report](https://github.com/Shaked/x-thread-draft-tool/issues/1165) measured five failing owner comments
from December 21–28, 2026. R5 was the only requirement over its floor of zero. The four rows without enforcement
describe gaps in coverage. They do not represent four more failures.

## What went wrong

On December 29, I replayed the five original bodies, including their footers, through
`checkComment` in [the repository adapter](../../scripts/stack-reply-check.mjs). All five failed.
The locally installed skill, `reply_hook.py` and `reply_lint.py` matched the Git blobs at
[templated-responses-v0.1.6](https://github.com/Shaked/ai/tree/templated-responses-v0.1.6/plugins/templated-responses/skills/templated-responses).
That is the pin in the [comment workflow](../../.github/workflows/reply-lint-comments.yml).

| Original comment | Source and first failure | What else the hook caught |
|---|---|---|
| [December 25 cleanup, merge update](https://github.com/Shaked/x-thread-draft-tool/issues/1094#issuecomment-8064006364) | The action heading had no numbered action. | An extra result heading, too many visible lines, bare pull request numbers and an unlabelled log result. |
| [Marks fix, merge update](https://github.com/Shaked/x-thread-draft-tool/pull/1040#issuecomment-7984607990) | The action heading had no numbered action. | An extra result heading, too many lines and a bare issue number. |
| [December 23 cleanup, merge update](https://github.com/Shaked/x-thread-draft-tool/issues/1032#issuecomment-7983788438) | The action heading had no numbered action. | An extra result heading, too many lines and bare pull request numbers. |
| [December 25 cleanup, merge requests](https://github.com/Shaked/x-thread-draft-tool/issues/1094#issuecomment-8063760317) | A result heading plus three results counted as four lines. | The heading had no evidence and a result named a pull request by number alone. |
| [December 23 cleanup, merge requests](https://github.com/Shaked/x-thread-draft-tool/issues/1032#issuecomment-7976414569) | The numbered step had no direct link. | The sublist counted as unlabelled results, and the heading consumed another line. |

The issue histories identify two cleanup runs and a pull request update. They do not identify the exact sender,
hook invocation or draft that passed through it. A missing check, an unrecognized transport and an edit after validation
cannot be distinguished from the posted text. The GitHub workflow runs after posting. The shared pre-send hook
recognizes owner-directed comments through supported tool calls and allows uncertain inputs. The host now instructs
the [cleanup run](../../.claude/skills/ai-cleanup/SKILL.md) and [pull request workflow](../../.claude/skills/agent-pr-workflow.md)
to [check the complete body](./reply-style.md#before-posting) immediately before sending.

The shared skill and sender belong to Shaked/ai. Its examples should distinguish a section label in the instructions
from a literal result heading, show the single no-action opener and put a named direct link on every numbered merge step.
Enforcing validation on the exact payload across all posting tools would require a change there.

## Reproduction

Run `node scripts/stack-reply-check.mjs fixtures tests/unit/fixtures/stack-replies` with the pinned skill installed.
The examples use the owner hook, including the GitHub footer. Both the hook and GitHub lint rejected each failing
example and accepted each correction. The comment command checked all six without skipping any.

| Pattern | Rejected | Accepted |
|---|---|---|
| No action | [Empty action heading](../../tests/unit/fixtures/stack-replies/comment-fail-empty-action.md) | [Single no-action opener](../../tests/unit/fixtures/stack-replies/comment-pass-empty-action.md) |
| Results | [Fourth line](../../tests/unit/fixtures/stack-replies/comment-fail-visible-results.md) | [Three lines and collapsed details](../../tests/unit/fixtures/stack-replies/comment-pass-visible-results.md) |
| Merges | [Links below the step](../../tests/unit/fixtures/stack-replies/comment-fail-merge-links.md) | [One named link per step](../../tests/unit/fixtures/stack-replies/comment-pass-merge-links.md) |

The [December 28 Handoff](https://github.com/Shaked/x-thread-draft-tool/pull/1166#issuecomment-8167977921)
arrived at 23:37 UTC, after the report. The old reader missed its collapsed summary and newer Claude Code footer.
A separate replay recognized one Handoff and sent that comment to the hook, which returned no findings. This one
sample cannot establish a clean week. Replaying the five historical comments separately still gives five R5 failures.

## What can be verified

| Row | Evidence and limits |
|---|---|
| R4 | The original report counted zero missing links. The local reader examines the entire legacy `HANDOFF ` comment or each collapsed Handoff separately. Surrounding text and sibling details cannot supply a follow-up or Models heading. A fixture with one unlinked follow-up, one linked item and “No follow-ups” yields exactly one finding linked to the comment. This checks line text. It cannot prove that every promised task was filed. |
| R8 | The original report counted zero missing sections. Both `## Models` and `### Models` are recognized, including inside collapsed details. Removing the heading produces a linked finding. A heading alone cannot verify the attribution. R4 and R8 can be measured after posting and have no pre-send enforcement. |
| R6 | Unmeasured. Same-turn delivery requires a session record pairing the decision with a successful question-tool delivery to Shaked in that turn. A GitHub comment alone cannot establish delivery. That evidence was unavailable. |
| R10 | Unmeasured. A submitted GitHub review can give an account, time, verdict and reviewed commit. Those can be compared with the second parent of the merge. An account does not prove the model or independent execution. The GitHub review lists for [the marks fix](https://github.com/Shaked/x-thread-draft-tool/pull/1040) and [the later Handoff](https://github.com/Shaked/x-thread-draft-tool/pull/1166) were empty on December 29. The comments named the matching heads `a73c80c6` and `e2152b13` respectively. The former reports Opus and the latter Codex. Neither supplies an independently verifiable, pre-merge Opus verdict. Only Shaked can decide whether another validator satisfies the written Opus rule. |

The [standing requirements](./requirements.md) retain their existing floors, cutover and enforcement settings.
