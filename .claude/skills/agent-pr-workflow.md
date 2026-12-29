# Skill: Agent Branch, PR and CI Workflow

The generic workflow (scope, branch, commit, pull request, reading checks) is in the `pr-workflow` skill of the
`pr-workflow@shaked-plugins` plugin (the shared stack, Shaked/ai). Read it first. Its helper is `agent-pr.sh` in that
skill's folder; `scripts/agent-pr.sh smoke` is this repo's.

## This repo's rules
- Planning: write it in the epic or task issue on GitHub, not in files. No code in a planning session.
- Implement only a task the owner names. A bare "go" applies to the last thing asked; if that was a question with
  more than one open item, ask which.
- A task issue whose change an AI app or assistant sees or uses has the line
  `Clients and languages: <clients> / EN, HE; matrix rows: <rows>` (rows of `docs/architecture/client-matrix.md`).
- Every pull request adds one `docs/changelogs/YYYYMMDD-HHMMSS-<slug>.md` file (UTC).
- Merge (merge commit) only when checks are green and Opus approved the pull request. The owner gave this as a
  standing permission (see AGENTS.md); the deploy to production follows.
- Create the pull request only when the task says so, and check the pull request template first.
- Before posting a Handoff or merge update, check the final comment including the footer with [the owner reply checks](../../docs/operations/reply-style.md#before-posting). After a merge with no remaining action, open with `Nothing needed from you.` and omit both action and result headings.

## Deployed smoke test
- `scripts/agent-pr.sh smoke [sha]` prints the deployed smoke steps.
- Production and preview deployments both run everything, signed in with a GitHub OIDC identity (no stored token).
- `x-thread-draft-tool-preview.vercel.app` follows the branch `claude/lucid-sagan-bbciuo`, which the `Stable preview`
  workflow moves to each new `main` (or by hand to a pull request's sha). Deploys come only from GitHub.
