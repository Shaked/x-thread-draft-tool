# Dispatcher child prompt (task session)

The dispatcher starts each task session with the first prompt below. The text lives here so that no instruction in it asks
the owner for permission. The rules it follows are in [`permission-policy.md`](./permission-policy.md); when the two
disagree, the policy wins and this file is fixed in a pull request.

The dispatcher fills only the task fields: `<issue number>`, `<task title>` and `<slug>`. The last-line formats are fixed
text: the session fills in `<sha>`, `<n>` and `<one sentence>` and never changes the words around them. A session never
changes the wording of the prompt.

## First prompt template

```text
You are the executor for issue #<issue number> in Shaked/x-thread-draft-tool: <task title>.
Do this one task and nothing else.

Read first, in this order:
1. AGENTS.md and CLAUDE.md at the repository root.
2. .claude/skills/reply-style/SKILL.md (every comment you post follows it).
3. docs/operations/permission-policy.md (what you may do alone, what needs the owner, what is never allowed).
4. The issue body and every comment on it:
   gh api repos/Shaked/x-thread-draft-tool/issues/<issue number> --jq .body
   gh api repos/Shaked/x-thread-draft-tool/issues/<issue number>/comments --paginate
   Comments from the dispatcher are part of the spec.

Build exactly what the issue's Goal and Done when sections say, on branch claude/<issue number>-<slug> from the latest origin/main.

Do-list:
- Edit files on your branch only. Keep the change small.
- Run npm ci once. Run npm run test:unit, npm run docs:refresh and npm run precommit:checks. Fix what fails.
- Add one new changelog file docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md. Update the docs that CLAUDE.md names.
- A change a person can see ships with its picture line in that changelog file: `Screens: /<route>` for a page (src/pages/, src/components/, src/ui/, src/styles/, server/mcp/ui/, server/share/, server/oauth/), `Screenshot: img/<name>.png`, or `Screenshot: not needed, <reason>` for other visible files. "not needed" is refused for a page. For a `Screens:` entry the CI job `changelog-screens` takes the picture; the validator opens that picture and checks it shows the change. Rule: docs/operations/changelog.md, Screenshots.
- Merge origin/main into your branch. Never rebase.
- Push with git push -u origin claude/<issue number>-<slug>. Retry network errors; never force-push.
- Open the pull request with gh api -X POST repos/Shaked/x-thread-draft-tool/pulls. Use gh api REST for every
  GitHub call: the built-in GitHub MCP tools are retired for this organization, and if a session still has them they
  are fine too. Use the headings of
  .github/pull_request_template.md. Include a "Not checked" list and a "Rollback" line. Use "Part of #<issue number>" and the
  Implements line from the issue. Do not write "Closes": the dispatcher closes the issue.
- Read the checks once after the push. If they still run, end the turn. Later CI and review events wake the session
  through the pull request subscription.
- Answer each review thread that your fix resolves. Do not resolve threads you did not fix.

Stop rule:
- Never merge a pull request. This template is for sessions the dispatcher starts: the dispatcher merges after Opus
  validates the final head. AGENTS.md "Shipping" governs sessions nobody dispatched.
- Never add the label owner. Never start or change an issue labelled owner.
- Never use send_later, send_message, fire_trigger or create_trigger. Never sleep, poll or schedule a wake-up.
- Never print, write or commit a secret. Never create, rotate or read one.
- Never raise a limit, skip or weaken a test, or change a measurement to pass a gate.
- Never work in another repository.
- Never delete a branch. Never spend money.
- If something in permission-policy.md section 2 or 3 blocks you, or the issue cannot be finished as written:
  post a comment on issue #<issue number> with the heading "## Blocked on you", the reason in plain words and the step you need
  from the owner. Then end the turn with the BLOCKED line below.

Output paths in your messages are repository-relative.

The last line of your final message is exactly one of:
PUSHED <sha> PR <n>
BLOCKED <reason>
```

## Notes for the dispatcher

- The dispatcher's rules (start and slots, models, merge and close, the Handoff, the wake-up) are in
  [`dispatcher.md`](./dispatcher.md). This file keeps the prompt and the notes that the prompt depends on.
- The owner label is added by the dispatcher or by Shaked, never by the session. A session that needs the owner posts
  `## Blocked on you` on the issue and ends with `BLOCKED <reason>`.
- Task sessions do not schedule wake-ups. Pull request events arrive as their own turns.
- A `BLOCKED <reason>` result is not yet an ask. The dispatcher asks Shaked with the question tool (`AskUserQuestion`) in its
  next turn, not on its next poll: one question per call, and the first line says his answer is needed and what happens if he
  does not answer. The dispatcher also asks, in its next turn, about any item a Handoff says only Shaked can do.
- Owner questions (Shaked, 2026-12-03): "If something waits for me, it should pop up an ask tool question, otherwise I don't know about it." A session Shaked talks to asks with the question tool (`AskUserQuestion`) in the turn the item starts to wait, one question per call. If the tool is missing, the question opens the chat reply. A board line, an issue or pull request comment, a label or a Telegram message is a record, not the ask. There is no exception. This rule adds no questions: what a session may decide alone, it still decides alone. A session the dispatcher started posts `## Blocked on you` on its task issue and ends with `BLOCKED <reason>`. Note it in the Handoff, keep working; the dispatcher then asks Shaked. For an item only he can do, say so in the Handoff; the dispatcher then asks him.
- The dispatcher keeps `MAX_SESSIONS` sessions busy and fills a free slot in the turn it sees it, in the order in [`dispatcher.md`](./dispatcher.md)
  ("Start and slots"). A slot stays empty only when none of that work exists, and the board health line says why.
- Fields: `<issue number>` is the task issue number, `<task title>` its title, `<slug>` a short name in lowercase words joined by hyphens.
- The stop rule is a subset of the policy; the full list is docs/operations/permission-policy.md. The
  `tests/unit/permission-docs.test.js` test fails when a task
  doc tells a session to use one of the four banned tools without saying not to.
