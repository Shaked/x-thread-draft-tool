# Writing Rules

A user keeps a private list of writing rules, and a draft can be checked against them. The plan is the comment ["Plan: writing rules, draft checks and rule tests"](https://github.com/Shaked/x-thread-draft-tool/issues/1053#issuecomment-8030557694) on issue #1053. All of it is built, and off for everyone until the admin turns the flag on: see "Turning it on" at the end.

## What exists

- **Flag `writing_rules`** (`server/admin/flags.js`): values `off` and `on`, chooser `admin`, no row seeded, so it reads as audience `admin` with `off`. Section "Writing rules" of `/admin/flags`. The REST routes, the MCP server and the web app read it.
- **Tables** (`db/migrations/028_writing_rules.sql`): `writing_rules`, one row per rule of a user, and `draft_rule_verdicts`, the answers to the question rules for one draft, one row per rule and judge (`judge` is `jev`, called by our server, or the client family of the AI app that answered). `writing_rules.test_result` holds one entry per judge too. Both go with the user, the answers also with the draft.
- **Sealing** (`server/data-crypto.js`): `ruleBody` is sealed for the user and the rule id (it has no draft, so its place has an empty draft id); `ruleVerdict` for the user, the draft and the rule's public id.
- **Rule format** (`src/utils/writingRules/format.js`, shared by the server and the browser): `checkRule(input, current)` returns the whole checked rule or throws a `RuleFormatError` that names the field. `RULE_LIMITS` holds every limit. A `regex` pattern is checked for its length only; whether it compiles is for `compilePattern`.
  - `min_posts` and `max_posts` count the thread, so their scope is always `thread`.
  - An example holds text only, so `no_image_with_quote` takes no `fail` example.
- **Presets** (`presets` on a rule; `rulesFor` and `presetsOf` in `format.js`): a rule names up to 5 kinds of writing it is for, such as "X thread, Hebrew". Names compare without case.
  - A rule with no preset is general: it applies to every kind of writing. Every rule saved before presets is general. There is no table and no migration: the field is in the rule body, and a preset exists while a rule names it.
  - A read or a check with `preset` uses the general rules and the rules of that preset. A check without it uses only the general rules, and lists the names in `presets` when the account has some. `GET /writing-rules` without it gives every rule, and the names with a count. A name that no rule has is 400 `unknown_preset` with the names.
  - On the REST `GET` routes the preset name is in the address, so it can reach the host's request log; rule text never does. A rule cannot name `*`, which `get_writing_rules` takes for every rule. An unknown-preset error names at most 30 presets.
  - Answers, versions, Jev and rule tests do not know presets: an answer belongs to a rule. An answer to a rule of a preset is accepted only in a check with that preset.
  - AI apps: `get_writing_rules` without `preset` gives the general rules and the preset names, so the rules of other kinds of writing cost no tokens; `"*"` gives all. `check_writing_rules` takes `preset`, and says so when it ran without one. The skill (`server/mcp/skills.js`, "Writing rules") says to read the rules with the preset that fits before writing and to check with the same one. The list of the four tools grew from 5,596 to 6,229 characters for this, and the line after a new draft from 180 to 231.
  - The web app does not show or choose presets yet (#1053 Task 10): "Check rules" in the editor runs the general rules, except on a locked draft, where the browser still runs every rule; the rule form keeps the presets of a rule as they are.
- **Default rules** (`src/utils/writingRules/defaults.js`): seven, in code, with the public id `default:<key>`. A row is written only when a user changes one. Raise a default's `version` when its text changes.
- **Patterns** (`src/utils/writingRules/pattern.js`): `compilePattern(pattern, ignoreCase)` is the only place that compiles a user's regular expression, with `re2js`, never JavaScript's `RegExp`. Lookahead, lookbehind and backreferences are refused. A compiled pattern over 1,000 steps (`programSize`) is refused too: the time of one search grows with that size, and `a{0,1000}` written 55 times and then `b`, ignoring case, took 35 s on a 4,000-character post. `\b` knows only English letters, so a Hebrew word is better found with `banned_words`. The slowest single search found under the limit took about 0.2 s.
- **Engine** (`src/utils/writingRules/engine.js`, pure, for the server and lazily for the browser): `runRules(rules, draft, { openMarks })` returns `findings`, `questions`, `counts`, `truncated` and `unfinished`.
  - A finding has the rule, the post (`post_index` from 1), UTF-16 offsets and the exact text. Something missing, or about the whole post or thread, has no offsets.
  - One check has 1 second in all, looked at between searches, and room for 200 findings. Patterns run last. A rule that ran out of either is in `unfinished` and never counts as passed.
  - `openMarks` are marks as `marksOf` gives them, or null when the `marks` flag is off.
  - `banned_words` with `match: 'word'` looks for a letter, digit or combining mark next to the word only on a side where the word itself has one, so a banned dash, `...` or emoji is found wherever it is. It reports the word without its Hebrew prefix, and the longest of two listed words that overlap. Any white space matches a space in a phrase.
  - `continuation_marker` with `required` never asks the last post of the thread for one. `no_bare_domains` knows a fixed list of common endings, without those that are everyday words (`me`, `link`). `bullet_style` does not take a long dash for a bullet.
- **Rule tests**: `runExamples(rule)` says pass or fail for each example of a mechanical rule, all within one time budget; `scoreExamples(rule, results)` counts `caught`, `missed`, `passed`, `false_alarms` and `unscored` (no answer) for any rule.
- **REST** (`server/routes/writing-rules.js`; details in `docs/agents/api.md` and `/api/openapi.json`): `GET /writing-rules` and `PATCH /writing-rules`. Private to the user, 403 for view-as and with the flag off (`writing_rules_off`).
  - Reading takes one statement and merges the defaults in. Examples come as counts unless `?examples=1`.
  - A change is up to 20 saves and deletes in one transaction, all or nothing, under a lock on the user's row, so two changes sent together cannot pass the limit of 100 rules. An unchanged save writes nothing and keeps the version. A real change raises the version and deletes the stored answers about that rule.
  - The row behind a changed default has a uuid that is never shown and never accepted. Deleting a default resets it: the row stays with an empty body and a higher version, so a version number never stands for two texts. The version of a default is the one in code plus the one of its row.
- **Checks and tests** (`server/routes/rule-check.js`):
  - `GET /drafts/:id/rule-check` runs the engine and gives every question with the stored answers. An answer is `current` while the rule version and a digest of the posts it is about (text, order, images, quoted post) are the same, else `outdated`.
  - `POST /drafts/:id/rule-check/verdicts` stores the answers of one judge, all or nothing, under the draft's row lock. The judge is the client family of the AI app, `web` or `api`; the caller cannot choose it. Evidence must be in the post. A lock deletes the answers of the draft.
  - `POST /writing-rules/check` checks loose text and stores nothing.
  - `POST /writing-rules/test` scores rules on their examples, at most 20 in a call and all within one second for the app's own rules. A judge gets the examples of a question without what each should give. Counts are kept in `test_result` with the rule version tested, not for an unchanged default, and a reset clears them.
- **Jev** (`server/judge/jev.js`, the only file that knows its API): TypeSafe's yes or no model, asked only when the caller asks. `POST /drafts/:id/rule-check/judge`, and `judge: true` on the check of loose text and on rule tests.
  - Key `TYPESAFE_API_KEY`, copied from 1Password to Vercel by the workflow "Sync secrets" (`docs/operations/secrets.md`). Without it these answer 503 `judge_off`, `judge_on` is false in `GET /writing-rules` and in a check, and all else works. The model is pinned.
  - It gives a probability and no words. 0.7 and up is `pass`, 0.3 and down is `fail`, between is `unsure`: never a pass, and the question stays in `unanswered`. A question that names `not_applicable` is asked twice, the second time whether that case applies.
  - A request holds only the text of the posts its questions are about, that an image or a quoted post is attached, and those questions. No title, picture, id or account. A one-post check sends one post, so Jev does not see what the thread explains elsewhere. A long thread takes more requests, at most 10 in a call, and then a question may see only some of the other posts.
  - Each post keeps its own result and digest, so one post can be judged again alone. `partial`: some posts in scope have no current result, or were judged next to posts that changed since (a source in the first post). The question stays in `unanswered` until the whole draft is judged again.
  - Jev is asked outside the transaction. Then the draft version, the lock and the rule versions are checked again, with the user's row and the draft's row locked, so a rule cannot change while its answer is stored; if one changed, nothing is stored. Any failure or incomplete answer is an error (502), never a pass, and only its name and code are logged. All within 10 seconds.
  - Limits (`server/judge/limits.js`, table `judge_calls`): 200 requests a day for a user and 2,000 for the app, counted before they are sent. A request refused because the app's day is full does not count for the user. Rows go after 8 days.
  - Quality is not measured yet, Hebrew included: TypeSafe's documentation does not name Hebrew. `scripts/judge-examples.mjs` scores the default questions on English and Hebrew examples; the workflow "Judge examples" runs it and reads the key from 1Password. Do this before the flag goes to anyone but the admin.
- **AI apps** (`server/mcp/rules-tools.js`): `get_writing_rules`, `edit_writing_rules`, `check_writing_rules` and `test_writing_rules`, over the REST routes above.
  - Listed and callable only while the flag is on for the account. The flag is read with the token, in the same statement; the list is then `cacheScope: 'private'`. Calls count for the rate limit either way.
  - Results are shorter than the REST answers: open questions in full, answered ones as a line, at most 50 findings, only the wrong examples of a test. The check never holds the draft's posts, only the words that broke a rule, cut at 100 characters. Rule examples come with `full: true`.
  - The last text part of a result says the next step in English and Hebrew, so an app that shows text only can do the two steps: read the questions, then send `verdicts`. `judge: true` asks Jev, and is offered only when `judge_on`. Each answer names its `judge`.
  - With the flag on, the result of `create_draft` and `create_thread_from_text` ends with a line that asks for the check. The skill names `get_writing_rules` and `check_writing_rules` for a connector that has them (part "Writing rules"). The server instructions do not name the tools: they are at their size limit.
  - Discovery: `docs/architecture/mcp-discovery.md`, "Tools behind a flag".
- **Web app** (`src/pages/WritingRulesPage.jsx`, `src/components/WritingRuleForm.jsx`, loaded when opened): `/settings/rules`, with a menu entry, while the flag is on for the account; with it off the path goes to the drafts.
  - The list groups the rules by category. A switch turns a rule on or off at once.
  - "Test rules" runs every rule that the app checks, on or off, on its saved examples, 20 in one request, and shows the counts and the wrong examples on each row. When the server can ask Jev, a second request sends the rules checked by an AI, on or off, with their examples to it, and a line under the button says so; without Jev they are only counted, as not tested. If a request to Jev fails, the results of the others stay, and a rule with no result says "Not tested".
  - `/settings/rules/new` and `/settings/rules/<id>` show the form, with only the fields of the chosen check. It reads the rule again when it opens and sends its `version`, so a change made elsewhere is never overwritten without asking. A user's own rule can be deleted, a changed default can be reset.
  - A form left without saving is kept in memory (`src/utils/writingRules/unsaved.js`) and is back when the rule is opened again, with a button to discard it. Closing or loading the page again drops it; the browser asks first while a form is kept (Safari on iPhone may not). Turning the rule on or off in the list does not make its kept form out of date.
  - `src/utils/writingRules/form.js` turns a rule into form fields and back, and puts an error of `checkRule` or of the server at its field.
  - Viewing as another user shows no rules and asks for none.
- **Check rules in the editor** (`src/components/RuleCheck.jsx`, `RuleCheckPanel.jsx`, loaded when opened; words in `src/utils/writingRules/check.js`): a button beside the Lock button while the flag is on, not on a published draft, in mark mode or on this browser's offline copy.
  - It saves pending edits, then shows the check: the app's findings by post, then each question with its answers and who gave them. An outdated answer shows no details. A tap on a row closes the panel and selects the words in the post.
  - A locked draft is checked in the browser with the engine. Only the rules are read from the server, no text is sent, and the questions are counted as not asked.
  - "Judge" asks Jev about the whole thread or one post. It shows only when the check answers `judge_on: true`, so not on a server without the key. A `partial` answer is never shown as passed: the panel says to judge the whole thread.

## Turning it on

Only the admin does these steps, on `/admin/flags`, section "Writing rules". No agent sets the audience to Everyone on Production.

1. Set the value to on and leave the audience at Admin only. Without the key for Jev, AI apps still answer the questions; "Judge", `judge: true` and "Test rules" for the rules checked by an AI do not work.
2. Copy the key for Jev from 1Password to Vercel (`docs/operations/secrets.md`). It counts from the next deployment.
3. Run the workflow "Judge examples" on `main` and read the scores for English and for Hebrew. If one language is poor, let AI apps answer the questions for it instead of Jev.
4. Try what only a person can: the rows about writing rules in `docs/operations/manual-tests.md`.
5. Look at the cost for AI apps in `docs/architecture/mcp-discovery.md`, "Tools behind a flag": the tool list grows by about a fifth.
6. Set the audience to Everyone. The skill already names the tools, for a connector that has them.

To turn it off again, set the value to off: the pages, the button and the tools go at once, and the rules stay stored.

## Tests of the whole

- `tests/e2e/writing-rules.spec.ts`: a phone and an AI app, on the real local API. The app signs in with OAuth, adds a rule and answers a question; the owner sees both, tests the rules and asks Jev; another account sees nothing. Jev is the stand-in of `npm run dev:api -- --fake-jev`, which fails a post that has `jev-fail` in it.
- `tests/api/mcp-writing-rules.test.js`: two accounts that both have the flag on.
