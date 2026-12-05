---
name: reply-style
description: Templates and hard rules for replies an agent writes to the owner of a repository: a status report, an owner question, a handoff, a manual step or an incident report, in chat or on GitHub. Use it before you post any of these.
---

# Skill: Reply style (templates for replies to the owner)

The owner reads replies without the context you have. Every reply to the owner, every handoff and every
owner question uses one template below, follows the hard rules, and passes the lint.

## Before you send
0. Read `.claude/agent-kit.json` at the project root if it exists. Its `owner` key is the owner's name: use it
   where this skill says "the owner". Its `reply-style.extraTemplates` lists project templates, with their
   paths, for kinds this skill does not cover: use them for their kind. Its `reply-style.writingSkills` lists
   writing skills to apply (see the slop check). A missing file or key means: no name, no extra templates, no
   writing skills.
1. Start from the template file for your kind. The `##` headings come first, in this order: `TL;DR`,
   `What you need to do`, `Waiting for`, `Blocked on you`, `Done`, then `Details`.
2. No loose bold or plain labels such as `**Done:**`, `Not done:` or `Blocked on you:`. Use the `##` heading.
3. `What you need to do`, `Waiting for` and `Blocked on you` say "Nothing." when empty.
   `Done` always has content with "checked" or "not checked". Leave `Details` out when it is empty.
4. Every label (`#12`, `Q1`) has a link and 3 to 6 words the first time. Never "unchanged" alone.
5. A `Waiting for` item that is an agent session shows the task link and the Claude session link side by side:
   `[#<n> <3 to 6 words>](<issue link>) · [session](https://claude.ai/code/session_<id>)` (rule `session-link`).
   The link has the shape the commit attribution uses. Whether it opens in the Claude app is not checked.
6. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/reply-lint.mjs" --template reply.md` and fix every finding before you send.
   The script is `scripts/reply-lint.mjs` in the plugin folder. When this text shows `${CLAUDE_PLUGIN_ROOT}` unfilled
   (the skill is used from a project folder), use the project's own lint command, which its agent rules or package
   scripts name, or the plugin folder's `scripts/reply-lint.mjs`.
   A session started with `REPLY_STYLE=owner` in its environment is also checked when the turn ends: the Stop hook
   returns the failing rules and you rewrite the reply.
6b. A question with the question tool (`AskUserQuestion`) is linted before it is shown, when the owner's marker file is
   present (dispatcher sessions only). The first two lines of the question say what the item is and what is wrong for the
   owner. Its first sentence is the question and ends with "?". No form label opens a line: a word or words then a colon
   (`Item:`, `Context:`, `Risk:`, `What is wrong for you:`), or `Your answer is needed`. No issue or PR number and no link is in
   it, or in an option. The question says "If nobody
   answers: ...", and every option says its cost or effect in 4 or more words. A question over 400 characters, or an option
   over 200, is too long. The "Owner questions" section below has six examples. Put the reasons in the question, not in the
   chat text above it: a reply that restates its question is sent back once (the no-repeat check).
7. The lint rules, by name, so that each one is on this list: `bare-label`, `option-letters`, `unchanged`, `blocked`,
   `waiting-human`, `long-line`, `emoji`, `slop`, `headings`, `loose-label`, `empty-details`, `tldr`, `steps`,
   `session-link`, `evidence`, `internal-label`, `shape`, `app-name`, `empty-section`, `changelog-news`, `jargon`, `no-default`,
   `question-start`, `option-effect`, `long-question`, `follow-up-issue`, `fill-in-label`, `question-mark`, `question-link`.

## Which template
| You are writing | Template | Where it goes |
|---|---|---|
| A task shipped, or a work pass ended | [`status-report`](templates/status-report.md) | Chat reply to the owner |
| One decision only the owner can make | [`owner-question`](templates/owner-question.md) | A comment where the work is tracked; one question per comment |
| A task session ends | [`handoff`](templates/handoff.md) | A comment on the task, last |
| A step the owner must do by hand | [`owner-action`](templates/owner-action.md) | Chat reply, and a comment on the item it unblocks |
| Something failed (CI, deploy, production, a session) | [`incident`](templates/incident.md) | Chat reply, and a comment on the item or pull request |
| Anything else to the owner: a reminder, a progress note, an answer | [`status-report`](templates/status-report.md) | Chat reply, or a comment where the owner asked |

