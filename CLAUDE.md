@AGENTS.md

# Map and docs rules

`AGENTS.md`, imported above, holds the rules for every session. This file adds the feature and skill index, and the docs
each change must update. Codex: read `AGENTS.md` first, then this file.

<!-- AUTO-INDEX:START -->
_Last refreshed: 2026-12-28 02:17:00.504 UTC_

## Feature Index (auto-generated, use directly)
- Draft Management: [`docs/features/draft-management.md`](./docs/features/draft-management.md)
- Draft Marks: [`docs/features/draft-marks.md`](./docs/features/draft-marks.md)
- Media Attachments: [`docs/features/media-attachments.md`](./docs/features/media-attachments.md)
- Platform and Auth: [`docs/features/platform-and-auth.md`](./docs/features/platform-and-auth.md)
- Sharing and Export: [`docs/features/sharing-and-export.md`](./docs/features/sharing-and-export.md)
- Sync and Offline: [`docs/features/sync-and-offline.md`](./docs/features/sync-and-offline.md)
- Thread Composition: [`docs/features/thread-composition.md`](./docs/features/thread-composition.md)
- Shared reading and account pages: [`docs/features/thread-reading.md`](./docs/features/thread-reading.md)
- Writing Rules: [`docs/features/writing-rules.md`](./docs/features/writing-rules.md)

## Auto Skill Map (use directly)
- Skill: Agent Branch, PR and CI Workflow: [`.claude/skills/agent-pr-workflow.md`](./.claude/skills/agent-pr-workflow.md)
- Skill: AI cleanup (weekly, or on demand): [`.claude/skills/ai-cleanup/SKILL.md`](./.claude/skills/ai-cleanup/SKILL.md)
- Skill: Build and Test Workflow: [`.claude/skills/build-and-test.md`](./.claude/skills/build-and-test.md)
- Daily check: [`.claude/skills/daily-check/SKILL.md`](./.claude/skills/daily-check/SKILL.md)
- Skill: Deploy and Release Safety: [`.claude/skills/deploy-and-release.md`](./.claude/skills/deploy-and-release.md)
- Skill: End-to-end contract tests without real clients or LLMs: [`.claude/skills/e2e-contract-tests.md`](./.claude/skills/e2e-contract-tests.md)
- Skill: High-Risk Feature Concentration: [`.claude/skills/high-risk-features.md`](./.claude/skills/high-risk-features.md)
- Skill: JS/TS Quality and Type Safety Direction: [`.claude/skills/js-ts-quality.md`](./.claude/skills/js-ts-quality.md)
- Skill: Product care (what to watch for this product): [`.claude/skills/product-care.md`](./.claude/skills/product-care.md)
- Skill: Sentry triage: [`.claude/skills/sentry-triage/SKILL.md`](./.claude/skills/sentry-triage/SKILL.md)
- Skill: UI debug (screenshots, errors and layout with the right tools): [`.claude/skills/ui-debug/SKILL.md`](./.claude/skills/ui-debug/SKILL.md)
- Skill: UI design with the design system: [`.claude/skills/ui-design.md`](./.claude/skills/ui-design.md)
<!-- AUTO-INDEX:END -->

## Docs to update in the same PR
1. Plan status in the queue issue, if priorities or execution changed.
2. Feature files in `docs/features/` (indexed above), if behavior or capabilities changed.
3. `README.md`, when user-facing setup, workflow or features changed.
4. One new changelog file. Never reuse or append to someone else's. Naming: [`docs/changelogs/README.md`](./docs/changelogs/README.md).
5. Run `npm run docs:refresh`, so the index above shows the latest features and skills. Do not edit the index by hand.

## Workflow
- Before pushing: `npm run precommit:checks`.
- Before pushing API changes: `npm run test:unit` (includes the API tests), and `npm run smoke` against `npm run dev:api`. Never ask a human to run them.
- Branches, commits, PRs and CI reading: follow [`.claude/skills/agent-pr-workflow.md`](./.claude/skills/agent-pr-workflow.md) and use the pr-workflow skill's helper. `scripts/agent-pr.sh smoke` does the deployed smoke run.
- Keep E2E as a GitHub Actions gate unless debugging a specific E2E failure.
- New behaviour goes behind a feature flag where possible, so it can be turned on or off without a deploy. The flags are listed under "Feature flags page" in [`docs/features/platform-and-auth.md`](./docs/features/platform-and-auth.md), and one is set on `/admin/flags`, with `POST /api/admin/flags` or with `admin_set_flag`. A new flag or setting that Shaked may want to change is never changeable only in code or an environment variable.
