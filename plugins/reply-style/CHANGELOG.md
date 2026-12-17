# Changelog

## 0.3.10

- The owner-marker comment now says that no repository script writes the marker file, since the dispatcher's tick script was removed in the dispatcher-board move. Until something writes it, the question hooks stay off; the behaviour is unchanged.

## 0.3.9

- The question lint no longer refuses a real question. `fill-in-label` refuses a label only: a word or up to five words then a colon at a line start (`Item:`, `Context:`, `What is wrong for you:`), or `Your answer is needed`, in any letter case (`risk:` and `YOUR ANSWER IS NEEDED` fail too). A label line fails even when it ends in `?`. A plain question such as "What is wrong with keeping the old export format?" has no label and passes.
- `question-mark` accepts a first sentence that ends in `?` and a closing quote or bracket (`Should the label say "Save?"`). A period inside quoted text does not end the sentence (`Should the button say "Save now." instead of "Save draft"?`, golden `good-6`). A closing quote after the question mark is followed by more text (`Should the label say "Save?" The old label confuses people.`, golden `good-7`).
- `question-link` checks the option lines too: an option with an issue number or a link fails.
- Goldens `good-4`, `good-5`, `good-6` and `good-7` are real questions that pass. `bad-label-what-is-wrong`, `bad-label-default-line`, `bad-label-question`, `bad-label-lowercase`, `bad-answer-needed-caps` and `bad-option-link` are the new failing cases. The repository's reply-style operations page lists every question rule.

## 0.3.8

- The question lint (kind `question`) has three rules. `fill-in-label` refuses a form label at a line start (`Item:`, `Context:`, `Risk:`, `Question:`, `Options:`, `Your answer is needed`, `What is wrong`). `question-mark` refuses a question whose first sentence does not end with `?`. `question-link` refuses an issue or PR number, or a link, inside the question: the link goes in the chat line before it.
- The question goldens are rewritten to pass the new rules. `good-2` is the rewrite of the CLAIM question, `bad-claim-question` the question as it was first posted.
- The reply-style skill has an "Owner questions" section with three good and three bad questions in full. The hook's refusal message points to it. A test checks that the section's text is the fixture text and that each example gets its verdict.
- The dispatcher page lists the five kinds of choice that go to the owner. Everything else is a `[dispatcher] DECISION` comment, not a question. A test pins the list.

## 0.3.7

- The lint has a rule `follow-up-issue`: a reply line that says "follow-up" and "none started" with no issue link fails. Every follow-up becomes an issue, so the dispatcher's picker can read it (the dispatcher's start rules are in the repository's dispatcher page).

## 0.3.6

- The question hook lets a malformed question entry through (exit 0): a `null` or non-object entry in `questions`, and a non-object option, are skipped. A well-formed question still exits 2 when it fails the lint.

## 0.3.5

- Hooks for owner questions, for the dispatcher only (a session with the owner's marker file; task sessions are not checked). Both fail open.
- A `PreToolUse` hook on the question tool (`AskUserQuestion`) lints each question and its options before it is shown (`scripts/question-hook.mjs`). A failing question exits 2 with the failing rules, so the session rewrites it.
- The lint has a kind `question`, with three rules: `question-start` (two lines of 4 or more words, the first not a label), `option-effect` (each option says its cost or effect in 4 or more words) and `long-question` (a question over 400 characters, an option over 200). `no-default` checks the question text for "If nobody answers".
- A Stop hook (`scripts/no-repeat-stop.mjs`) sends a reply back once when its text restates a question asked with the question tool in the same turn ("no repeat"). One-line replies and `PUSHED`/`BLOCKED` last lines are exempt.
- The marker file is `REPLY_STYLE_OWNER_MARKER` when set, else `~/.claude/reply-style-owner`; the dispatcher's tick script writes it.

## 0.3.4

- The comment lint checks a comment that starts with `[dispatcher]`: the template rules when it has a `## ` heading, the word rules otherwise.
- New rule `jargon`: a term listed in `reply-style.jargon` (for example `sha`, `PASS`, `gate met`) is flagged, with the plain words to write instead. Whole words, exact case, code spans skipped. Config: a list of `{ "term", "plain" }` objects.
- New rule `no-default`: a question under `Blocked on you` (a `?` line, or an `Options` or `What is decided` part) must say what happens if nobody answers.
- The skill lists both rules in "Before you send" and says what a question's first two lines state.

## 0.3.3

- The changelog lint has a rule `changelog-news`: the title and the first line must not name a failure (a 4xx or 5xx code, "failed", "fails", "error", "broken", "crash") and must not use a word from the new setting `reply-style.changelogJargon`.

## 0.3.2

- The handoff template tells a session to post owner-only items as `## Blocked on you` on the task issue; the dispatcher or the owner adds the owner label.

## 0.3.1

- The lint counts words of any script: a label description in Hebrew, Arabic or CJK counts its words like Latin ones (rule `bare-label`). Latin rules are unchanged.

## 0.3.0

- The handoff template has a `## Models` section for who did what, and a last line `RELEASE` for task queues that use claims (leave it out otherwise).
- The status report, handoff and skill say that a "Waiting for" item for an agent session shows its session link (rule `session-link`).
- The skill lists every rule by name; its lines are under 160 characters.
- Golden fixtures cover every lint rule, including the changelog and Telegram shapes. A test lists the rules and fails when one has no failing fixture.
- The handoff template's `RELEASE` note says when to keep the line. The skill says what to run when `${CLAUDE_PLUGIN_ROOT}` is not filled in.
- `examples/` holds two GitHub workflows to copy: lint a PR body, lint agent comments.

## 0.2.2

- The lint reports `session-link`: a "Waiting for" item that names a session needs its session link. `RULES` lists every rule name.
- `--config <file>` with a file that does not exist exits 2 and prints the path; it no longer falls back to the defaults.
- A line matched by `allowLines` skips only the label and word checks; option letters, length, emoji and filler are still checked on it.
- `--config` with no path exits 2. The hook warning now says the check was skipped.
- `main()` is exported from the lint, the Stop hook and the comment lint, so a project can wrap them.

## 0.2.1

- The plugin folder has a LICENSE file (MIT), a copy of the repository licence.

## 0.2.0

- The reply-style skill and its five templates (status report, owner question, handoff, owner action, incident).
- The reply lint reads `.claude/agent-kit.json` for the owner's name, the humans, the allowed lines, the line length, the changelog areas and the project templates.
- A Stop hook checks the reply at the end of each turn when `REPLY_STYLE=owner` is set.

## 0.1.0

- Empty plugin shell: manifest, README and changelog.
