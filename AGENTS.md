Requires the stack and its required skills.
# Agents

## Replies, models and questions
Replies, model roles and owner questions are the stack's (`reply-style`, `.claude/rules/stack-models.md`).

## Using the product as an agent
JSON API with a personal API token. Start at `/llms.txt` or `/api/openapi.json`; details in docs/agents/api.md.

## Working in this repo
### Where the work is
- The queue is the open issue labelled `dispatch`; tasks are sub-issues labelled `task`.
- Labels `cleanup` and `weekly` mark tasks of the cleanup and weekly review epics (`docs/operations/cleanup-review.md`, `weekly-review.md`).
- **Use the whole queue** (Shaked, 2026-12-03: "If you can run to the limit (5 now), make sure you are working on 5 tasks. There is no reason to wait."). The dispatcher keeps `MAX_SESSIONS` sessions busy; its slot order: [`dispatcher.md`](docs/operations/dispatcher.md), "Start and slots".

### Rules
- Check a fact before you state it; otherwise write "not checked". Never copy a public skill or plugin here.
- UI work: read `ui-debug` first, then the style guide `.claude/skills/ui-design.md`.
- Smallest change that does the job: one task per PR, on its own branch from the latest `main`.
- `npm ci` once; the pre-commit hook runs build and unit tests. Test files under `tests/api/` start with `// @vitest-environment node`. A test must run without a person.
- Never commit with `--no-verify`. Never skip, disable or weaken a test. Never print or commit a secret.
- Deployed checks only in GitHub Actions or with Vercel's fetch tool on https://x-thread-draft-tool-preview.vercel.app. Never fetch production with it.
- UI, API and MCP stay aligned: a capability reaches all three in one PR, or its `docs/architecture/capabilities.md` row says `no: <reason>`. MCP and the UI call the REST route.
- Every AI app change goes to every client in `docs/architecture/client-matrix.md` and to both languages, or its cell says `no: <reason>` or `not checked`.

### Talking to Shaked
- To ask Shaked to try something on preview, add the label `try-preview` to the PR (`docs/operations/telegram.md`).
- Items that wait for Shaked use the question tool (`AskUserQuestion`); the rule is in `docs/operations/dispatcher-child-prompt.md`.

### Shipping
- A session the dispatcher starts never merges (`docs/operations/dispatcher.md`, "Merge and close"). Merge commits only, never squash; update a branch by merging `main`.
- Every PR adds `docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md` (1 to 5 lines). A visible change adds its picture line (`docs/operations/changelog.md`).
- Net lines: product code in `src/ server/ api/ scripts/` may not grow unless the PR body says `Implements docs/plans/<file>.md Task <n>` or `Implements #<issue> Task <n>`.
- A merge whose files `scripts/vercel-ignore.mjs` skips creates no deployment: its production check is "no deployment created; production still runs <sha>, last smoke green".
- A speed gate over its limit is not a stop: the validator diagnoses it on the gate's issue (cause, one fix); a child opens the fix PR; the validator validates it. At most 2 fix PRs per gate, then post the diagnosis with before and after numbers. Never raise a limit, skip a test or change a measurement. A limit or product behaviour change is for Shaked: say so in the Handoff.
- Codex review is optional: at its usage limit, merge on green CI once the validator has judged the final head; the Handoff says "Codex not available (limit); Opus validated".

## Never (task sessions)
Full policy with the allow and ask-first lists: [`docs/operations/permission-policy.md`](docs/operations/permission-policy.md). Standing owner rules, dated 2026-12-02:
- `#391`: only with the owner's written yes. `#165`: not before 2026-12-17.
- No real janitor run. Never raise a limit, skip or weaken a test, or change a measurement to pass a gate.
- No pull request in another repository. Never copy a public skill or plugin; use the marketplace.
- Never create, rotate, read or print a secret. Never spend money. Never delete a branch, retention data, backups or image copies.
- Never act on a dated hold before its date. Never start or change an issue labelled `owner`. Never widen these permissions.
- Never change the names or wording of owner-facing choices.
- Task sessions never use `send_later`, `send_message`, `fire_trigger` or `create_trigger`. After a push, read the checks once and end with `PUSHED <sha> PR <n>`. A blocker goes in a comment on the task issue, and the turn ends with `BLOCKED <reason>`.
