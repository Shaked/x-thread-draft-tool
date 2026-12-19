# Stack pins brought up to date

- `.claude/stack.json` `stackVersion`: shaked-stack 0.9.2, dispatcher-board 0.18.3, templated-responses 0.1.6, owner-updates 0.2.1, pr-workflow 0.4.0 (each tag checked to exist in the stack repository).
- Workflow pins moved to the same tags (owner-updates 0.2.1 in 8 workflows, templated-responses 0.1.6 in 3); the two pin-checking unit tests and the pin notes in `docs/operations` follow.
- No workflow, permission, deploy or Neon/Vercel setting changes; the dispatcher-board hourly-poll pins are not touched.