Project templates, listed in `reply-style.extraTemplates` of `.claude/agent-kit.json`, cover the other kinds
(a changelog entry, a message to a chat app, a summary report). They are not in this plugin.

A reply that fits two kinds uses one template and puts the other part under its headings.
Example: a status report with a question puts the question under `Blocked on you`, with the
parts of the `owner-question` template as `###` subheadings.

- **Several questions in one reply:** one `###` subheading per question under `Blocked on you`.
  Inside it, write each part as a bold label: **What is decided:**, **Options:**,
  **Recommendation:**, **If nobody answers:**, **Where to answer:**. One numbered step per question
  under `What you need to do`.
- **A reminder of a question already posted:** give its name, the decision in one line, the exact
  reply words, the default, and a link to the full question. Do not restate every option.
- **On GitHub:** end the comment with the footer the project asks for, when it asks for one.

## Owner questions

A question for the owner is asked with the question tool. Write it as a note from a colleague, not as a form. The first
sentence is the question, and it ends with "?". The next line says what is at stake. The last part says what happens if
nobody answers, and every option says what it does in 4 or more words. The question has no issue or PR number and no link:
the link goes in the chat line before it. The hook checks these rules (`question-mark`, `fill-in-label`, `question-link`,
`no-default`, `option-effect`, `question-start`, `long-question`) and refuses a question that breaks one.

Six examples follow, each the exact text the hook lints. Three are good. Three are bad, and each says the rules it breaks.

### Good 1: the encryption stats

```text
Should the encryption stats ship while one number is still missing?
After the drafts are restored to plain text, an unencrypted backup copy can stay on disk, and no stats page counts it.
The rest of the stats are right. If you don't answer, it stays unmerged.
Option "Add the count, then merge (Recommended)": one more fix and review.
Option "Merge now": the missing count becomes a follow-up task.
```

### Good 2: the CLAIM comment

```text
Should each task still post an "I'm working on this" comment on its issue?
None has since 2026-12-03, and the board already lists every running task, so the new check warns about almost all of them.
If you don't answer, nothing changes and the warnings continue.
Option "Drop it (Recommended)": the board stays the record of who works on what; the warnings stop.
Option "Keep it": every task posts the comment when it starts; the check stays.
```

### Good 3: an upload limit

```text
Should the upload limit rise from 5 MB to 10 MB?
Larger images take longer to upload, and the storage cost rises with each one.
If you don't answer, the limit stays at 5 MB.
Option "Keep 5 MB (Recommended)": uploads stay fast, and large images are refused.
Option "Raise to 10 MB": larger images upload, and the storage cost rises.
```

### Bad 1: the CLAIM comment as first posted

```text
Your answer is needed; if you don't answer, the board keeps flagging almost every running task as having no CLAIM comment.
Item: the CLAIM comment, an "I'm working on this" note a task posts on its issue at start (PR 811, #34).
What is wrong for you: no task has posted one since 2026-12-03, because the board table already shows each running session, so the new check flags nearly all of them.
Keep the CLAIM comment or drop it?
```

It breaks `fill-in-label` (three form labels), `question-mark` (the first sentence is a statement), `question-link` (PR and issue numbers), and the length and option rules. Its options are missing.

### Bad 2: the question as it was first sent, on one line

```text
I need your answer for PR 767 (#12 encryption stats for admin and users). Until you answer, it stays open and unmerged, and nothing else waits on it. Both fix rounds are used up. Opus found one gap left: after a restore-plain run, an unlocked draft keeps its old plain copy on disk, and no count on the settings page, the admin page, REST or MCP shows it. What should I do?
Option "One extra round (Recommended)": The child adds a restored_backup count on every surface, with tests. Opus checks it again, then I merge.
```

It breaks `question-mark` (the first sentence is a statement), `question-link` (PR and issue numbers), `question-start` (one line only), `no-default`, and the length and label rules.

### Bad 3: no default

```text
Should the encryption stats ship while one number is still missing?
After the drafts are restored to plain text, an unencrypted backup copy can stay on disk, and no stats page counts it.
The rest of the stats are right.
Option "Add the count, then merge (Recommended)": one more fix and review.
Option "Merge now": the missing count becomes a follow-up task.
```

It breaks `no-default`: nothing says what happens if nobody answers.

## The fixed headings
Every reply template has these `##` headings, with these names and in this order. Kinds add their own
headings or `###` subheadings, but never rename, reorder or drop these:

