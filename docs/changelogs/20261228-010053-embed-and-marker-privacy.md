# Check links before embedding a post

- The editor shows how to fix a link that cannot be embedded while you keep editing your draft.
- The privacy page explains which notes go to Jev when you ask for marker suggestions.

Use: In a draft, choose Embed tweet and paste a link from another site. Replace it with a link to a post on X.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1155

## Technical details

The editor, draft writes and fallback links use the same status URL check. Invalid stored addresses never reach the widget or an Open on X button. The standalone client ships its own copy of the check. Its tests compare that check to the API rule. Shared threads keep an unavailable message for old invalid HTTPS embeds. Valid embeds still follow device theme changes. The phone test in `tests/e2e/editor-width.spec.ts` uses a local 550 px widget fixture and checks correction, reload and removal. The leak scan follows saved marker names, instructions and retained notes through storage, logs and requests from a second account or an administrator viewing the owner’s account. The English and Hebrew privacy text covers open and resolved marks.

Screenshot: ![A phone showing an inline correction under the Tweet URL field](img/20261228-010053-embed-and-marker-privacy.png)
