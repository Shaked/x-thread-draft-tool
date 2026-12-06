# Admin and test accounts always sign in

- The admin and the test account can sign in with their own GitHub or X account even when a suspended account shares their email.
- Everyone else whose email belongs to a suspended account is still refused, now also when the suspension happens during the sign-in.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/859

## Technical details

- `server/account-link.js`: the suspended-email refusal reads `suspended_at` from the rows `lockAccounts` locks (`for update`, the found account and the email holders in one statement in id order, so two sign-ins cannot deadlock), not from a separate unlocked read, so an admin suspension (`SUSPEND_SQL`, no hash lock) cannot commit in between. A provider id that already belongs to a protected account (`isProtectedGithubId`, admin and CI) skips the refusal and never links (#842).
- `tests/api/x-sign-in.test.js`: admin and CI past a suspended holder on GitHub and X, normal accounts still refused, and a suspension injected right before the holders query.
