# The sign-in page shows GitHub and X together

- The sign-in page now paints the GitHub and X buttons together, and nothing below them moves when the page learns whether X is on.
- The deploy pictures of the signed-out page now show the X button.

Area: Security
Screens: / signed out
Link: https://github.com/Shaked/x-thread-draft-tool/issues/847

## Technical details

- `LoginPage.jsx` remembers the last `GET /api/auth/providers` answer in `localStorage` (`xt-signin-x`, try/catch) and paints from it at once. With nothing remembered it holds the X button's space (hidden, not read by screen readers) until the answer arrives. `x:false` always removes the button and the "or X" text.
- `changelog-screens` and `screens` jobs start the API with `X_CLIENT_ID=ci-placeholder` and `X_CLIENT_SECRET=ci-placeholder`; `ui-shot.mjs` waits for the providers answer on signed-out pages.
