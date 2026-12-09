# The signed-out banner in the editor offers X when X sign-in is on

- When your session ends while you edit, the banner now offers "Sign in with X" next to "Sign in with GitHub" if the site has X sign-in on.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Screens: / signed out

## Technical details

- `src/components/LoginPage.jsx`: the providers answer moves into an exported hook, `useXEnabled`; the page behaves as before.
- `src/pages/DraftEditor.jsx`: `SignedOutBanner` uses the hook and adds the X button when it says `true`.
- `tests/unit/DraftEditor.live.test.jsx`: the banner renders GitHub and X for `x: true`, and GitHub alone for `x: false`.
