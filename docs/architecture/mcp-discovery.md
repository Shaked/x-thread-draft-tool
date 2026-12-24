# MCP tool discovery score

Question it answers: when a user writes a phrase, which tool would an AI app pick from our tool names, titles and descriptions? It runs offline, is deterministic and costs nothing. Code: `tests/eval/discovery/score.mjs`. Corpus: `intents.json` (25 intents, English and Hebrew). Floors: `baseline.json`. Client facts: `clients.json`. Test: `tests/api/mcp-discovery.test.js`, run by `npm test`.

## Reading the table

Run `node tests/eval/discovery/score.mjs` to print the table. Each row is one intent, language and mode:

- `top1`: phrases whose expected tool ranked first, out of the phrases in that row.
- `top3`: phrases whose expected tool ranked in the first three.
- `margin`: for each phrase, the best expected tool's score minus the best other tool's score. The row shows the lowest margin. A negative margin means another tool wins.
- `negatives`: the highest score any write tool gets for a question that needs no write. Lower is better.

The scoring is BM25 (k1 1.2, b 0.75) over one document per tool: the name split on `_`, the title and the description. Hebrew text is normalised (Hebrew vowel points removed; a Hebrew token of 3 or more letters that starts with a prefix letter ו ה ב ל מ ש כ is also indexed without that letter). In the `with_instructions` mode, the sentences of the server instructions that name a tool are added to that tool's document. The `tools_only` mode is the safe case for clients that do not read instructions. Both modes run for every client, and the admin pool (normal and admin tools together) runs in both modes too.

## Rules for the baseline

- The test fails when a row's `top1`, `top3` or `margin` falls below its floor, when a negative's write score is above its threshold, when a positive phrase misses the top 3 and is not in `known_failures`, or when an admin tool ranks first for a normal phrase without a `known_failures` entry.
- Later PRs may only **raise** floors and **remove** known failures. The test reads only the current file. The Opus reviewer checks in the PR diff that no floor went down and that no known failure was added to hide a regression.
- Corpus statistics are frozen in stats.json, so a text change moves only that tool's scores. Refresh only when a tool is added or removed, or with owner approval, re-recording all floors in that PR.
- `--record` never rewrites `stats.json`. `node tests/eval/discovery/score.mjs --refresh-stats` rewrites it and re-records every floor in one go, and prints the before and after tables for the PR. It lists every floor it would lower and refuses to write unless `--allow-lower` is passed or the number of tools changed. A token that is not in `stats.json` gets df=1 (a new word counts as rare).
- To raise a floor after a fix, run `node tests/eval/discovery/score.mjs --record` and commit the new `baseline.json`. `--record` refuses to lower any floor or raise a threshold unless `--allow-lower` is also passed; say in the PR why it was needed. Check the diff: every number must be the same or higher, and removed known failures must be phrases that now pass.
- Adding phrases is allowed. A new phrase that misses the top 3 must either be fixed or added to `known_failures` with a reason. Do not change expected tools to make a phrase pass.
- Known failures carry `kind`: `top3` (missed the top 3) or `admin_first` (an admin tool ranks first for a normal phrase in the admin pool).

## Tools behind a flag

The four writing rules tools (#1053) are listed only for an account with the flag `writing_rules` on, so they are not in the normal pool and its floors do not know them. The list with them is scored apart: `node tests/eval/discovery/rules.mjs`, phrases in `rules-intents.json` (added to the normal corpus), statistics in `rules-stats.json`, floors in `rules-baseline.json`. The rules for the baseline above hold here too. `--record` rewrites both files and refuses to lower a floor without `--allow-lower`.

Recorded 2026-12-24, top-1 / top-3 / all phrases. "Taken" counts the normal phrases for which a writing rules tool ranks first.

| Mode | Language | Normal phrases, normal list | Normal phrases, with the four | Taken | Phrases about rules |
|---|---|---|---|---|---|
| with_instructions | en | 72 / 87 / 110 | 69 / 87 / 110 | 1 | 12 / 13 / 16 |
| with_instructions | he | 50 / 75 / 110 | 50 / 75 / 110 | 2 | 10 / 13 / 16 |
| tools_only | en | 72 / 87 / 110 | 69 / 88 / 110 | 1 | 12 / 13 / 16 |
| tools_only | he | 51 / 74 / 110 | 51 / 74 / 110 | 2 | 10 / 13 / 16 |

Adding the four to the normal list changes the statistics of every tool, so before the flag goes to everyone (or the flag is removed) read this table: the normal floors would have to be recorded again.

## Clients

`clients.json` lists what each AI app shows (server instructions, prompts, resources, UI views, tool title), and the supported languages. Every value is `true`, `false` or `"not checked"`, with a source URL that was read (a page, or an issue that records what Shaked saw). A value stays `"not checked"` until such a source states it. The test checks its shape. Negative thresholds are ceilings: a negative passes when its best write-tool score is at or below the threshold.

## Per client and format eval (#365)

- Per client: each client is scored in `with_instructions` when its `reads_instructions` is `true`, else in `tools_only` (the safe case, also for `"not checked"`). The test prints one row per client and language and fails when a client is below the floors of its mode. These floors are the baseline above; there is no second baseline.
- Format eval (`format.mjs`): for each client, the text it is sent (instructions, tool descriptions, prompt descriptions and messages, the skill, and the thread result as markdown) must have no code fence except the fence around the user's own text in a prompt and one "Post text to copy:" block, must keep the user's Hebrew byte for byte and add no direction marks, and must fit its length limit. A part the client is known not to read (`false`) is skipped for it. Pass or fail, no floors.
- The client and language matrix is `docs/architecture/client-matrix.md`.
