# Dispatcher wake-ups on GitHub events (spec)

Status: spec only. No code, no workflow, no secret. The build is a follow-up task after Shaked answers the questions at the end.
The spec is tracked in [#779 dispatcher wake-ups spec](https://github.com/Shaked/x-thread-draft-tool/issues/779).

## Problem

The dispatcher wakes about every 20 to 35 minutes to find nothing. Facts from the spec issue (checked 2026-12-04, read-only):

- 43 one-shot wake-ups from 2026-12-03 13:36 to 2026-12-04 13:17 UTC. Each one starts a small agent that runs the poll script today.
  The planned replacement is [#781 dispatcher tick script](https://github.com/Shaked/x-thread-draft-tool/issues/781), which is open and not built.
- The cost is mostly the long dispatcher session whose prompt cache has expired, not the poll itself (review update on the spec issue). Not measured per turn.
- Task sessions already get pull request events through their subscription ([dispatcher child prompt](./dispatcher-child-prompt.md), "Read the checks once after the push").
- [#154 dispatcher queue issue](https://github.com/Shaked/x-thread-draft-tool/issues/154) records that a task session's call to start the dispatcher from another session was denied (cross-session action).
  Not re-checked here.
- Scheduled tasks can have a GitHub trigger for pull request, issue and release events only. No check-run and no comment events.
  Every event starts a new session. Event caps per task and per account: extra events are dropped.
  The Claude GitHub App must be installed on the repository: not checked.
- `.github/workflows/notify-labels.yml` and `scripts/notify-telegram.mjs` already turn label events into messages (checked: both files exist).
- The Grok bot: no comment on [#653 the status board issue](https://github.com/Shaked/x-thread-draft-tool/issues/653) is from it.
  Whether it has a public address: not checked.

## Options

Cost is per day, in turns (a turn = one session wake-up). "Not checked" means the number needs a live measurement in the build task.

| Option | What it needs | Cost per day | What it misses | Secret |
|---|---|---|---|---|
| 1. Dispatcher subscribes to each child pull request and the board issue; a watchdog every 4 hours stays | The dispatcher session can subscribe to pull request events the same way a task session does (not checked). Nothing new outside GitHub. | About 6 watchdog turns, plus one turn per subscribed event (count not checked). | Events for issues and comments on other items. Events that arrive while the session is idle and the cache is cold still cost a full wake-up. | No |
| 2. GitHub Actions workflow on `pull_request`, `check_suite`, `issue_comment`, `issues` that starts the dispatcher's scheduled task directly | A token that can start a scheduled task over HTTP. The token lives in GitHub. | One new session per workflow run (count not checked). | `check_suite` and `issue_comment` fire a workflow; the API trigger carries the payload as an optional freeform `text` field, delivered as untrusted text (checked by the validator from the scheduled tasks docs; not re-read here). Token rotation is a job for the owner. | Yes: a long-lived token in GitHub. |
| 3. GitHub sends a webhook to the Grok bot; the Grok bot starts the dispatcher's scheduled task | The Grok bot has a public address and a way to start a scheduled task (not checked). A token between the bot and the scheduled task. | Same as option 2, plus the bot's own cost (not checked). | Any event the webhook setup does not send. The bot becomes a new service to run and watch. | Yes: a token, and the bot's address. New service. |
| 4. "Finisher": a small workflow adds the label `ready-to-judge` to a pull request when its tests pass (the built-in token, no secret). The label event starts a fresh session that has the validator judge the pull request, merges, posts the Handoff and closes the issue. The dispatcher then only fills free slots. | A workflow with the built-in token (no secret). Permission for a session to merge, which AGENTS.md "Shipping" does not give today (owner question 3). The Claude GitHub App installed on the repository: not checked. | One fresh session per pull request (count not checked), and no long dispatcher session for merges. | A merge that the dispatcher does not see: the dispatcher must read the board from the merge event, not from its own turn (not checked). | No |

Each option relies on these facts from above, marked as checked or not checked:

- Option 1 relies on the subscription question (not checked) and on the event caps (not checked).
- Option 2 relies on the scheduled task API accepting a payload (checked by the validator, see the table) and on the token (owner question 1).
- Option 3 relies on the Grok bot's public address (not checked) and on a new service (owner question 2).
- Option 4 relies on a label event from Actions starting a scheduled task (not checked) and on the merge permission (owner question 3).

## Done when (status)

From the Done-when list of the spec issue, each item is either checked by a live check, or marked "not checked" here:

1. A fresh event session can merge and start sessions: not checked.
The test on [#154 dispatcher queue issue](https://github.com/Shaked/x-thread-draft-tool/issues/154) is from 2026-11-19 with no repository attached.
2. A label added by Actions starts the task: not checked.
3. A task bound to the dispatcher session accepts a GitHub trigger: not checked.
4. Task sessions still get pull request events: not checked in this PR. The dispatcher child prompt says they do; no event was read here.

These four checks need a live session and a live event. They belong to the build task, not to this spec.

## Recommendation

Option 4 first, then option 1 for the dispatcher's own watchdog.
Option 4 needs no secret and no new service, and it takes the merge out of the long dispatcher session, which is the main cost.
Option 1 keeps the existing tick as a watchdog every 4 hours.
The first step is the tick script in [#781 dispatcher tick script](https://github.com/Shaked/x-thread-draft-tool/issues/781), which is planned and not built.
Options 2 and 3 are not recommended unless the owner accepts a long-lived token.

Money: options 1 and 4 cost no money. Option 2 and option 3 cost: not checked. Option 3 also needs a hosting address for the Grok bot.

## Owner questions

### [Q1 token for an event trigger](https://github.com/Shaked/x-thread-draft-tool/issues/779)

- **What is decided:** whether option 2 or 3 may hold a token that starts the dispatcher's scheduled task.
- **Options:**
  - Yes: option 2 or 3 is built with a token stored as a repository secret. The owner creates and rotates it.
  - No: only options 1 and 4 are built. No secret is created.
- **Recommendation:** No. Options 1 and 4 need no secret, and option 4 covers the merge step.
- **If nobody answers:** No. Only options 1 and 4 are built.
- **Where to answer:** a comment on the spec issue with the word `yes` or `no` and the question number.

### [Q2 new service for the Grok bot](https://github.com/Shaked/x-thread-draft-tool/issues/779)

- **What is decided:** whether a new service receives GitHub webhooks and starts the dispatcher.
- **Options:**
  - Yes: option 3 is built, and the bot's public address is shared.
  - No: no new service.
- **Recommendation:** No, until option 4 is measured.
- **If nobody answers:** No.
- **Where to answer:** a comment on the spec issue with `yes` or `no` and the question number.

### [Q3 event session may merge pull requests](https://github.com/Shaked/x-thread-draft-tool/issues/779)

- **What is decided:** whether option 4's fresh session may merge.
  Today AGENTS.md "Shipping" lets a session that was not dispatched merge, and the dispatcher merges the rest.
- **Options:**
  - Yes: option 4 merges only when every check on the final head is green and the validator has judged that head. The dispatcher no longer merges.
  - No: option 4 only adds the label and posts the judgment; the dispatcher merges as today.
- **Recommendation:** Yes, with two gates on the final head: all checks green, and the validator's judgment on that same head.
  A push after the judgment means a new judgment. The `ready-to-judge` label alone does not allow a merge.
- **If nobody answers:** No. The dispatcher keeps merging, and option 4 stops at the judgment.
- **Where to answer:** a comment on the spec issue with `yes` or `no` and the question number.

## Not checked

- Whether the dispatcher session can subscribe to pull request events (option 1).
- Event caps and their numbers (all options).
- Any cost in turns beyond the 43 wake-ups counted on 2026-12-03 and 2026-12-04.
- The scheduled task API trigger's payload handling, beyond the validator's check (option 2).
- The Grok bot's address and its ability to start a scheduled task (option 3).
- The four Done-when checks above.

## Links

- [#779 dispatcher wake-ups spec](https://github.com/Shaked/x-thread-draft-tool/issues/779)
- [#154 dispatcher queue issue](https://github.com/Shaked/x-thread-draft-tool/issues/154)
- [#781 dispatcher tick script](https://github.com/Shaked/x-thread-draft-tool/issues/781)
- [Dispatcher child prompt](./dispatcher-child-prompt.md)
- [Permission policy](./permission-policy.md)
