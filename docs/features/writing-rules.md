# Writing Rules

A user keeps a private list of writing rules, and a draft can be checked against them. The plan is the comment ["Plan: writing rules, draft checks and rule tests"](https://github.com/Shaked/x-thread-draft-tool/issues/1053#issuecomment-8030557694) on issue #1053. It is being built: this file says what exists.

## What exists

- **Flag `writing_rules`** (`server/admin/flags.js`): values `off` and `on`, chooser `admin`, no row seeded, so it reads as audience `admin` with `off`. Section "Writing rules" of `/admin/flags`. Nothing reads it yet.
- **Tables** (`db/migrations/028_writing_rules.sql`): `writing_rules`, one row per rule of a user, and `draft_rule_verdicts`, the answers to the question rules for one draft, one row per rule and judge (`judge` is `jev`, called by our server, or the client family of the AI app that answered). `writing_rules.test_result` holds one entry per judge too. Both go with the user, the answers also with the draft. Nothing writes them yet.
- **Sealing** (`server/data-crypto.js`): `ruleBody` is sealed for the user and the rule id (it has no draft, so its place has an empty draft id); `ruleVerdict` for the user, the draft and the rule's public id.
- **Rule format** (`src/utils/writingRules/format.js`, shared by the server and the browser): `checkRule(input, current)` returns the whole checked rule or throws a `RuleFormatError` that names the field. `RULE_LIMITS` holds every limit. A `regex` pattern is checked for its length only; whether it compiles is for the engine.
  - `min_posts` and `max_posts` count the thread, so their scope is always `thread`.
  - An example holds text only, so `no_image_with_quote` takes no `fail` example.
- **Default rules** (`src/utils/writingRules/defaults.js`): seven, in code, with the public id `default:<key>`. A row is written only when a user changes one. Raise a default's `version` when its text changes.
