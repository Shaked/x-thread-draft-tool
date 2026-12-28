# Admin navigation and account review

[Thread Studio, task 7](../../plans/1149-thread-studio.md#task-7-reading-utilities-and-admin) covers the seven existing sections and account detail. The local screenshots use three example accounts, six short drafts and the fixture admin. Counts of recent calls change as the browser reads the API.

| View | Before | After |
|---|---|---|
| Users, 320 px, light | [Before](before/admin-users-320-light-en.png) | [After](after/admin-users-320-light-en.png) |
| Users, 390 px, dark, right to left | [Before](before/admin-users-390-dark-he.png) | [After](after/admin-users-390-dark-he.png) |
| Users, 768 px, dark | [Before](before/admin-users-768-dark-en.png) | [After](after/admin-users-768-dark-en.png) |
| Users, 1280 px, light | [Before](before/admin-users-1280-light-en.png) | [After](after/admin-users-1280-light-en.png) |
| Statistics, 390 px, light | [Before](before/admin-390-light-en.png) | [After](after/admin-390-light-en.png) |
| Statistics, 1280 px, dark | [Before](before/admin-1280-dark-en.png) | [After](after/admin-1280-dark-en.png) |

## Measurements

At 320 and 390 px the section picker occupies 44 px. The seven links used to occupy 200 px. The first account starts 429 px from the top, previously 649 px. Each account takes 291 px instead of 365 px with these names. The fixed phone toolbar appears once in each full-page capture, at the bottom of the 664 px viewport.

At 768 px the table previously needed 772 px inside a 432 px column. The labeled rows now fit the available 456 px. At 1280 px the content spans 928 px. The search fields and button fit on one line, and the first table row starts at 347 px, previously 517 px.

Each build passed 32 local screenshot checks with zero problems and zero warnings. Run the following against a local preview and the in-memory API. Set `stage` to `before` or `after`.

```sh
node scripts/ui-shot.mjs --user admin --routes /admin,/admin/users \
  --widths 320,390,768,1280 --themes light,dark --langs en,he --scale 2 \
  --inspect '.ui-side-layout__side, .ui-side-layout__main, .ui-table, .ui-page-header__title, .ui-table__row:first-child' \
  --out "test-results/admin-shots/$stage"
```

## Returning to a filtered list

The admin shell keeps the typed login prefix, applied filter, number of pages and position in memory. Opening a user records the account and its position in the viewport. Back to users and browser Back request the same pages again with fresh cursors, then focus that login and restore its position. An account may no longer match after a change. In that case the list restores the previous scroll offset. Failed Load more requests leave previous results available. A later search supersedes older replies.

Metrics and Delivery keep their own time windows. Audit log keeps the action filter. It filters loaded rows locally, and Older asks for rows before the last timestamp. Changing sections reads fresh data. Leaving Admin discards the remembered filters.

## Controls and checks

- The signed-in admin session and the existing admin header still control access. The account list and detail show the same fields as the corresponding admin tools. User-provided text stays plain text. Protected accounts have no account actions.
- Review the account, token status and connected apps before Actions. Expired and revoked tokens stay distinct from active tokens. The confirmation dialogs still require the login. Delete keeps the ten-minute wait and the count check. Its temporary confirmation token lives in the dialog state. View as still requires an audited reason and reloads the app.
- A flag has a stored value and a separate audience. The server supplies the effective value for this device, the allowed values and any removal notice. Opening the page reconciles changes made elsewhere. Only one save runs at a time. A refusal leaves the saved choice visible with the message beside its controls.
- The key overview shows counts and master identifiers. Per-account mode changes still require the typed login. A failed re-wrap preserves the checked count and the last status. The encryption job and its safeguards are unchanged.
- Statistics show seven recent UTC days above the complete 30-day table. Metrics keep percentile sample thresholds from the server histogram and match product counts by UTC date. Missing samples leave gaps. Delivery compares each measure with the prior week and requests CI, deployment and speed events.
- The browser checks in `tests/e2e/admin-area.spec.ts` use the local API for real session reads. They isolate the failed flag write in the browser. Fixtures use unique account names because dev admins share an identity. Reusing the same responses for narrow layouts keeps requests within the admin rate limit.
