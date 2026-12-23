# Dispatcher

The dispatcher keeps the board (#653) and fills the task slots. The stack's `dispatcher-board` skill runs it, including the wake-up and the fresh start. This repository's settings are in `.claude/dispatcher-board.json`. The pinned rules are in [`dispatcher-host-rules.md`](./dispatcher-host-rules.md).

## Start and slots
The steps are in [`dispatcher-host-rules.md`](./dispatcher-host-rules.md), "Start and slots". The dispatcher keeps `MAX_SESSIONS` sessions busy (5 on 2026-12-03; the number is on the board, #653).

## Models
Haiku executes every task. The rule is in `.claude/rules/stack-models.md` (`child: haiku`). Opus judges every pull request before a merge.

## Merge and close
- A session the dispatcher starts never merges. The dispatcher merges after Opus validates the final head, by merge commit at that sha (`AGENTS.md`, "Shipping", governs sessions nobody dispatched).
- Task sessions never use `send_later`, `send_message`, `fire_trigger` or `create_trigger`.
- After a merge the dispatcher posts the Handoff and closes the issue. When the merge deployed to production and the smoke test is green, it then starts one subagent (role child) that runs the `sentry-triage` skill once. The subagent never merges: the dispatcher validates and merges its pull requests.

## Owner questions
The kinds of question, and the rule for everything else, are in [`dispatcher-host-rules.md`](./dispatcher-host-rules.md), "Owner questions".
