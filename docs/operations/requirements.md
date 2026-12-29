# Standing requirements and their weekly check (#806)

One row per standing requirement. The weekly janitor workflow runs `scripts/requirements-drift.mjs`, which reads the JSON
block below, measures each number for the last 7 days from GitHub (GET calls only, no model), writes the report to
the run's summary, and opens or updates one issue labelled `task` when a row fades. A session never lowers a floor; a floor changes only in a pull
request that Shaked reads.

Rows with check `none` are listed in the summary every week until a check exists or Shaked removes the requirement. They open no issue: the same four rows did so every week, with nothing to do.
Rows with no number (`not counted`) are not findings; their check is named. A retired row (a `retired` field in the JSON block) is never measured and never a finding; its id is not reused.

| ID | Requirement | Dated source | Enforced by | Number | Floor | Why this floor |
|---|---|---|---|---|---|---|
| R1 | Visible change has a Screenshot line, a `Screens: /<route>` line, or "not needed, reason" off a page | [#628](https://github.com/Shaked/x-thread-draft-tool/issues/628), rule in [changelog.md](./changelog.md) | `scripts/changelog-check.mjs` | visible merges without the line | at most 0 | The fade [#805](https://github.com/Shaked/x-thread-draft-tool/issues/805) describes; any miss is a finding. |
| R2 | Every merge adds one changelog file | [AGENTS.md, Shipping, 2026-11-10](https://github.com/Shaked/x-thread-draft-tool/commit/75951ead); no quote of Shaked's words found | `.github/workflows/changelog-check.yml` | merges without a changelog file | at most 0 | AGENTS.md makes it part of every PR. |
| R3 | Every task posts CLAIM before its HANDOFF (retired 2026-12-04, Shaked dropped the CLAIM comment) | [#154](https://github.com/Shaked/x-thread-draft-tool/issues/154), updated 2026-12-04 with Shaked's yes (no quote of his words found) | none | not counted | none | Retired, not counted: [decision note](https://github.com/Shaked/x-thread-draft-tool/issues/778#issuecomment-7426191136); [#818](https://github.com/Shaked/x-thread-draft-tool/issues/818) removed it from the rules and the board. The id R3 is not reused. |
| R4 | A follow-up in a HANDOFF is filed as an issue and linked | [dispatcher.md, Start and slots, step 5, 2026-12-04](https://github.com/Shaked/x-thread-draft-tool/commit/715d89a6); no quote of Shaked's words found | none | follow-up lines with no `#n` link | at most 0 | [#776](https://github.com/Shaked/x-thread-draft-tool/issues/776) found at least 5 such lines. |
| R5 | Agent comments to the owner pass the templated-responses lint | [#777](https://github.com/Shaked/x-thread-draft-tool/issues/777), Shaked, 2026-12-04 | `.github/workflows/reply-lint-comments.yml` | agent comments to the owner since the cutover that fail the lint | at most 0 | One such comment is the repeat Shaked complained about. |
| R6 | A session that needs Shaked asks with the question tool | [#653](https://github.com/Shaked/x-thread-draft-tool/issues/653), Shaked, 2026-12-03 | none | not counted | none | The question tool call is not visible in GitHub. |
| R7 | A free slot is filled, or its health line says why | [#776](https://github.com/Shaked/x-thread-draft-tool/issues/776), Shaked, 2026-12-04 | `evals/test_dispatcher_board.py` in Shaked/ai (dispatcher-board, stack) | health lines under full with no reason | at most 0 | An empty slot with no reason is the gap #776 describes. |
| R8 | Every Handoff has a Models section | [reply-style.md, Models, 2026-11-26](https://github.com/Shaked/x-thread-draft-tool/commit/193fcccc); no quote of Shaked's words found | none | Handoffs with no `## Models` or `### Models` heading | at most 0 | The stack's reply-style skill requires it on every Handoff. |
| R9 | Never-list items are denied or stopped | [permission-policy.md](./permission-policy.md) section 3, dated 2026-12-02 in #653 | `tests/unit/permission-policy-hook.test.js` | not counted | none | A denied command writes nothing to GitHub. |
| R10 | Opus judges every pull request before merge | [stack-models.md, validator role (was AGENTS.md, Models), 2026-11-14](https://github.com/Shaked/x-thread-draft-tool/commit/c99f9398); no quote of Shaked's words found | none | not counted | none | The review is a session step with no file. |
| R11 | Product code grows only with `Implements #n Task n` | [AGENTS.md, Shipping, net lines, 2026-11-14](https://github.com/Shaked/x-thread-draft-tool/commit/275454ad) | `tests/unit/net-lines.test.js` | not counted | none | `scripts/net-lines.mjs` fails the PR in CI. |

## Reading the weekly report

The report gives the number of Handoffs examined and the number of agent comments sent to the reply hook. A zero in R4, R5 or R8
counts only misses among those inputs. An unmeasured row says `not counted`. The [December review](./requirements-drift-1165.md)
explains the available evidence for R4, R6, R8 and R10. The standing requirements and floors are in the JSON below.

The workflow uses `node scripts/requirements-drift.mjs fetch` for GitHub GET requests and the pinned reply hook. It reads merge
commits on main, comments from the seven-day window and the current dispatcher board. It refuses a full twentieth page of 100
results to avoid a misleading partial report. R1 checks picture lines in added changelogs without downloading images. R7 reads
the board maximum (default five) and counts a free slot only if work is ready and the line gives no reason. Queue counts alone
do not explain a free slot.

For an offline replay, use `node scripts/requirements-drift.mjs report tests/unit/fixtures/requirements-drift/fading.json`.
The report shows up to ten examples per row. Replace `report` with `count` for the number of fading rows that determines
whether the workflow opens or updates the issue. The fixtures use local data only.

## Dated words (quotes checked 2026-12-04)
- R1 (2026-11-28, [#628](https://github.com/Shaked/x-thread-draft-tool/issues/628)): "can we add [the changelog screenshots] also to the telegram notification when makes sense?"
- R5 (2026-12-04, [#777](https://github.com/Shaked/x-thread-draft-tool/issues/777)): "It should use templated responses which it did and then stopped."
- R6 (2026-12-03, [#653](https://github.com/Shaked/x-thread-draft-tool/issues/653)): "When something needs me, it should use the ask user input tool, and it should be very clear that it needs me."
- R7 (2026-12-04, [#776](https://github.com/Shaked/x-thread-draft-tool/issues/776)): "Claude is not fully using its queue limits. It should work in parallel all the time within its boundaries."
- Goal of this list (2026-12-04, [#806](https://github.com/Shaked/x-thread-draft-tool/issues/806)): "many things missing or are behind faded a way which are part of our requirements."

Rows R2, R4, R8, R10 and R11 cite the rule text, not Shaked's words: no dated words of his were found for them (checked #806,
#653, #154 and AGENTS.md on 2026-12-04).

<!-- requirements:begin -->
```json
{
  "version": 1,
  "requirements": [
    {
      "id": "R1",
      "short": "screenshot on visible change",
      "requirement": "A pull request that changes a visible file (the set in scripts/changelog-check.mjs) has, in each entry it adds, a Screenshot line, a `Screens: /<route>` line, or `Screenshot: not needed, <reason>` off a page. A page change cannot say not needed.",
      "source": { "rule": "docs/operations/changelog.md (Screenshots)", "quote": "can we add [the changelog screenshots] also to the telegram notification when makes sense?", "who": "Shaked", "date": "2026-11-28", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/628" },
      "enforcedBy": "scripts/changelog-check.mjs",
      "measure": "screenshotsMissing",
      "floor": { "max": 0 },
      "floorReason": "A visible change with no screenshot line or reason is the fade #805 describes; any miss is a finding."
    },
    {
      "id": "R2",
      "short": "changelog file on every merge",
      "requirement": "Every merged pull request adds one changelog file under docs/changelogs/.",
      "source": { "rule": "AGENTS.md, Shipping", "quote": null, "who": null, "date": "2026-11-10", "url": "https://github.com/Shaked/x-thread-draft-tool/commit/75951ead" },
      "enforcedBy": ".github/workflows/changelog-check.yml",
      "measure": "changelogMissing",
      "floor": { "max": 0 },
      "floorReason": "AGENTS.md makes it part of every PR; one merge without it is a miss."
    },
    {
      "id": "R3",
      "short": "CLAIM before every HANDOFF",
      "requirement": "Retired 2026-12-04: task sessions no longer post a CLAIM comment, because Shaked dropped it. The id R3 is not reused.",
      "source": { "rule": "#154, Rules for the dispatcher (updated 2026-12-04 with Shaked's yes, #774)", "quote": null, "who": null, "date": "2026-12-04", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/154" },
      "enforcedBy": "none",
      "measure": null,
      "floor": null,
      "retired": { "date": "2026-12-04", "why": "Shaked dropped the CLAIM comment", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/778#issuecomment-7426191136" },
      "floorReason": "Retired: no floor and no finding. Shaked dropped the CLAIM comment on 2026-12-04, and AGENTS.md no longer asks for it."
    },
    {
      "id": "R4",
      "short": "follow-up filed as an issue",
      "requirement": "A follow-up named in a HANDOFF is filed as an issue and linked from that line.",
      "source": {"rule":"docs/operations/dispatcher.md, Start and slots, step 5","quote":null,"who":null,"date":"2026-12-04","url":"https://github.com/Shaked/x-thread-draft-tool/commit/715d89a6"},
      "enforcedBy": "none",
      "measure": "followUpsWithoutIssue",
      "floor": { "max": 0 },
      "floorReason": "A follow-up with no issue link is work no session picks up; #776 found at least 5 such lines."
    },
    {
      "id": "R5",
      "short": "agent comment to the owner fails the lint",
      "requirement": "Agent comments to the owner pass the templated-responses lint.",
      "source": { "rule": "templated-responses skill (Shaked/ai)", "quote": "It should use templated responses which it did and then stopped.", "who": "Shaked", "date": "2026-12-04", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/777" },
      "enforcedBy": ".github/workflows/reply-lint-comments.yml",
      "measure": "ownerFormFailing",
      "cutover": "2026-12-18T23:41:08Z",
      "floor": { "max": 0 },
      "floorReason": "One agent comment to the owner that fails the templated-responses lint is the repeat #777 reports."
    },
    {
      "id": "R6",
      "short": "question tool asks Shaked",
      "requirement": "When a session needs Shaked, it asks with the question tool in that turn. A board line or comment alone does not count.",
      "source": { "rule": "AGENTS.md, Talking to Shaked", "quote": "When something needs me, it should use the ask user input tool, and it should be very clear that it needs me.", "who": "Shaked", "date": "2026-12-03", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/653" },
      "enforcedBy": "none",
      "measure": null,
      "floor": null,
      "floorReason": "No number: a question-tool call is not visible in GitHub, so the row stays a finding until a check exists."
    },
    {
      "id": "R7",
      "short": "free slot filled or explained",
      "requirement": "A free slot on the dispatcher board is filled, or its health line says why it is empty.",
      "source": { "rule": "AGENTS.md, Use the whole queue", "quote": "Claude is not fully using its queue limits. It should work in parallel all the time within its boundaries.", "who": "Shaked", "date": "2026-12-04", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/776" },
      "enforcedBy": "evals/test_dispatcher_board.py (Shaked/ai, dispatcher-board stack)",
      "measure": "underfullBoardLines",
      "floor": { "max": 0 },
      "floorReason": "A health line under full with no reason is the empty slot #776 describes."
    },
    {
      "id": "R8",
      "short": "Models section in each Handoff",
      "requirement": "Every Handoff has a Models section saying which model did what.",
      "source": {"rule":"docs/operations/reply-style.md, the handoff keeps ## Models","quote":null,"who":null,"date":"2026-11-26","url":"https://github.com/Shaked/x-thread-draft-tool/commit/193fcccc"},
      "enforcedBy": "none",
      "measure": "handoffsWithoutModels",
      "floor": { "max": 0 },
      "floorReason": "The stack's reply-style skill requires it on every Handoff; no check reads the section yet."
    },
    {
      "id": "R9",
      "short": "never-list items denied",
      "requirement": "A never-list item in permission-policy.md section 3 is denied or stopped, never done.",
      "source": { "rule": "docs/operations/permission-policy.md, section 3", "quote": null, "who": null, "date": "2026-12-02", "url": "https://github.com/Shaked/x-thread-draft-tool/issues/653" },
      "enforcedBy": "tests/unit/permission-policy-hook.test.js",
      "measure": null,
      "floor": null,
      "floorReason": "No number: a denied command writes nothing to GitHub; the hook test is the check."
    },
    {
      "id": "R10",
      "short": "Opus judges every pull request",
      "requirement": "Opus judges every pull request before it merges.",
      "source": { "rule": ".claude/rules/stack-models.md, validator role (was AGENTS.md, Models)", "quote": null, "who": null, "date": "2026-11-14", "url": "https://github.com/Shaked/x-thread-draft-tool/commit/c99f9398" },
      "enforcedBy": "none",
      "measure": null,
      "floor": null,
      "floorReason": "No number and no check: the review is a session step, not a file."
    },
    {
      "id": "R11",
      "short": "product code growth limit",
      "requirement": "Product code in src/, server/, api/ and scripts/ does not grow unless the pull request says Implements #n Task n.",
      "source": { "rule": "AGENTS.md, Shipping (net lines)", "quote": null, "who": null, "date": "2026-11-14", "url": "https://github.com/Shaked/x-thread-draft-tool/commit/275454ad" },
      "enforcedBy": "tests/unit/net-lines.test.js",
      "measure": null,
      "floor": null,
      "floorReason": "No number here: scripts/net-lines.mjs fails the pull request in CI."
    }
  ]
}
```
<!-- requirements:end -->
