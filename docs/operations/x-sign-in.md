# Sign in with X: owner setup

Sign in with X (#830) stays off until both keys are set: without them `/api/auth/x/login` and `/api/auth/x/callback`
answer 404 and the sign-in page shows no X button. Only the owner does these steps. No agent creates, asks for or reads the keys.

1. Create an app at developer.x.com: OAuth 2.0, type "Web App" (confidential client).
2. Callback URL: `<PUBLIC_APP_URL>/api/auth/x/callback`, once for Production and once for Preview.
3. Turn on "Request email from users". X asks for a privacy policy URL and a terms URL.
4. In Vercel, add `X_CLIENT_ID` and `X_CLIENT_SECRET` to Preview and Production, then redeploy.

## What the app asks X for
- Scopes `tweet.read users.read users.email`: the smallest set that returns the X id, the username and the confirmed email.
- One call to `GET /2/users/me?user.fields=confirmed_email,profile_image_url`. The X access token is used once and never stored.

## Where the X button shows
- The app's sign-in page, next to GitHub.
- The signed-out page of an AI app connection (`/api/oauth/authorize`): "Continue with X" next to "Continue with GitHub", with the same
  return address. That page is English only, for every client (client matrix row "Connection sign-in with X").

## How accounts are linked
- First: a verified email (X confirmed email, or GitHub verified primary email) whose hash is held by any suspended account
  refuses the sign-in with the same suspended page as GitHub (`/?suspended=1`). No session, no new account, no link, no audit row
  (owner decision 2026-12-06: a suspension cannot be dodged through the other provider).
  Exempt (owner decision 2026-12-06, #842): a GitHub id or X id that already belongs to the admin or the CI identity signs in to
  that account as usual. It still never links or merges anything. A new admin GitHub id with no account yet is not exempt.
  The check reads the email holders under their row locks, so an admin suspension that commits during a sign-in is either
  seen by it or waits until it ends.
- An account with this X id: sign in to it.
- Else, a confirmed X email whose hash is held by exactly one account (GitHub or X hash), and that account has a GitHub id,
  no X id, is not suspended and is not the admin or the CI identity: the X id is set on it, one audit row `link_x` is written,
  and the app shows "Your X account is now linked to this account." once.
- Else a new account with the X id only. The same rules apply in reverse at GitHub sign-in (`link_github`).
- Emails are kept only as a SHA-256 of the trimmed, lowercased address, and never logged, returned or audited.

## Known limits
- An existing user who signs in with X before their next GitHub sign-in gets a separate account: their GitHub email is not stored yet.
- An X account with no confirmed email always gets a separate account.
- A GitHub account that later changes its primary email keeps the old hash until its next GitHub sign-in.

## Turn it off
Remove `X_CLIENT_ID` or `X_CLIENT_SECRET` in Vercel and redeploy. The X routes answer 404 again. X-only accounts stay, but
cannot sign in until the keys are back. Linked accounts still sign in with GitHub.
