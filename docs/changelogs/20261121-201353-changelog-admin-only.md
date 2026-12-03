# Changelog is now admin only

- The changelog is now for the admin only: the /changelog page, GET /api/changelog and the change notes from app_version.
- Anyone else, signed out included, gets the same 404 from GET /api/changelog as an unknown address.
- In the app, /changelog is treated as an unknown address and goes to the home page, and app_version leaves the change notes out.
- The About page and the menu show no changelog link to anyone but the admin.
- app_version still gives every user the live commit, its deploy time, the environment and the schema version.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/381

## Technical details

The changelog is now for the admin only: the /changelog page, GET /api/changelog and the change notes from app_version.
Anyone else gets the same "not found" answer as an unknown address, and the About page and menu show no changelog link to them.
app_version still gives the version, commit, deploy time and schema to everyone.
