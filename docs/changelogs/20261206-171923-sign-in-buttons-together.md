# The sign-in page shows GitHub and X together

- The sign-in page shows the GitHub and X buttons together, never GitHub first. On a first visit it waits for the server (at most 1.5 seconds), then shows both.
- If X is off, only GitHub shows, and the content below the button moves up by one button on a first visit.
- The deploy pictures of the signed-out page now show the X button.

Area: Security
Screens: / signed out
Link: https://github.com/Shaked/x-thread-draft-tool/issues/847

## Technical details

- `LoginPage.jsx` remembers the last `GET /api/auth/providers` answer in `localStorage` (`xt-signin-x`, try/catch) and paints from it at once. With nothing remembered both buttons are held (`reserve`: hidden, not read by screen readers) until the answer arrives or 1.5 s pass, then GitHub shows alone. `App` starts the request together with `/auth/me` (one shared request in `authApi.providers`), so the wait is near zero. `x:false` always removes the X button and the "or X" text.
- `changelog-screens` and `screens` jobs start the API with `X_CLIENT_ID=ci-placeholder` and `X_CLIENT_SECRET=ci-placeholder`; `ui-shot.mjs` waits for the providers answer on signed-out pages.
