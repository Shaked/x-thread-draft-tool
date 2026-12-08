# A cancelled sign-in returns you to the sign-in page

- If you cancel signing in with GitHub or X, or the sign-in cannot be checked, you land on the sign-in page with a short sentence.
- You can press a sign-in button and try again.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/925
Screens: / signed out

## Technical details

- Both callbacks redirect to `/?signin_error=1` for `error=access_denied`, a missing `code` and a bad state, and clear the one-time cookies.
- `LoginPage.jsx` shows the sentence; API tests assert the redirect; `tests/e2e/sign-in-failure.spec.ts` opens the page.
