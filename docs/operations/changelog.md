# Changelog entries

Every PR adds one file, `docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md` (`AGENTS.md`). The build reads the files into
`server/generated/changelog.js` (`scripts/build-info.mjs`). The admin sees them on the `/admin/changelog` page (#484) and in the
`app_version` tool. Both show the title and the first three lines, cut at 280 characters.

## How to write an entry

Copy `.claude/reply-style-templates/changelog-entry.md`:

```markdown
# <What changed, for a person, in 3 to 8 words>

- <What a person can now do or see, in one short line. The app shows this line first.>
- <A second change, only if there is one.>

Area: <one word from the Area list>
Link: <the pull request address, starting with https://>

## Technical details

<Optional. Files, tests and reasons for a maintainer.>
```

Rules:
- The title says what changed for a person, in 3 to 8 words, in sentence case.
- Then 1 to 5 short lines. The most useful line goes first. The page and the app show these lines.
- `Area:` is one word from this list: Drafts, Editor, AI apps, Admin, Design, Speed, Security, Docs. The page groups
  the entries by it.
- `Link:` is the address of the pull request. It starts with `https://`. The page links to it.
- `Use:` (optional) is one plain line on how a person tries the change. The owner's production message shows the first
  `Use:` line as "Try it:" and a second `Use:` line after it (two are shown). Put it after the 1 to 5 lines, not before
  them: it is a field, like `Area:` and `Link:`.
- Plain words only in the lines above `## Technical details`. No issue numbers, task ids, file names, code spans,
  model names or emoji. The Technical details part may hold file names and code.
- Say what a person can now do or see, not how it was built.
- The first bullet is the news; the old bug goes under Technical details. The lint (`changelog-news`) flags a title or first bullet that names a failure (a 4xx or 5xx code, "failed", "fails", "error", "broken", "crash") or uses a word from `jargon` in `.claude/changelog.json`. It runs on new entries only.

Example:

```markdown
# AI apps show only what your edit changed

- After an AI app edits a draft, its card shows the changed posts, each with its text before the edit.
- A button shows the whole thread.

Use: Ask an AI app to edit a draft, then open its card.
Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/430

## Technical details

Card diff in the MCP draft view, `server/mcp/ui/`.
```

Check the file before you commit it:

```sh
node scripts/changelog-lint.mjs docs/changelogs/<file>.md
```

CI (`.github/workflows/changelog-check.yml`, `scripts/changelog-check.mjs`) runs the same check on every added file,
and fails a pull request that changes or deletes an existing entry.

## Screenshots

A pull request that changes a visible file adds one picture line to each entry it adds (#603, #805). Visible files:
`src/`, `server/mcp/*.js` and `server/mcp/render/*.js` (tool text AI clients see), `server/share/` (the public share page),
and the server files that show text to a person, listed as `SERVER_TEXT` in `scripts/changelog-check.mjs`: `server/tokens.js`,
`server/remote-image.js`, `server/suspension.js`, `server/image-safety.js`, `server/locked-drafts.js`, `server/data-keys.js`,
`server/session.js`, `server/sealed-writes.js`, `server/http.js`, `server/view-as-redact.js`, `server/data-crypto.js`, everything
under `server/admin/` and everything under `server/routes/`. Backend, test, doc and config changes need no line. A new server
file that shows text to a person joins `SERVER_TEXT`, with a test. For a `Screens:` entry the validator opens the picture (the `changelog-screens` artifact of the pull request's `Tests` run) and checks that it shows the change; with `, nothing to see`, it checks that nobody can see the change.

- A change to a page names the page: `Screens: /<route>`, for example `Screens: /settings/privacy`. The route is a plain
  path: one leading `/`, lower case letters, digits, `/`, `_` and `-`. Add ` signed out` (`Screens: / signed out`) for a page
  that a person sees only signed out, such as the login page: the picture is then taken without a session. A page is `src/pages/`, `src/components/`,
  `src/ui/`, `src/styles/`, `server/mcp/ui/`, `server/share/` or `server/oauth/`. "not needed" is refused for these.
  Name the page where a person sees the change, not `/` by habit. For a change in the editor, `Screens: /draft/sample` opens a
  sample draft with two marks, and `Screens: /draft/sample mark mode` opens it in Mark mode. When the change shows only after a tap, add each button, tab or
  link by the text on it (an icon button by its label): `Screens: /draft/sample mark mode > 2 marks > History`. The picture is then the screen after
  the last tap. For a state that taps cannot reach (an error, an upload), or a very small change without words (the colour of a text, a dot), which the job can miss, take the picture yourself and use a `Screenshot:` line.
- CI takes each named page twice, with and without the pull request. When a person sees no difference between them, the job
  fails: name the page and the buttons that show the change. When nobody can see the change, end the line with
  `, nothing to see` (`Screens: /draft/sample, nothing to see`): the job passes when the pictures match, and the live notice
  sends text only. When they do not match, the picture is sent.
- The picture of that page is taken by CI, not by the task session: the `changelog-screens` job of `Tests` runs
  `scripts/changelog-screens.mjs` for each entry with a valid route (`Screens: /settings/privacy`), and uploads
  `<entry name>.png` as an artifact. The live notice of the deploy downloads it (`docs/operations/telegram.md`). A page
  entry with no artifact (the job failed, or the commit has no pull request) sends text only.
- The job's picture is 390 px wide, full page, light theme, English, at device scale 1 (scale 2 made the test page 355 KB,
  over the limit; 136 KB at scale 1). At most 200,000 bytes, checked by the job. `ui-shot` allows one answer, `404 /api/keys/me`
  for a dev user with no key record (server/routes/keys.js); every other failure still fails the picture.
- Any other visible change says `Screenshot: not needed, <reason>` when it needs no picture. A bare `not needed` fails.
- Put the picture line under `## Technical details`, as `Screenshot: img/<same name>.png` or `Screenshot: ![<text>](img/<same name>.png)`.
  The path is relative to the entry's folder. Any other link (`docs/changelogs/img/...`, a URL, a `../` path) fails the check.
- The PNG is at most 200,000 bytes (exactly 200,000 passes; the owner notice's `pictureBytes` limit, so a larger picture
  would be sent as text), at device scale 2, from the pull request's own build. Take it with the
  `ui-debug` skill's script: `node scripts/ui-shot.mjs --user admin --routes <page> --widths 390 --scale 2 --out test-results/ui-shot`.
  It writes `test-results/ui-shot/<route>-390-light-en.png`: `/` becomes `home`, `/admin/users` becomes `admin-users`.
  Copy that file to `docs/changelogs/img/<same name>.png`. It needs the built app and the local API (see the skill).
- `scripts/changelog-check.mjs` checks this and prints the missing or broken line, file or size.

## Old entries

Entries from before the template change have no `Area:` and `Link:` lines. The page shows them under "Earlier changes
(original text)". Their text stays as it is, except through a reviewed batch (task #369, steps 2 to 6).

A batch is a JSON array in `docs/changelog-rewrites/batch-<NN>.json`. Each item has `file`, `pr` (the pull request
address), `area` (from the Area list), `title` and `lines` (1 to 5 short lines). The script
`scripts/changelog-rewrite.mjs` rewrites each entry dated from 2026-11-11 on:

```sh
node scripts/changelog-rewrite.mjs docs/changelog-rewrites/batch-01.json           # dry run: prints the plan, writes nothing
node scripts/changelog-rewrite.mjs --write docs/changelog-rewrites/batch-01.json   # writes; a second run changes nothing
node scripts/changelog-rewrite.mjs --check docs/changelog-rewrites/batch-01.json   # exit 0 when each file is what --write makes
```

The rewritten file keeps its original text, byte for byte, under `## Technical details`. `--check` takes that original
from the history of the base branch: the newest version of the file there without the `## Technical details` heading. CI (`scripts/changelog-check.mjs`) lets a pull request change an existing
entry only when a batch in the same pull request passes `--check`. A deleted entry always fails the check.
Do not change an old entry by hand. An entry that already has `Area:` and `Link:` lines is refused by `--write`; its batch is made with `rewriteText` from the same script, and `--check` still verifies it (batch-06).
