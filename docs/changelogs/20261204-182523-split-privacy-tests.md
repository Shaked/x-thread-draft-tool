# Privacy settings checks run in smaller files

- Nothing changes in the app. The privacy settings page is the same for people.
- The automated checks for that page now run in three smaller files, so the slowest one stays under its time limit.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

- `tests/unit/PrivacySettingsPage.test.jsx` split into `PrivacySettingsPage.turnOn.test.jsx` (14 tests in total across the three files, same names), `PrivacySettingsPage.unlock.test.jsx` and `PrivacySettingsPage.viewAndLinks.test.jsx`.
- Shared render and state helpers moved to `tests/unit/helpers/privacySettingsPage.jsx`. Each file keeps its own `vi.mock` calls.
- No assert removed, no test skipped, `FILE_LIMIT_MS` and `scripts/test-budget.mjs` unchanged.
- Docs: `docs/features/platform-and-auth.md` points at the new file for the #787 state checks.
- Issue #793.
