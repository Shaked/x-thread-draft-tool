---
name: verify-thread-draft
description: Launch the app locally and drive one signed-in editor session without GitHub, to check that a draft opens, saves and conflicts the way the editor really does. Use it before you claim an editor or sync change works.
---

# Skill: verify a thread draft in the real editor

Run the app on your machine, sign in with a fixture user, open one draft and record the clicks below. No GitHub account and no real secret is used.
The sign-in steps are the ones in `.claude/skills/ui-debug/SKILL.md`; read that skill for screenshots and layout checks.

## 1. Start the servers
1. `npm ci` once.
2. Terminal 1: `npm run dev:api` (`scripts/dev-api.mjs`). It serves the API on `http://127.0.0.1:8787` with an in-memory database and a folder for images. Add `-- --data-dir .dev-db` to keep drafts between runs.
3. Terminal 2: `npm run dev -- --host 127.0.0.1`. Vite serves the app on `http://127.0.0.1:5173` and proxies `/api` to the dev API.
   For a run that must not run effects twice (one-use links), use `npm run build` and `npx vite preview --host 127.0.0.1 --port 4173 --strictPort` instead.
4. Run both in the background and stop them when you finish. Never point this at a deployed site with real accounts.

## 2. Sign in without GitHub
- `POST http://127.0.0.1:8787/api/dev/session` with `{"login": "verify-user"}` answers a session cookie. `POST /api/dev/token` answers a bearer token for API calls.
- In a Playwright script, call the session route with `context.request.post`, then open the page in the same context.
- The API accepts cookie writes only from its own origin (`http://127.0.0.1:8787`), and the page runs on another. Re-send every non-GET `/api/**` call with that origin, as `runCase` in `scripts/ui-shot.mjs` does: `context.route('<app origin>/api/**', route => route.fetch({ headers: { ...route.request().headers(), origin: '<api origin>' } }).then(r => route.fulfill({ response: r })))`. Without it a save answers 403 and never reaches the saved state.
- Never print or commit a token.

## 3. Seed one draft
With the session or token: `POST /api/drafts` with a title and two posts. Open `/draft/<id>` (the draft id the answer returns) in the browser.

## 4. Clicks to record
Record each click and what you saw (screenshot with `scripts/ui-shot.mjs`, or Playwright).
1. Open the draft. The editor loads it from `GET /api/drafts/<id>`. Nothing is read from the browser's IndexedDB on load.
2. Type in post 1. Wait for the saved state. The save is `PATCH /api/drafts/<id>` with `If-Match` set to the version the editor last read or saved; the answer carries the next version.
3. Reload the page. The edit is still there, read from the server.
4. Conflict: with the token, `PATCH` post 1's text with the current version as `If-Match`, then type in post 1 at once (within 4 s, before the live check shows the change). The save gets 412 and the editor shows the banner with "Show their changes" and "Keep mine". A change to another post is merged and shows "Changes from another app were added" instead.
5. Load failure: after the draft was opened once (so IndexedDB holds a copy), make only `GET /api/drafts/<id>` fail with `page.route('**/api/drafts/<id>', route => route.abort())`, then reload. The editor shows its load error; it does not open the cached copy. (Setting the whole context offline also stops the app shell from loading under `npm run dev`, so it does not test this.)
6. Signed out: clear the cookie and type. The editor says "Not saved".
Pass means each step above showed what it says, with no console error except the expected 412, 401 and the aborted draft load.

## 5. Report
Say which steps you ran, which passed, and which you did not run ("not checked"). Put the screenshots in the pull request, not in git, unless the change is a visible one.
