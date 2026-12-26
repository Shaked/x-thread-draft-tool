Requires the stack and its required skills.
# Agents

## Stack
Replies, model roles and owner questions: `templated-responses` and `.claude/rules/stack-models.md`.

## Using the product as an agent
JSON API with a personal token: start at `/llms.txt` or `/api/openapi.json`; details in docs/agents/api.md.

## Working in this repo
### Where the work is
- The dispatcher is off (Shaked, 2026-12-25); ignore its rules meanwhile. Tasks are issues labelled `task`.
- Labels `cleanup` and `weekly` mark review tasks (`docs/operations/cleanup-review.md`, `weekly-review.md`).
- **Use the whole queue** (Shaked, 2026-12-03: "If you can run to the limit (5 now), make sure you are working on 5 tasks. There is no reason to wait."). The dispatcher keeps `MAX_SESSIONS` sessions busy.

### Rules
- Check a fact before you state it (live app: `docs/operations/observability.md`; daily run: `.claude/skills/daily-check/SKILL.md`); otherwise write "not checked".
- UI work: read `ui-debug` first, then the style guide `.claude/skills/ui-design.md`.
- Smallest change: one task per PR, branched from the latest `main`.
- `npm ci` once; pre-commit runs build and unit tests. Test files under `tests/api/` start with `// @vitest-environment node`. Done means `docs/operations/closed-loop.md`; tests need no person. Every GitHub comment ends with the Claude Code footer.
- Never commit with `--no-verify`.
- Deployed checks only in GitHub Actions or with Vercel's fetch tool on https://x-thread-draft-tool-preview.vercel.app. Never fetch production with it.
- UI, API and MCP stay aligned: a capability reaches all three in one PR, or its `docs/architecture/capabilities.md` row says `no: <reason>`. MCP and the UI call the REST route.
- Every AI app change goes to every client in `docs/architecture/client-matrix.md` and both languages, or its cell says `no: <reason>`.

### Talking to Shaked
- To ask Shaked to try something on preview, add the label `try-preview` to the PR (`docs/operations/telegram.md`).
- Items that wait for Shaked use `AskUserQuestion`: see `docs/operations/dispatcher-child-prompt.md`.

### Shipping
- Standing permission (Shaked): a session nobody dispatched merges when CI is green and the validator approved the final head, then checks production (`docs/operations/observability.md`), posts the Handoff, and runs `sentry-triage` if deployed; do not ask, never hold a finished task.
- A session the dispatcher starts never merges (`docs/operations/dispatcher.md`, "Merge and close"). Merge commits only, never squash; update a branch by merging `main`.
- Every PR adds `docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md`. A visible change adds its picture line (`docs/operations/changelog.md`).
- Net lines: `src/ server/ api/ scripts/` may not grow unless the PR body says `Implements docs/plans/<file>.md Task <n>` or `Implements #<issue> Task <n>`.
- A merge whose files `scripts/vercel-ignore.mjs` skips creates no deployment: its production check is "no deployment created; production still runs <sha>, last smoke green".
- When Shaked said to do something, do it; if his words can mean two things, take the likelier, act, say which.
- A speed gate or budget check over its limit is not a stop: the validator diagnoses it on the gate's issue (one fix); a child opens the fix PR; the validator validates it. At most 2 fix PRs per gate, then post the diagnosis. A limit or product behaviour change is for Shaked: say so in the Handoff.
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
