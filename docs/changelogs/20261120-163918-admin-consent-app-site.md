# Admin consent shows the app's own site

- On the owner's admin consent screen, the note now names the site the app belongs to.
- If the return address is not on the app's site, a subdomain of it or this computer, the note says so in bold.
- An app that did not say its site gets a note saying that.
- Nothing changes for normal users or for what is approved.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/302

## Technical details

# Admin consent names the app site

- On the owner's admin consent, the note names the app's own site and warns in bold when the return address is elsewhere (Implements #299 Task 1; audit #276 finding R4).
