# Dispatcher host rules

The pinned rules of this repository, kept word for word from the dispatcher docs (971c, owner decision on #971). `tests/unit/permission-docs.test.js` reads this file.

## Start and slots
The dispatcher keeps `MAX_SESSIONS` sessions busy (5 on 2026-12-03; the number is on the board, #653). It fills a free
slot in the turn it sees it, with the first of these that exists:
1. a due item;
2. a Ready task, by priority (Ready, as on the board: body has "Done when" and "Files", no `held`, `owner` or `parked` label, every "Depends on" issue closed, no open pull request, not paused);
3. any other open task with no `held`, `owner` or `parked` label, whose dependencies are met and which needs no written yes from Shaked;
4. a spec session (at most 2 at once);
5. a speed-gate fix: an open task whose title says "Speed gate" and that has no open pull request.

A slot stays empty only when none of the five exists, and then the board health line says why.
An item that waits for Shaked takes no slot and is never a reason to leave one empty.
Never fill a slot with #391, with #165 before 2026-12-17, with an issue labelled `owner`, `held` or `parked`, or with anything on the never-list.
Filling a slot never raises a limit and never skips a test.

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

## Task session notes

- A `BLOCKED <reason>` result is not yet an ask. The dispatcher asks Shaked with the question tool (`AskUserQuestion`) in its
  next turn, not on its next poll: one question per call, and the first line says his answer is needed and what happens if he
  does not answer. The dispatcher also asks, in its next turn, about any item a Handoff says only Shaked can do.
- The dispatcher keeps `MAX_SESSIONS` sessions busy and fills a free slot in the turn it sees it, in the order in [`dispatcher.md`](./dispatcher.md)
  ("Start and slots"). A slot stays empty only when none of that work exists, and the board health line says why.
- Owner questions (Shaked, 2026-12-03): "If something waits for me, it should pop up an ask tool question, otherwise I don't know about it." A session Shaked talks to asks with the question tool (`AskUserQuestion`) in the turn the item starts to wait, one question per call. If the tool is missing, the question opens the chat reply. A board line, an issue or pull request comment, a label or a Telegram message is a record, not the ask. There is no exception. This rule adds no questions: what a session may decide alone, it still decides alone. A session the dispatcher started posts `## Blocked on you` on its task issue and ends with `BLOCKED <reason>`. Note it in the Handoff, keep working; the dispatcher then asks Shaked. For an item only he can do, say so in the Handoff; the dispatcher then asks him.

## Last line and stop rule

- Never add the label owner. Never start or change an issue labelled owner.

```text
PUSHED <sha> PR <n>
BLOCKED <reason>
```
