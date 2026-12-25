# Weekly updates keep the app's packages current

- The packages the app is built with get an update proposal every week.
- Security updates arrive right away, and big version jumps come one at a time.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1113

## Technical details

`.github/dependabot.yml`: npm and GitHub Actions, weekly, 7 days of cooldown, minor and patch in one group. Packages that must move together (React, Vitest, ESLint) have
a group of their own. `vercel.json` turns previews off for `dependabot/**`: a preview would run the updated packages with
the Preview secrets.
