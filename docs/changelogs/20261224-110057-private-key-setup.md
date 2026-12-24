# Set up your private drafts key

- You can now create your private drafts key on the live site.
- You can also change its passphrase there, or set a new one with your recovery code.

Use: Open /settings/privacy on the site and set up your key.
Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1054

## Technical details

- `PUT /api/keys/me` got a 405 from Vercel before it reached the router, because `api/handler.js` did not export `PUT`.
- The API tests and the local API server call the router directly, so they passed. A test now compares the function's exports
  with the methods in the route table.
