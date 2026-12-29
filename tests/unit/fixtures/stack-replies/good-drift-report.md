Nothing needed from you.
- Counted 6 numbers from GitHub for 2026-11-27 to 2026-12-04, with GET calls only and no model: checked.

<details><summary>Requirements drift: 4 of 11 rows need attention (0 fading, 4 with no check)</summary>

R4 and R8 examined 1 Handoff.
The R5 hook received 0 agent comments.

| Row | Requirement | Value | Floor | Status |
|---|---|---|---|---|
| [R1 screenshot on visible change](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | A pull request that changes a visible file (the set in scripts/changelog-check.mjs) has, in each entry it adds, a Screenshot line, a `Screens: /<route>` line, or `Screenshot: not needed, <reason>` off a page. A page change cannot say not needed. | 0 | at most 0 | pass |
| [R2 changelog file on every merge](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | Every merged pull request adds one changelog file under docs/changelogs/. | 0 | at most 0 | pass |
| [R3 CLAIM before every HANDOFF](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | Retired 2026-12-04: task sessions no longer post a CLAIM comment, because Shaked dropped it. The id R3 is not reused. | not counted | none | retired |
| [R4 follow-up filed as an issue](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | A follow-up named in a HANDOFF is filed as an issue and linked from that line. | 0 | at most 0 | no check |
| [R5 agent comment to the owner fails the lint](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | Agent comments to the owner pass the templated-responses lint. | 0 | at most 0 | pass |
| [R6 question tool asks Shaked](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | When a session needs Shaked, it asks with the question tool in that turn. A board line or comment alone does not count. | not counted | none | no check |
| [R7 free slot filled or explained](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | A free slot on the dispatcher board is filled, or its health line says why it is empty. | 0 | at most 0 | pass |
| [R8 Models section in each Handoff](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | Every Handoff has a Models section saying which model did what. | 0 | at most 0 | no check |
| [R9 never-list items denied](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | A never-list item in permission-policy.md section 3 is denied or stopped, never done. | not counted | none | not counted |
| [R10 Opus judges every pull request](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | Opus judges every pull request before it merges. | not counted | none | no check |
| [R11 product code growth limit](https://github.com/Shaked/x-thread-draft-tool/blob/main/docs/operations/requirements.md) | Product code in src/, server/, api/ and scripts/ does not grow unless the pull request says Implements #n Task n. | not counted | none | not counted |

Merges in the 7-day window (2):
- [#900 merged pull request](https://github.com/Shaked/x-thread-draft-tool/pull/900) on 2026-12-02
- [#901 merged pull request](https://github.com/Shaked/x-thread-draft-tool/pull/901) on 2026-12-03

</details>

---
_Posted by the weekly requirements drift check (no model). Rows: docs/operations/requirements.md._
