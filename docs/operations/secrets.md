# Keys and secrets

Before you add a key, look for a way without one, in this order:

1. **No key.** The app signs in with the short-lived token that Vercel gives each request, as `server/judge/jev.js` does
   for Jev. A GitHub Actions job signs in with GitHub's own token for that job, as `judge-examples.yml` and
   `metrics-daily.yml` do (`server/oidc-ci.js`).
2. **A key that its owner replaces.** Vercel's integrations set and change `DATABASE_*` and `BLOB_*`.
3. **A stored key**, only when the service offers nothing else. Ask Shaked first.

This repository is public, so no workflow here reads a password vault: anyone who can push a workflow could read all of it.
