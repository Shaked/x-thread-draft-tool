# Agent sign-in follows the same email rules as the website

- Signing in an agent with a GitHub code now links to your X account when both use the same verified email, as the website does.
- An agent sign-in is refused when that email belongs to a suspended account.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/923
Screenshot: not needed, the change is in the sign-in answer for agents and no page changes

## Technical details

- `server/routes/device.js`: device start asks for `read:user user:email`; poll calls `fetchGithubEmailHash` and `signInWithGithub` (server/account-link.js) instead of `upsertGithubUser`, and answers 403 when the user is null or suspended.
- `tests/api/device.test.js`: email scope, hash stored, 403 with no user, grant or audit row for a suspended holder (GitHub or X), X-only account gains the GitHub id with one `link_github` audit row, admin and CI ids never link and still sign in.
