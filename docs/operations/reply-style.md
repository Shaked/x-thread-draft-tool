# Reply style (templated-responses)

Agent replies to the owner follow the stack's `templated-responses` skill (Shaked/ai). This repository keeps only the host facts; the rules live in the skill.

- **Pin:** `templated-responses-v0.1.6`, in `.github/workflows/reply-lint-comments.yml`, `reply-lint.yml` and `janitor-weekly.yml`, and `stackVersion.templated-responses` in `.claude/stack.json`. Each workflow checks the skill out sparse from Shaked/ai and sets `TEMPLATED_RESPONSES_DIR`.
- **Hook:** `.claude/stack.json` has no `reply` switch, so the hook is on. Its Stop and PreToolUse hooks come from the `templated-responses` plugin; `.claude/settings.json` runs no reply hook of its own.
- **Comment check:** `.github/workflows/reply-lint-comments.yml` checks each new or edited agent comment to the owner, from the cutover in `docs/operations/requirements.md` (R5) on. A failing comment gets the label `reply-style-fail`. Older comments are not checked. Code: `scripts/stack-reply-check.mjs`; test: `tests/unit/stack-reply-check.test.js`.
- **Lint:** `npm run reply-lint -- --surface github < reply.md`. Fixtures: `tests/unit/fixtures/stack-replies`, checked by `.github/workflows/reply-lint.yml`.
- **Changelog entries:** [docs/operations/changelog.md](./changelog.md), checked by `scripts/changelog-lint.mjs`.
- A `## Blocked on you` comment never @mentions the owner.

## Before posting

Check the exact comment that will be sent. Save the complete Markdown, including the Claude Code footer, in `reply.md`.
Use the installed skill through `TEMPLATED_RESPONSES_DIR` if the marketplace copy is absent. Run these from the repository root.

```sh
npm run reply-lint -- --surface github < reply.md
COMMENT_BODY="$(cat reply.md)" COMMENT_CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" node scripts/stack-reply-check.mjs comment
```

For a new owner comment, require a clean lint and `stack reply check: OK`. A skipped comment has no verdict.
For an edit, use the original creation time. Check again after any change to the final text. Post the same body that passed.
The GitHub workflow runs **after** a trusted account creates or edits a comment. It can flag an error but cannot prevent that post.

Use the [no-action example](../../tests/unit/fixtures/stack-replies/comment-pass-empty-action.md) when the work is done.
When asking for merges, use [one numbered step and direct link per change](../../tests/unit/fixtures/stack-replies/comment-pass-merge-links.md).
Write [up to three results](../../tests/unit/fixtures/stack-replies/comment-pass-visible-results.md) directly below the opener
or steps. A separate result heading consumes a line and lacks evidence. Name each linked item in words.

Use `<details><summary>Handoff</summary>` for the Handoff. Include a `### Models` section saying which model did what.
Link each follow-up on the line that names it. The [December review](./requirements-drift-1165.md) records which parts the weekly report can verify.
