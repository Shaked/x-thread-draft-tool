# Dispatcher

The dispatcher is the session that keeps the standing board (#653) and fills the task slots. This file holds the
dispatcher's rules: start and slots, models, merge and close, the Handoff, owner questions, the wake-up and the fresh
start. `AGENTS.md` keeps the owner's dated decisions and links here. The board (#653) keeps its settings and its own
autonomy list.

## The wake-up

Every wake-up sends this text, and nothing else:

```
Read docs/operations/dispatcher.md, then run node scripts/dispatcher-tick.mjs
```

The text is fixed. It carries no rule of its own: the rules are in this page, in `AGENTS.md` and on the board. A test
(`tests/unit/dispatcher-tick.test.js`) checks the printed text.

## What one tick does

`scripts/dispatcher-tick.mjs` makes no model call. Each live run first creates the owner marker file that the reply-style question hooks read
(`REPLY_STYLE_OWNER_MARKER`, else `~/.claude/reply-style-owner`) if it is missing (#807). A `--snapshot` replay writes no marker (#813). A write failure prints one warning line and the tick goes on.
Then it reads the board, then prints the result:

1. The state block of #653 (`<!-- board-state {...} -->`) and the board comments.
2. For each running item: its pull request and the check runs of its head commit (`gh api`, the session's own login).
3. Optionally, the child session states, from `--sessions <file.json>` (a map `{"session_...": "idle" | "working" | "failed"}`
   that the dispatcher writes from its own `get_session` calls).
4. The open issues (not pull requests), and the head branches and bodies of the open pull requests, for the picker in "Start and slots".

It prints:

- `EVENT` lines. `SHAKED` is an instruction line from Shaked's login (not a dispatcher post, not a comment that ends
  with the Claude Code footer). A `[grokbot]` comment, under the same login (any case, spacing or any invisible character or Markdown mark before it), counts only for `PRIORITY`, `PAUSE`, `VETO`
  and `STOP: yes`. `MAX_SESSIONS` applies only from 1 to 10. `NEW` is a new push, `GREEN` or `RED` the checks of a head
  commit once they are done (runs are read per name, and the latest run of each name decides; a Codex review that has not run yet and a cancelled Codex gate count as ok),
  `DONE` a merged pull request, `CLOSED` a pull request closed without a merge (its slot is freed and the item is kept
  in `closed_unmerged` until Shaked decides), `IDLE` an idle or failed child, `ASK` an owner question to put to Shaked
  now, and `FILL` the number of free slots.
- `ACTIONS` lines: what to do in this turn, one per event. For each free slot, a `PICK slot n: #<issue>` line (the step it
  came from) or an `EMPTY slot n:` line that says what each of the five steps checked and why it found nothing.
- The last line: the fixed wake-up text.

The tick writes nothing to GitHub. With `--body <file>` it writes the new board body to that file: the marked sections
rendered from the state block, and the state block updated (`last_id`, the running shas and check results,
`merged_pending_handoff`, asked questions). The dispatcher applies that file with
`gh api -X PATCH repos/Shaked/x-thread-draft-tool/issues/653 -F body=@<file>`, and writes the file to the scratchpad,
not into the repository.

A tick that cannot read GitHub prints `dispatcher-tick ERROR: <reason>`, then the same wake-up text, and exits with 1.

## Board sections the tick renders

The tick replaces the text between these marker pairs. The dispatcher adds the eight marker lines to #653 once, in the
same edit that applies the first rendered body, around the current running table, the health line, the owner inbox and
the open issues:

```
<!-- dispatcher:running:begin -->
<!-- dispatcher:running:end -->
<!-- dispatcher:health:begin -->
<!-- dispatcher:health:end -->
<!-- dispatcher:inbox:begin -->
<!-- dispatcher:inbox:end -->
<!-- dispatcher:open:begin -->
<!-- dispatcher:open:end -->
```

The same one-time edit seeds `open` in the state block. The tick reads the open issues for the picker ("Start and slots"),
but the open list section is still written by hand; the health line shows the picks and the reason for each empty slot.

The rest of the body (priority, settings, the never list) stays as written and is changed only by Shaked's lines and the
dispatcher's own edits. The tick fails, and prints why, when a marker is missing.

## Start and slots

The dispatcher keeps `MAX_SESSIONS` sessions busy (5 on 2026-12-03; the number is on the board, #653). It fills a free
slot in the turn it sees it, with the first of these that exists:

1. a due item;
2. a Ready task, by priority (Ready, as on the board: body has "Done when" and "Files", no `held`, `owner` or `parked` label, every "Depends on" issue closed, no open pull request, not paused);
3. any other open task with no `held`, `owner` or `parked` label, whose dependencies are met and which needs no written yes from Shaked;
4. a spec session (at most 2 at once);
5. a speed-gate fix: an open task whose title says "Speed gate" and that has no open pull request.

A slot stays empty only when none of the five exists, and then the board health line says why. An item that waits for
Shaked takes no slot and is never a reason to leave one empty.

Never fill a slot with #391, with #165 before 2026-12-17, with an issue labelled `owner`, `held` or `parked`, or with
anything on the never-list. Filling a slot never raises a limit and never skips a test.

The tick reads these steps from the open issues (`plan` in `scripts/dispatcher-tick.mjs`, issue #776). It never reads board
or Handoff text. Each step takes its candidates lowest number first:

- Step 1: an open issue labelled `held` whose `Held` line holds only dates, `#n` references and the words "until", "not",
  "before", "after", "on", "and", "or", "closes", "closed", "merged", "is" and "when", in every `Held` line of the body (any
  script). It is due when all its dates have passed and its `#n` issues (issues or pull requests) are closed. Any other word
  in a line (an answer, a yes, an owner, a Hebrew word) keeps it held. A held epic is never
  picked. The dispatcher removes `held` before it starts the item (board rule 2), so the never-list line above still holds.
- Steps 2 and 3 leave out speed-gate issues: those are step 5. Step 2 needs the "Done when" and "Files" sections.
- An open issue whose title or body gives a written yes in any form ("written yes", "written-yes", "written **yes**", "written _yes_", "written \"yes\"", "Shaked's yes", "Shaked's _yes_") is left
  out of every step (a wrong hold costs nothing). "yesterday" is not a yes.
- An open issue is busy, and gets no slot, when an open pull request has its branch named `claude/<n>-...` or its body says
  "Implements #<n>" or "Part of #<n>" on any branch. The number must match exactly: a pull request for #817 does not make #81 busy.
- An issue whose pull request merged in this tick, or is waiting for its Handoff, is not picked again.
- Step 4: an open `epic` that is not a tracker (board #653, "Trackers and epics, never picked"), that no other open
  issue names, and that is neither held, parked nor needs a written yes. A spec session is a running entry of kind `spec`,
  or a running entry whose issue is still an open epic; at most 2 run at once. The PICK line says to record the pick with
  `kind: "spec"`.
- Step 5: an open speed-gate issue with no open pull request. The speed rule in `AGENTS.md` applies: the validator diagnoses, then
  Haiku opens the fix.

For each free slot the tick prints `PICK slot n: #<issue>` with its step, or `EMPTY slot n:` with what each of the five steps
checked and why it found nothing. The health line of #653 shows `running n of MAX_SESSIONS` and the same reason for each
empty slot.

When eligible work is fewer than the free slots, the tick puts one question in the state block (`slots`): whether to write
specs for the open epics. The dispatcher asks it once, with the question tool, in its next turn. It is asked again only when
its facts change, and it is dropped when the slots fill again.

Every follow-up becomes an issue. The reply lint rule `follow-up-issue` fails a reply line that says "follow-up" and "none
started" without an issue link, so the follow-up is found as a step 3 task, never from its Handoff text.

## Models

The model is checked against the rule, not against the `Executor:` line of the issue (that line is written by the
dispatcher too, so it proves nothing). The rule is in `.claude/rules/stack-models.md` (`child: haiku`): Haiku executes every task unless a dated
decision by Shaked allows another model for that kind of task. The exceptions (`cleanup` and `weekly` issues, executor Opus) are in
`docs/operations/cleanup-review.md` and `docs/operations/weekly-review.md`. Opus judges every pull request before a merge.

For each task, in this order:

1. Start the session with the first prompt from `docs/operations/dispatcher-child-prompt.md`, on the model of the rule.
2. Record the session link and the model in the "Running now" table of #653. That table is the record of who works on
   what. No `CLAIM` comment is posted (Shaked, 2026-12-04: "Drop it").

A different executor needs two things: a line in the issue body, `Executor: <Model>. Why: <reason>`, and an owner
decision comment on the issue whose first line reads `Owner decision, YYYY-MM-DD (Shaked): <Model> ...`, naming the same
model. With only one of them, the model is Haiku. A `[dispatcher] DECISION` comment is a record only: the dispatcher posts
as the owner, so such a comment never allows a model.

The status board (`plugins/task-janitor/scripts/status-board.mjs`, the function `dispatcherFlags`, shown under "Dispatcher
flags" in its Details) flags, for each working session:

- a model that is not the one the rule gives its issue (`model-mismatch`);
- two open issues (`two-issues`).

A working session with no `CLAIM` on its issue is not flagged: no session posts one any more.

Its unit test is `tests/unit/dispatcher-flags.test.js`, one fixture for each flag. An issue whose comments are not loaded
is skipped, not guessed. A validator session (see "Where validators run") is not flagged.

### Where validators run

Opus validation runs in its own session, not as an agent inside the dispatcher. Why: an Opus agent started inside the
dispatcher keeps its whole review in the dispatcher's context, so that context grows with every review and the dispatcher
is restarted more often. A session of its own keeps the review out of it. The cost: one more session per review, and the
dispatcher waits for its result before it merges. This was chosen in #778's review update (2026-12-04); Opus validates the
pull request that makes this change.

A validator session names itself with its title, `Validate #<n> PR <m>`. The status board skips such a session in
"Dispatcher flags", because its issue number is the one it reviews, not the one it executes. Any other session that
names an issue in its title is still checked.

## Merge and close

- A session the dispatcher starts never merges. The dispatcher merges after Opus validates the final head, by merge
  commit at that sha (`AGENTS.md`, "Shipping", governs sessions nobody dispatched).
- A task session never uses `send_later`, `send_message`, `fire_trigger` or `create_trigger`. Its last line is
  `PUSHED <sha> PR <n>` or `BLOCKED <reason>` (2026-12-04, Shaked's yes on #774, in [#154](https://github.com/Shaked/x-thread-draft-tool/issues/154)).
- After a merge the dispatcher posts the Handoff and closes the issue (the same dated yes, #774).
- The Handoff is copied from `.claude/skills/reply-style/templates/handoff.md` and posted on the task issue. Its
  `Models` heading says which model did what.

## Owner questions

### What goes to Shaked

The dispatcher asks Shaked only about these five kinds of choice:

- Money: anything that costs money or raises spend.
- Secrets and tokens: creating, rotating, reading or printing one.
- Deleting data: retention data, backups, image copies or branches.
- What users see or can do: a change to what a user sees, reads or is allowed to do in the product.
- Dated decisions: anything Shaked's dated decisions reserve (`AGENTS.md`, "Never"), such as #391 and #165.

Everything else is the dispatcher's to decide: comments, check rules, fix rounds, and models within the rules in `.claude/rules/stack-models.md`.
It posts each such choice as a `[dispatcher] DECISION` comment that Shaked can reverse, and it does not ask. A question
that does go to Shaked is written as the reply-style skill says (`.claude/skills/reply-style/SKILL.md`, "Owner questions"):
the first sentence is the question, and it has no issue or PR number in it.

### How a question is put and recorded

A question is an entry of `questions` in the state block: `text`, `facts`, `open` and, once asked, `asked` and
`asked_facts`. The tick prints `ASK` when a question is open, has no answer and was not asked with its current `facts`.
So a question is put to Shaked once, and again only when its facts change. An `ANSWER #n: <option>` line from Shaked
records `said` and closes it.

## Weekly fresh start

The dispatcher starts fresh once a week, or earlier when its context is large. The state block is its whole memory: a new
session needs only this page, `AGENTS.md`, the board and one tick.

1. Run the tick with `--body`, and apply the file to #653 as above. Check the result with a second tick: it must print no
   old events.
2. Start a new dispatcher session on this repository in the Claude app, with the words "You are the dispatcher: follow
   docs/operations/dispatcher.md". Its first wake-up is the fixed text.
3. Post one line on #653 with the new session link and the time: `[dispatcher] FRESH START <UTC>: <session link>`.
4. End the old dispatcher session. Its scheduled wake-ups stop when it ends; do not delete the scheduled task (deleting it
   deletes every session it started), and disable it only when Shaked asks.

Not checked: whether a scheduled task can start the new session by itself. Until that is checked, the old dispatcher
asks Shaked in chat with the question tool, one question with the steps above.

## Testing

- `npm run test:unit` runs `tests/unit/dispatcher-flags.test.js`: one fixture for each status-board flag (two open issues, a
  model the rule does not give), and the cases that must stay quiet (a working session with no CLAIM, a named DECISION,
  cleanup on Opus, comments not loaded, a session that is not working).
- `npm run test:unit` runs `tests/unit/dispatcher-tick.test.js`: the state parser, the events and actions of a tick (a
  merged item, a new push, a check result reported once, an idle child, a stop, an owner question asked once, an answer),
  the rendered sections, the round trip of the state block, and the fixed wake-up text.
- The start plan has its own tests in the same file: the picks of 2 running with a speed-gate issue and two follow-ups (3
  picks), an empty board with each step's reason and one question, the never-list, the dated hold, dependencies, open pull
  requests and spec sessions, and one health line per free slot.
- A live read-only run: `node scripts/dispatcher-tick.mjs` prints the events for #653. It writes nothing.
- A recorded run without the network: the tick reads a snapshot `{now, body, comments, pulls, checks, sessions}` in its
  own code path, which the unit tests exercise through `decide` and `renderBody`.
