# The logo shows on shared and sign-in pages

- A shared thread link now shows the logo and the app name above the thread, as a link to the home page.
- A draft that asks you to sign in shows the logo and the app name above its title, also linking home.

Area: Design
Screenshot: img/20261206-200957-logo-on-shared-pages.png
Link: https://github.com/Shaked/x-thread-draft-tool/pull/878

## Technical details

- New `BrandLink` (moved out of `PageHeader`); `PageHeader` gets a `brand` prop for `bar={false}` screens; the shared preview has a fixed logo strip above the frame. The app name now shows from 360 px (it was 600 px), as the style guide says.
- Pictures: `docs/screenshots/871-logo-shared-pages/`.
