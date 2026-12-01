# Hand-made API tokens last at most 7 days

- Every active hand-made API token now expires at most 7 days after it was created.
- Tokens older than 7 days are refused with a clear 401 answer, even before the database change runs.
- Old expiry dates are saved in a backup table first, and the build fails if an active token is still over the limit.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/54

## Technical details

- Migration `006_token_cap.sql` caps active hand-made `xt_` tokens at 7 days from `created_at` (plan D4, Task 7.9), never later, and is idempotent.
- Old expiries are saved first in `api_token_cap_backup`; the migration fails the build if any active token is still over the cap.
- `findUserByToken` refuses tokens older than 7 days even before the migration runs; expired tokens get a clear 401.
- Smoke test checks that a bogus `xt_` token gets 401 "Invalid or expired API token".
