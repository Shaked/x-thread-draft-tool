# Shared reading and account pages

[Thread Studio, Task 7](../plans/1149-thread-studio.md#task-7-reading-utilities-and-admin) covers these pages. The reader, upload page, About, API tokens, connected apps, private drafts, writing rules and presets use the same 640 px column. The account pages retain their own routes, header side, menu, actions and feature checks.

## Shared threads

The browser decorates only the thread HTML produced by `server/share/render.js`. `PreviewFrame` uses the escaped title and counts the generated post bodies. Keep the wrapper, post body and heading in sync with the renderer when changing them. The HTML returned by the API stays unchanged. A reader sees the byline once, the current post number, the original line breaks and the media. Each post’s writing chooses its direction independently of its number.

The frame renders user content. Keep the sandbox fixed to `allow-popups allow-popups-to-escape-sandbox` so external links can open without allowing scripts or same-origin access. The outer page cannot inspect the frame or restore its scroll position. Signed image links last ten minutes. Only pages with those links refresh after eight minutes in the background or on returning from a long absence. A failed refresh keeps the displayed page. A 410 ends future refreshes.

For locked shares the key stays after `#k=` and the browser opens the sealed snapshot. The server receives the token. A missing key and a wrong key have different recovery instructions. A single load identity covers the token and fragment, including history changes. This prevents consuming a one-time link twice and keeps the previous response out of a new page.

## Uploads

The fragment supplies the bearer credential for the upload endpoints. A different fragment starts a clean page and cancels work on the old link. Only the post number, remaining capacity, local expiry and thumbnails from this page are shown. A file may have at most 4 MB after resizing, as in the editor. The server still checks each request. Count a file only after confirmation. A failed batch or an expired link keeps the confirmed thumbnails visible. If a reply is lost, the page disables file selection, drag and paste until Check link retrieves the current slot count. A consumed slot can be another upload, so the writer sees a warning without an invented thumbnail. An ended link cannot confirm whether the last upload succeeded. Checking the link again never resubmits a file. An unreadable file fails locally before upload.

## Account details

- About compares the browser build with the server, keeps copy feedback and offers reload when the builds differ. Keep the Hebrew credit link as one left-to-right run at normal text size. Its inline box can wrap its own words when the enlarged label no longer fits. Retain the visible bilingual Rare UI attribution required by [its licence](../../THIRD_PARTY_LICENSES/rare-ui.md).
- Connected apps separates connector grants from REST access. For tokens, revocation takes precedence over expiry. Preserve the one-time reveal and keep generated values out of screenshots.
- A viewing session cannot load another account’s key. The browser prepares the key, passphrase and recovery code locally and submits the public record and wraps only after the person confirms saving the code. A conflict discards the pending material before loading the saved key. Replacement requires proof that this browser opened the key. Display the fixed recovery messages without raw exceptions.
- The `writing_rules` flag covers the list, individual rules and presets. The default preset comes first. Keep the account’s spelling when opening a preset. A rule test runs the app checks before any counted Jev calls. A partial failure keeps the test incomplete.
- Rule edits survive leaving by phone gesture. Example and post keys are local to each opening. Retain unsaved text after failure, focus the incorrect field, and leave a later destination alone if a request finishes after navigation. A preset save can span several requests. Save membership under the existing name before a rename, send only changed settings, and reload after a conflict. An open unsaved rule must still detect a version changed by a preset.

## Local checks

Run `tests/e2e/thread-reading.spec.ts` against the built app and development API. It covers 320, 390, 768 and 1280 px, light and dark themes, mixed English and Hebrew, keyboard input and enlarged text. The upload tests use local images and a browser clock. The locked-share and writing-rules specifications cover keys and feature access.

Capture signed-in pages with the development account. The allowed 404 is an account without a private key.

```sh
node scripts/ui-shot.mjs --user user --routes /about,/settings/apps,/settings/tokens,/settings/privacy --widths 390,1280 --themes light,dark --langs en --scale 2 --allow "404 /api/keys/me" --out test-results/thread-account
```

The 16 English captures passed. Repeating the check with `--widths 320,768 --langs he` passed another 16. All eight original phone captures had small touch targets. The new captures had no warnings. Full-page screenshots include the fixed toolbar at its viewport position.

| Page | Before | After |
| --- | --- | --- |
| Reader, phone, light | [Before](../screenshots/thread-reading/before/reader-390-light.png) | [After](../screenshots/thread-reading/after/reader-390-light.png) |
| Reader, laptop, dark | [Before](../screenshots/thread-reading/before/reader-1280-dark.png) | [After](../screenshots/thread-reading/after/reader-1280-dark.png) |
| Upload, phone, dark | [Before](../screenshots/thread-reading/before/upload-390-dark.png) | [After](../screenshots/thread-reading/after/upload-390-dark.png) |
| API tokens, phone, light | [Before](../screenshots/thread-reading/before/settings-tokens-390-light-en.png) | [After](../changelogs/img/20261228-012444-reading-and-upload.png) |
