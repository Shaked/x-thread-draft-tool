# The README and sync notes now say the editor needs the network to open a draft

- The README no longer promises editing without internet: a draft opens from the server, and saves check the draft version.
- A new helper guide for developers explains how to start the app on a laptop, sign in without GitHub and check one draft.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/929
Screenshot: not needed, only documentation changes and no page changes

## Technical details

- `.cursor/skills/verify-thread-draft/SKILL.md`, `README.md`, `docs/features/sync-and-offline.md`; read from `src/pages/DraftEditor.jsx` (`loadDraft`, `versionRef`).
