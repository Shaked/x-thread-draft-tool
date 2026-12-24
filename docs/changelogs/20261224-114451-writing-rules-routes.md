# Writing rules can be read and changed through the API

- With the Writing rules switch on, an account can list, add, change and delete its own rules through the API. The switch is still off.
- The text next to the switch on the admin page now says that it opens only the API.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1057

## Technical details

Implements #1053 Task 3: `GET /writing-rules` and `PATCH /writing-rules` (`server/routes/writing-rules.js`), private to the user, all or nothing, with the rule text sealed when sealing is on.
Screenshot: ![The Writing rules section on the admin flags page, at 390 px](img/20261224-114451-writing-rules-routes.png)
