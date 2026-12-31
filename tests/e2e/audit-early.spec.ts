// UI audit, first part: the first pages of MIGRATED. The rest is ui-audit.spec.ts. The two files are in
// different E2E shards (tests/e2e-shards.json), so the slow audit tests are spread over them (#576).
import { MIGRATED, registerPageAudit } from './ui-audit-cases'

// The split index 19 is shared with ui-audit.spec.ts (MIGRATED.slice(19)). The balance between the E2E shards drifts as pages
// are added: re-measure the four shards (`E2E_SHARD=n npm run test:e2e -- --project=chromium-marks --project=chromium-first`) and move the number in BOTH files.
registerPageAudit(MIGRATED.slice(0, 19))
