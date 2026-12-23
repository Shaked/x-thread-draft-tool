# Reply style (templated-responses)

Agent replies to the owner follow the stack's `templated-responses` skill (Shaked/ai). This repository keeps only the host facts; the rules live in the skill.

- **Pin:** `templated-responses-v0.1.6`, in `.github/workflows/reply-lint-comments.yml`, `reply-lint.yml` and `janitor-weekly.yml`, and `stackVersion.templated-responses` in `.claude/stack.json`. Each workflow checks the skill out sparse from Shaked/ai and sets `TEMPLATED_RESPONSES_DIR`.
- **Hook:** `.claude/stack.json` has no `reply` switch, so the hook is on. Its Stop and PreToolUse hooks come from the `templated-responses` plugin; `.claude/settings.json` runs no reply hook of its own.
- **Comment check:** `.github/workflows/reply-lint-comments.yml` checks each new or edited agent comment to the owner, from the cutover in `docs/operations/requirements.md` (R5) on. A failing comment gets the label `reply-style-fail`. Older comments are not checked. Code: `scripts/stack-reply-check.mjs`; test: `tests/unit/stack-reply-check.test.js`.
- **Lint:** `npm run reply-lint -- --surface github < reply.md`. Fixtures: `tests/unit/fixtures/stack-replies`, checked by `.github/workflows/reply-lint.yml`.
- **Changelog entries:** [docs/operations/changelog.md](./changelog.md), checked by `scripts/changelog-lint.mjs`.
- A `## Blocked on you` comment never @mentions the owner.