1. `TL;DR`: 2 to 3 lines. What happened, then "Nothing needed from you." or "You need to do N things".
2. `What you need to do`: numbered steps (1, 2, 3), one action each, with a link or the exact words
   to type in a code span. Or "Nothing." The number of steps matches the TL;DR.
3. `Waiting for`: agents, sessions, CI runs and systems. Each with a link, what it is doing, and the
   expected time (or "not known"). Or "Nothing."
4. `Blocked on you`: only a decision or action that a human must do. Or "Nothing."
5. `Done`: what shipped, with PR and issue links, and the evidence: "checked" (you read it) or
   "not checked".
6. `Details`: optional and short. Leave it out when empty.

## Hard rules
Each rule can be checked by reading the reply.

1. **No context needed.** The first time a reply names a label (an issue or PR number, a task id
   such as Q1, T7 or S2), it has a link and 3 to 6 words saying what it is:
   `[#12 tool text wording](https://github.com/acme/sample-app/issues/12)`.
   On GitHub, `#12 (tool text wording)` also works, because GitHub links `#12` itself.
   In chat, always use the full link.
2. **Never write "unchanged" or "still open" alone.** Say what the item is, its state, and what
   happens next: "The margin question on #12 (tool text wording) has no answer yet. Its default
   applies on 2026-11-24."
3. **A question has all of these:** what is decided, in one sentence, in terms of what a user sees;
   each option, named by what it does, with what happens; the recommendation and why; what happens
   if nobody answers; and where to answer (a link and the exact words to type). Rule `no-default` checks the
   last part. Its first two lines say what the item is in plain words, what is wrong for him (a risk, or only a
   missing number), and what happens if he does not answer. For a decision
   about the repo, say what the owner sees (for example red checks). When only the owner knows the answer,
   write "Recommendation: none (only you know)". Never name options
   by letters only (A, B or C). Ask only what the owner alone can decide: money, secrets, deleting
   data, product behaviour the task does not decide.
4. **"Blocked" means a human.** Only a human decision or action goes under `Blocked on you`.
   Everything else (agents, sessions, CI, a hosting dashboard, a usage limit) is `Waiting for`, with a link,
   what it waits for, and the expected time.
5. **Same item, same words.** Copy how you named an item last time, and keep the order of the
   facts. Change only the part that changed. Every measured or reported number (a time,
   a count, a size, a price) says "checked" (you read it) or "not checked". Constants, dates
   and step numbers do not.
6. **Show, do not describe.** Link issues, PRs and runs. Put commands, ids, shas and exact text to
   type in code spans or code blocks. Use a table only for 3 or more comparable items. Write simple
   technical English: short sentences, lines under 160 characters.
7. **No slop, no emoji.** See the slop check. No model names in commit messages or PRs.
8. **A manual step** says what to click, where (a link), what it unblocks, and which automated
   route failed. Use the `owner-action` template.

## Slop check
Apply the writing skills that `reply-style.writingSkills` in `.claude/agent-kit.json` names, read from their
own files. They are not loaded on their own. When a writing skill and this skill disagree, this skill wins.
Example: a label explained in parentheses, `#12 (tool text wording)`, is allowed even when a writing skill
limits parentheses.

If the owner says he did not understand a reply, rewrite it in plainer words, then put it back into the template.

Process words listed in `reply-style.jargon` of `.claude/agent-kit.json` (such as `sha` or `PASS`) are flagged by
rule `jargon`: write the plain words it suggests. Put the question in the `Blocked on you` part only, not again in the
chat text before it.

Before you post, read the reply once as a stranger and check:
- Every label has a link and 3 to 6 words the first time.
- The TL;DR alone tells the owner whether he must act.
- Each step is one action he can do without asking you anything.
- No filler: no "I hope this helps", "great question", "seamless", "leverage", "delve", "it's worth noting".
- No hedging stacks ("it seems that it might"): state the fact, or write "not checked".
- No sentence repeats another one in different words.
- Nothing is announced and then not done ("I will now...").

Then run the lint. It flags bare labels, letter options, "unchanged", "blocked" next to a
non-human, "waiting for you", long lines, emoji, filler phrases, and missing or reordered headings:

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/reply-lint.mjs" reply.md              # a templated reply (headings are checked)
node "${CLAUDE_PLUGIN_ROOT}/scripts/reply-lint.mjs" --template reply.md   # force the heading checks
```

Fix every finding, then post.
