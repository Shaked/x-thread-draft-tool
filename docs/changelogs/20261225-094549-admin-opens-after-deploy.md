# Admin pages open right after an update

- The admin area opens from the copy of the app on your device, also when a new version has just gone live.
- The page no longer has to open a second time.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1093
Screenshot: not needed, no screen changes

## Technical details

Sentry X-THREAD-DRAFT-TOOL-7. Build 9d43650 was created at 23:10:58 UTC on 2026-12-24; at about 23:14:00 the phone, on the saved copy
of an older build, asked for that build's admin chunk. The service worker had never saved it and the host no longer had it. The report named
`/settings/rules` because it is sent 10 s after the page has opened again. The worker now saves the admin chunk (admin only) and
the error reports' chunk while it installs (`public/sw-keep-assets.js`). The `sentry-triage` skill now says how to find a cause
that a report does not name, instead of handing it over.
