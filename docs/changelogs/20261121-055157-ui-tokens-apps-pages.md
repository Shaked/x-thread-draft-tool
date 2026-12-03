# Token and app pages use shared components

- The API tokens and Connected apps pages now use the shared design components: labelled fields, a code box with Copy, and list rows with status badges.
- Tokens show Active, Expired or Revoked; apps show Active or Revoked. Revoke still uses the browser dialog.
- API calls stay the same, with small text changes such as visible field labels.
- Small controls are at least 44 px tall on screens under 768 px wide, across the app.
- Pinch zoom is still off in this change.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/342

## Technical details

- API tokens and Connected apps are built from the shared components in `src/ui/` (plan task U4, #320): labelled fields, a code box with Copy, list rows with Active, Expired or Revoked badges. Same text, same calls; revoke still uses the browser dialog until #321.
- New components: Field, Input, Select, CodeBlock, List, Badge (`docs/architecture/ui-components.md`). The old token, grant, connect-app and AI-apps rules are gone from `App.css`.
- Buttons under 768 px are 44 px tall (the small size was 36 px on phones without touch).
- Pinch zoom is still blocked: `index.html` is not changed in this PR.
