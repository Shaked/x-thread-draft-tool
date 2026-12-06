# The logo shows on shared and sign-in pages

- A shared thread link now shows the logo and the app name above the thread, as a link to the home page.
- A draft that asks you to sign in shows the logo and the app name above its title, also linking home.

Area: Design
Screenshot: img/20261206-200957-logo-on-shared-pages.png
Link: https://github.com/Shaked/x-thread-draft-tool/pull/878

## Technical details

- New `BrandLink` for the signed-out screens; `PageHeader` is not changed. The shared preview has a fixed logo strip about 60 px high above the frame.
- Pictures: `docs/screenshots/871-logo-shared-pages/`.
