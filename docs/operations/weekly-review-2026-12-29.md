# Weekly review of December 28, 2026

I checked [#1164](https://github.com/Shaked/x-thread-draft-tool/issues/1164) against [the reviewed commit](https://github.com/Shaked/x-thread-draft-tool/commit/47d91f70f9c0a65f1bacf3af475bea9b4aca061d) on **2026-12-29 UTC**. All repository, registry, upstream and Actions checks below use that date unless a historical date is given.

- The [product care guide](../../.claude/skills/product-care.md#protocols-and-packages) now matches all three installed pins. Two already match npm. Functions is three patch versions behind.
- [Twelve dependency decisions](#dependency-decisions) cover six proposals and six deferrals. No packages changed. Every bump waits for Shaked.
- [Three long product checks](#ci-timing) included reruns. Two later runs also exceeded 90 seconds on the first attempt in the same browser shard. That needs a separate speed fix.

## Client evidence

`node tests/eval/client-matrix.mjs --stale` returned **34 language rows** in the [matrix](../architecture/client-matrix.md), 20 English and 14 Hebrew. The two rows for server instructions and the two connection guide rows still carry 2026-11-26. Their unchecked cells retain their original dates. The count measures rows with at least one old unknown. It does not count failed clients.

The [server](../../server/mcp/server.js) sends instructions with both protocol paths. The [default-use tests](../../tests/api/mcp-default-use.test.js) exercise `2026-07-28` and `2025-11-25`, checking the save tools, draft URL, no-publish wording and Hebrew triggers. The [language test](../../tests/api/client-matrix.test.js) checks for Hebrew in the instructions. It cannot establish full translation or how a model responds to the text.

I compared [English setup](../agents/mcp.md#setup) and [Hebrew setup](../agents/mcp.he.md#הגדרה) with the sources below. The findings apply to both languages. Live sign-in and client behavior are `not checked` this week.

| Client | Server instructions and other evidence | Connection guide |
| --- | --- | --- |
| Claude web | [Anthropic](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) documents interactive connectors. Reading the instructions is `not checked`. | Individual Pro and Max users add a custom connector from Connectors, enter the endpoint and check the OAuth method. Organization setup depends on permissions. |
| Claude Desktop | The [same documentation](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) includes Desktop among remote connector clients. Instructions and this app’s views remain `not checked`. | Registration uses the remote connector. The exact on-device menu and separate mobile steps remain `not checked`. |
| Claude Code | [Claude Code MCP guide](https://code.claude.com/docs/en/mcp) confirms that server instructions load with tool search, prompts become commands and resources can be read. | The HTTP add command and `/mcp` authentication path in both guides agree with the documentation. |
| ChatGPT | [The owner’s November 21 observation](https://github.com/Shaked/x-thread-draft-tool/issues/357) covers the Hebrew thread view. Reading instructions and rendering other views remain `not checked`. | [OpenAI’s current Plugins flow](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) starts at Plugins, then the plus button and **Add custom MCP server**. Enter the endpoint, choose authentication, review the warning and create the plugin. Permissions vary by workspace. The unconditional Developer Mode step is stale in both guides and [the settings hint](../../src/utils/connectApps.js). |
| Grok | [#1076](https://github.com/Shaked/x-thread-draft-tool/issues/1076) records a previously cached tool list. Reading instructions is `not checked`. | [Grok’s connector guide](https://docs.grok.com/grok/connectors) now confirms both recipes. From `grok.com/connectors` choose **New Connector**, then **Custom**, enter the server URL and authenticate. The result of [the live check](manual-tests.md) is still `not checked`. |
| Codex CLI | [Upstream source](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/codex-mcp/src/rmcp_client.rs#L1176-L1191) uses instructions for a regular MCP server’s namespace. [Connector metadata can take precedence](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/codex-mcp/src/rmcp_client.rs#L1153-L1159). The released client and this connection remain `not checked`. | [The CLI source](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/cli/src/mcp_cmd.rs#L469-L503) supports `--url` and can start OAuth at add time. Use `codex mcp login x-thread` if login is still needed. |
| Generic MCP client | Client-specific behavior is `not checked`. | The [original scope](https://github.com/Shaked/x-thread-draft-tool/issues/372) names specific apps. Both guides have the endpoint and no generic setup recipe. |

**ממצאים למדריך בעברית.** התיעוד של Grok מאשר את שלבי החיבור. ההתחברות בפועל עדיין לא נבדקה. ב־ChatGPT מתחילים ב־Plugins, לוחצים על הפלוס ובוחרים ב־Add custom MCP server. ב־Codex CLI ייתכן שתהליך ההזדהות יתחיל כבר בזמן הוספת השרת.

**Follow-up for the guides.** [The bilingual test](../../tests/unit/connect-guide.test.js#L81-L88) requires the exact old disclaimer that the Grok steps were never read from xAI’s documentation. Updating that assertion needs separate approval under the [weekly rules](weekly-review.md). Change both recipes and the dated evidence together, retaining the check for equivalent steps and the separate live verification. Review the settings hint in the same product discussion. This review leaves the guides, [machine facts](../../tests/eval/discovery/clients.json), tests and matrix unchanged.

## Dependency decisions

The [manifest](../../package.json) and [lockfile](../../package-lock.json) agree on the installed versions below. `npm outdated --json` on December 29 confirmed seven patches, four minors and one major. PostHog advanced from the December 28 report’s 1.467.13 to 1.467.14. The two mentions of Functions represent one update.

`npm audit --json` returned zero critical, high, moderate or low findings for the installed tree. The [npm bulk advisory API](https://docs.npmjs.com/cli/v11/commands/npm-audit/#bulk-advisory-endpoint) also returned no entries for the 14 direct packages checked, including both MCP pins, every listed current and candidate version and both PostHog targets. Future resolved dependency trees remain `not checked`. Repeat the audit on each proposed lockfile.

Proposed means worth preparing for owner review. Deferred means hold at the current version. The checks in the last column apply to a future upgrade.

| Package and release notes | Installed → candidate | Decision and reason | Checks before adoption |
| --- | --- | --- | --- |
| [PGlite](https://github.com/electric-sql/pglite/blob/main/packages/pglite/CHANGELOG.md) | 0.6.3 → 0.6.4 | Defer. The release adds consumer guidance to the package. | Embedded database setup, migration and API suites. |
| [Vercel Blob](https://github.com/vercel/storage/blob/main/packages/blob/CHANGELOG.md) | 3.0.0 → 3.0.1 | Propose. Native Node APIs replace several runtime dependencies. | Image upload, private reads, deletion and deployed storage smoke. |
| [Vercel Functions](https://www.npmjs.com/package/@vercel/functions/v/4.0.8) | 4.0.5 → 4.0.8 | Propose. The published package changes only its manifest and changelog, moving `@vercel/oidc` from 6.0.5 to 6.0.8. | Database pool lifecycle, background writes, share views and deployment identity smoke. |
| [Vite React plugin](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/CHANGELOG.md) | 6.3.1 → 6.4.0 | Defer. The new experimental SSR transform is opt-in. The app’s [Vite config](../../vite.config.js) does not enable it. | React transform, hot reload and production build. |
| [Ajv](https://github.com/ajv-validator/ajv/releases/tag/v8.21.0) | 8.20.0 → 8.21.0 | Propose. Fixes reference evaluation and validation of object keys that overlap JavaScript built-ins. | Both MCP schema fixtures, valid responses and rejection cases. |
| [globals](https://github.com/sindresorhus/globals/releases/tag/v17.15.1) | 17.15.0 → 17.15.1 | Propose. The patch restores generated files missing from the prior release. | Clean installation and ESLint across browser and Node code. |
| [jscpd](https://github.com/kucherenko/jscpd/releases/tag/v5.5.0) | 5.4.4 → 5.5.0 | Defer. Globs, paths and duplicate counts can change. | Compare `npm run dup` on identical files, preserving the gate. |
| [jsdom](https://github.com/jsdom/jsdom/releases/tag/v31.3.0) | 29.1.1 → 31.3.0 | Defer. Two majors change Node requirements, DOM behavior and image handling. | See [compatibility](#jsdom-compatibility). |
| [Knip](https://github.com/webpro-nl/knip/releases/tag/knip%406.59.0) | 6.56.2 → 6.59.0 | Defer. [6.57](https://github.com/webpro-nl/knip/releases/tag/knip%406.57.0) and [6.58](https://github.com/webpro-nl/knip/releases/tag/knip%406.58.0) also change script and configuration discovery. | Compare `npm run knip` findings on the same tree, retaining current exclusions. |
| [PostHog](https://github.com/PostHog/posthog-js/blob/main/packages/browser/CHANGELOG.md) | 1.467.8 → 1.467.14 | Defer. Changes to redaction, referrers, session storage and property filtering warrant a privacy review. | Monitoring consent, redaction, network destinations and bundle size. |
| [RE2JS](https://github.com/le0pard/re2js/releases/tag/2.13.1) | 2.13.0 → 2.13.1 | Propose. Reduces copying while processing pattern prefixes and character classes. | Writing rules with valid, rejected and Hebrew patterns, in the editor and API. |
| [Vite](https://github.com/vitejs/vite/blob/main/packages/vite/CHANGELOG.md) | 8.4.4 → 8.4.6 | Propose. Asset inlining, CSS updates and preview host configuration received fixes. | Build, preview, service worker, asset URLs and browser tests. |

I compared the published Functions packages with `npm diff --diff=@vercel/functions@4.0.5 --diff=@vercel/functions@4.0.8` for `CHANGELOG.md` and `package.json`. The [repository changelog](https://github.com/vercel/vercel/blob/main/packages/functions/CHANGELOG.md) only reached 4.0.1.

### jsdom compatibility

[Version 30](https://github.com/jsdom/jsdom/releases/tag/v30.0.0) requires Node `^22.22.2 || ^24.15.0 || >=26.0.0` and changes computed lengths and CSS serialization. [Version 31](https://github.com/jsdom/jsdom/releases/tag/v31.0.0) switches the optional image and canvas backend to `@napi-rs/canvas`. [31.3](https://github.com/jsdom/jsdom/releases/tag/v31.3.0) also narrows direct XPath construction. The project declares neither canvas backend. The CI major alone cannot confirm the required minor.

Before a dedicated upgrade, record the resolved Node versions and compare the same complete unit suite on both trees. Check computed styles and contrast, dialog focus, selection and clipboard behavior, and image decoding against Chromium. Keep existing assertions and budgets. No candidate was installed.

## CI timing

The [weekly sample](https://github.com/Shaked/x-thread-draft-tool/issues/1164) covers 84 product and 42 documentation merges. I counted 27 product CI runs above 90 seconds. Product CI was the only stage above its p90 limit. Its median fell by 25 seconds to 81 seconds, while p90 reached 110 seconds against 90. Documentation CI p90 equaled its 120-second limit. Product total p90 also equaled its 150-second limit.

I read the GitHub Actions runs on each PR’s merged head, including earlier attempts. The [existing calculation](../../scripts/speed-metrics.mjs#L80-L116) compares Tests, Security, CodeQL and Net lines. It chains a job to the last job in its workflow that completed by its creation time. The longest sum of job runtimes sets measured CI. The timestamps alone cannot establish which jobs depend on each other.

**CI waiting** is elapsed time from first workflow creation to last update minus measured CI. It includes waits for runners, gaps and rerun delays. The weekly **Waiting** column also includes smoke queue time. Merge wait is separate.

| Product PR | Measured Tests chain in seconds | CI execution | CI waiting | CI elapsed | Weekly waiting including smoke |
| --- | --- | ---: | ---: | ---: | ---: |
| [#1155](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52201534735) | [Checks](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52201534735/job/161424205187) 40 + [changelog pictures](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52201534735/job/161424525084) 33 + [E2E 2/4 rerun](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52201534735/job/161425156647) 72 | 145 | 79 | 224 | 87 |
| [#1070](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51619562593) | [E2E 1/4](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51619562593/job/159551719264) 71 + [unit 2/6 rerun](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51619562593/job/159554511528) 69 | 140 | 241 | 381 | 247 |
| [#1038](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51278473207) | [E2E 1/4](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51278473207/job/158400024740) 68 + [unit 2/5 rerun](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51278473207/job/158404683905) 68 | 136 | 438 | 574 | 486 |
| [#1042](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51281891819), at the median | [E2E 3/4](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51281891819/job/158411327628) 81, first attempt | 81 | 14 | 95 | 28 |

For the three longest product runs, the rerun at the end of each chain also finished last. On #1042, shard 3 had the longest execution time, while [shard 2](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51281891819/job/158411328116) started later and finished last. On #1155, the final job accounted for 72 of the 145 measured seconds.

- **#1155** failed the [keyboard post reorder case](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52201534735/job/161424204897) and the [unit file budget](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52201534735/job/161424205007) for `WritingRulesPage.test.jsx` at 5,107 ms. The final E2E job spent 49 of its 72 seconds executing tests.
- **#1070** had 831 passing tests in the [initial unit shard](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51619562593/job/159551719335). `admin-schema.test.js` took 5,471 ms against the 5,000 ms limit.
- **#1038** had 937 passing tests in the [initial unit shard](https://github.com/Shaked/x-thread-draft-tool/actions/runs/51278473207/job/158400024575). `plaintext-leak-scan.test.js` took 5,162 ms against the same limit.

### What still runs long

None of the three unit files accounted for a rerun in the following December 28 sample. E2E execution can still exceed the CI limit on the first workflow attempt. All times below are seconds. The E2E step is part of the job time.

| Product PR | Longest job | E2E step | CI execution | CI waiting |
| --- | --- | ---: | ---: | ---: |
| [#1159](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52207502100/job/161443314840) | E2E 3/4 | 60 | 83 | 12 |
| [#1161](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52209681926/job/161450428059) | E2E 2/4, Copy menu case passed on retry | 81 | 104 | 7 |
| [#1160](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52211685141/job/161456849028) | E2E 1/4, 167 passed | 65 | 93 | 19 |
| [#1162](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52215593690) | E2E 1/4 and 2/4 tied | 64 and 68 | 88 | 8 |
| [#1166](https://github.com/Shaked/x-thread-draft-tool/actions/runs/52409278203/job/162116986548), after the snapshot | E2E 1/4, 168 passed | 79 | 111 | 8 |

**What each browser shard receives.** I listed Chromium tests with the [workflow’s weights](../../.github/workflows/tests.yml#L204-L212) on the reviewed tree, which has the same browser tests and configuration as [#1166](https://github.com/Shaked/x-thread-draft-tool/commit/e2152b1398e439d5c31ffc85ab4bf32f0bc4cc03). Playwright listed 168, 91, 139 and 111 cases. Shard 1 takes all 32 cases from [draft-marks](../../tests/e2e/draft-marks.spec.ts) after 136 other cases in the list. Shard 2 takes all 25 from `mark-brush`. The [two serial suites](../../tests/e2e/draft-marks-kit.ts#L78-L109) still fall on separate shards. [#1160](https://github.com/Shaked/x-thread-draft-tool/commit/28537c0bce21ec159949aa5792df7adbe57a8e68) had one fewer case in `draft-marks`. Counts show the distribution. They cannot tell us how long each file took.

**Speed follow-up.** The same step on shard 1 led two over-limit merges without a failed test (#1160 and #1166). The other three browser jobs took 65–88 seconds on #1160 and 77–92 on #1166. That meets the [daily check’s repeated-stage criterion](../../.claude/skills/daily-check/SKILL.md#slow-merges). Measure how long the serial suite keeps the last worker busy before changing the distribution. The [previous lock contention](../plans/speed.md) required both files in one shard. The diagnosis belongs in a separate speed fix under [#306](https://github.com/Shaked/x-thread-draft-tool/issues/306). No new speed issue, thresholds, tests or measurement changes.

## Node compatibility

The unchanged [metrics test](../../tests/api/metrics-record.test.js#L176-L186) uses a request nested 100,000 levels deep to exercise the [fallback for sizing failures](../../server/mcp/server.js#L193-L200). On Node 24.20.0, [the estimator](../../server/mcp/token-estimate.js#L28-L34) threw `RangeError` on that input. On Node 26.15.1, it returned 50,008 input tokens. [V8 documents deeper serialization](https://v8.dev/blog/json-stringify) with its iterative fast path.

All 36 metrics tests passed on Node 24.20.0. The local Node 26 run failed that one assertion out of 5,233 tests. The request still succeeded, but the server could now measure it. Before a future runtime change, check the fallback with a reproducible serialization failure on both versions. The existing tests, limits and CI runtime remain unchanged.

## UI and tooling

- [UI design](../../.claude/skills/ui-design.md), [tokens](../../src/styles/tokens.css), [logo styles](../../src/ui/Logo.css) and [Thread Studio](../../DESIGN.md) agree on 24 and 48 px logo sizes. The tokens provide a 44 px minimum touch target and a 64 px header. The [sign-in copy](../../src/components/LoginPage.jsx#L97) still contains the guide’s known “Please try again” exception. No rule or visual change. Live device fit and the subscription-based style evaluation are `not checked`.
- [Reply fixtures](../../.github/workflows/reply-lint.yml#L29), [comment checks](../../.github/workflows/reply-lint-comments.yml#L36) and [janitor](../../.github/workflows/janitor-weekly.yml#L74) use `templated-responses-v0.1.6`. The [upstream plugin manifest](https://github.com/Shaked/ai/blob/12ca1c1299c81ec1b2bff074d8296ef25992c0a2/plugins/templated-responses/.claude-plugin/plugin.json) says 0.2.0 and [the tag](https://github.com/Shaked/ai/tree/templated-responses-v0.2.0) exists. Defer the pin until the reply fixtures are checked against it.
- The local `claude plugin list --json` shows enabled `pstack@shaked-ai-deps`, version `0.15.48+ai-deps.2613dbc5cbd55bf0`. It lacks the exact `pstack@cursor-plugins` entry requested by [the weekly review procedure](weekly-review.md). Equivalence is `not checked`. No matching open issue appeared in the [repository search](https://github.com/Shaked/x-thread-draft-tool/issues?q=is%3Aissue+is%3Aopen+pstack). Flag the source mismatch for the maintainer. No plugin installation or policy change.
- The product checklist records the [protocol](../../.claude/skills/product-care.md#protocols-and-packages), [Node and Telegram sources](../../.claude/skills/product-care.md#platform). The project’s live runtime, database and storage settings remain `not checked`. The official Node list alone does not authorize a runtime change.

## Reproduction

The following commands use the reviewed checkout. The focused Vitest selection passed **605 tests in 12 files**. Discovery and format checks passed with the current fixtures. The audit and version lookups used the public npm registry without account credentials.

```sh
node tests/eval/client-matrix.mjs --stale
npm run eval:contract
node_modules/.bin/vitest run --maxWorkers=2 tests/api/metrics-record.test.js
for shard in 1 2 3 4
do
  CI=1 PWTEST_SHARD_WEIGHTS=126:94:136:100 node_modules/.bin/playwright test \
    --project=chromium --list --shard="$shard/4" --reporter=list
done
npm audit --json
npm outdated --json
npm view @modelcontextprotocol/ext-apps version
npm view @modelcontextprotocol/sdk version
npm view @vercel/functions version
node_modules/.bin/vitest run --maxWorkers=2 \
  tests/api/{client-matrix,mcp-default-use,mcp-schema,mcp-language}.test.js \
  tests/unit/{connect-guide,design-tokens,contrast,ui-components,weekly-review-check,weekly-review-workflow,speed-metrics,xLength}.test.js
```
