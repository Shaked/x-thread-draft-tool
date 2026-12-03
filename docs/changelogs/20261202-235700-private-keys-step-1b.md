# Private drafts: your key, step 1

- You can now set up a key for private drafts on its own settings page (no menu entry yet; open it by its address).
- Turning it on locks nothing yet. It makes a key in your browser, gives you a recovery code once, and stores only two locked copies of the key on the server.
- If you lose both your passphrase and your recovery code, nobody can open your private drafts, not even us.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/718
Screenshot: img/20261202-235700-private-keys-step-1b.png

## Technical details

#393 (H15 of #273), PR 2 of 2: migration `018_private_drafts_wraps.sql`, `server/routes/keys.js` (`GET` and `PUT /keys/me`), OpenAPI, `/settings/privacy` (`src/pages/PrivacySettingsPage.jsx`, new `src/ui/Checkbox.jsx`), `server/admin/delete-user.js` counts `user_keys`, leak scan and admin-schema tests extended. `src/utils/privateKeys.js` hardened (iteration floor 600,000 on write and read, record rebuilt from known fields, 16-byte salt check, `importPrivate` errors as `BAD_RECORD`, plaintext buffers zeroed, explicit `tagLength` 128).
