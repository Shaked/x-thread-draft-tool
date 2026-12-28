# X Thread Draft Tool

A web app for drafting X threads, on the web or from your AI app. AI apps connect through the MCP connector, agents use the JSON API, drafts stay private (locked drafts are encrypted by your browser), and nothing is posted to X for you. The sign-in page says this in a tagline and three short points, with both sign-in buttons on one phone screen.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/YOUR_USERNAME/x-thread-draft-tool&env=GITHUB_CLIENT_ID,GITHUB_CLIENT_SECRET,SESSION_SECRET,PUBLIC_APP_URL)

## Features

### Composition
- **Multi-post threads** - Compose threads with unlimited posts
- **Rich content** - Add up to 4 images per post
- **Emoji picker** - Insert emojis directly into posts
- **Tweet embeds** - Embed existing tweets in your thread
- **Character counter** - Real-time 280-character limit tracking. A post over 280 is yours to keep (X shows it with Show more; posting it needs Premium): the editor asks once and never blocks Save
- **Thread numbering** - Automatic post numbering (1/n format)
- **Marks for the AI** - Point at words and say what should change, without editing: in mark mode a tap marks a word in one of five colours (fix the Hebrew, rephrase like me, shorter, clearer, my note), and in edit mode "Mark text" marks the selected characters; any mark can carry a note. Each post lists its marks, and the draft list shows how many are open. AI apps read the marks with `get_draft` (English and Hebrew, as text and JSON) and clear them with the edit that fixes the text. In mark mode a finger (or the mouse) swiped across words marks them in one stroke, and "Remove word" in the mark dialog takes one word out of a mark. With `mark_media` on, choose **Image** twice for two requests, combine **My posts** and **Embed** to quote an earlier post, or ask for a diagram. Check the request count to edit optional details, change diagram language and direction, or clear one request. Notes, removal requests and redraw instructions leave the original media in place. With the `mark_kinds` flag the Markers page (menu, Settings) adds markers of your own, each a name and what the AI should do, which mark mode offers next to the five colours, and "Scan my marks" asks Jev which markers the notes of your past marks ask for and adds one with a tap. Behind the `marks` flag and, for the swipe and "Remove word", the `mark_brush` flag, for media the `mark_media` flag, and for markers the `mark_kinds` flag, all off until the admin turns them on (`docs/features/draft-marks.md`)
- **Writing rules** - Keep your own rules for posts and threads, such as banned words, a limit on length, or a question for an AI, and check a draft against them in the editor, over the API or from an AI app. Each rule can be tested on its own examples. Behind the `writing_rules` flag, off until the admin turns it on (`docs/features/writing-rules.md`). How a check decides, as decision trees: [whiteboard](https://claude.ai/artifact/7dufmjdpoWS75irbSdpQ4B) (`docs/plans/rule-check-judges.md`)

### Storage & Sync
- **Cloud sync** - Auto-save drafts to Neon Postgres via the app's API
- **Version check on save** - Every save sends the version the editor last read (`If-Match`); a draft changed by another app is not overwritten
- **Conflict resolution** - A save on an older version gets 412 and a banner offers Show their changes / Keep mine
- **Published archive** - Mark drafts as published to archive them

### Sharing & Export
- **Private drafts, share links** - A draft opens only for its owner. Other people see it through a share link that expires (1 hour by default, up to 7 days) or works once
- **Lock a draft you already have** - In the editor, the lock button encrypts the draft and its whole history, images included, in your browser. Unlock turns it back into a normal draft. AI apps cannot do either
- **Share a locked draft** - Only your browser makes the link: it encrypts the thread with a new key that stays in the part of the link after `#`, which is never sent to the server. AI apps and the markdown link cannot read it
- **Privacy Policy and Terms** `/privacy` and `/terms` - Public static pages (text in the HTML, no JavaScript needed). `/privacy` includes the locked-draft privacy sentences in English and Hebrew; linked from the Private drafts settings
- **JSON export** - Download drafts for backup
- **Markdown export** - Export threads with formatting
- **Copy to clipboard** - The whole draft (every post with its text, link and images, as text and HTML), all text, with numbering, all links, or all image addresses

### User Experience
- **PWA support** - Install as mobile app, with a needle-and-thread app icon
- **Mobile responsive** - Works on all devices
- **GitHub or X sign-in** - Sign in with GitHub, or with X once its keys are set; the same verified email on both links them to one account
- **Draft management** - List, edit, and delete drafts

## Tech Stack

- **Frontend**: React 19 + Vite
- **API**: one Vercel Function (`api/handler.js`) under `/api`
- **Database**: Neon Postgres (`pg`)
- **Images**: Vercel Blob
- **Auth**: GitHub OAuth App + signed session cookie (`jose`)
- **Deployment**: Vercel
- **Styling**: Custom CSS
- **PWA**: vite-plugin-pwa

## Quick Start

### Option 1: Deploy to Vercel (Recommended)

1. Click the "Deploy with Vercel" button above
2. Follow [SETUP.md](./SETUP.md) for complete instructions
3. You'll need:
   - Neon database and two Vercel Blob stores, one private and one public (all free, added from the Vercel Marketplace)
   - A GitHub OAuth App

### Option 2: Local Development

1. Clone the repository:
   ```bash
   git clone https://github.com/YOUR_USERNAME/x-thread-draft-tool
   cd x-thread-draft-tool
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Create `.env.local` with the variables from [Environment Variables](#environment-variables).
   The API needs a Neon database and a `SESSION_SECRET`; the front end talks to `/api` on the same origin.

4. Run the front end:
   ```bash
   npm run dev
   ```

5. Open http://localhost:5173

Tests run without any external service: `npm run test:unit` (React and helper tests) and `npm run test:api` (API routes against an in-process Postgres, PGlite).
The UI style guide is `.claude/skills/ui-design.md`. After a change to it, an agent runs `npm run eval:style` (promptfoo through Claude Code, on the Claude subscription; never in CI; `npx` fetches promptfoo on first use, it is not installed with `npm ci`).

## API & agents

Every feature of the app is also available as a JSON API under `/api`, with the same
permissions as your GitHub account. Create a personal token at `/settings/tokens` (or get one
with GitHub's device flow via `npm run agent:login`, which keeps a short-lived access token and refreshes it), then use `Authorization: Bearer xt_...` or the access token.

- Discovery: [`/llms.txt`](./public/llms.txt) and [`/api/openapi.json`](./server/openapi.js)
- Agent guide with curl examples: [docs/agents/api.md](./docs/agents/api.md)
- Local API for development and tests: `npm run dev:api` (http://127.0.0.1:8787), then `npm run smoke`

Connect an AI app over MCP (Claude, Claude Code, Codex, ChatGPT): [docs/agents/mcp.md](./docs/agents/mcp.md), Hebrew: [docs/agents/mcp.he.md](./docs/agents/mcp.he.md).

## Project Structure

```
.
├── api/
│   └── handler.js         # The one Vercel Function; delegates to server/router.js
├── server/
│   ├── router.js          # Path/method dispatch, CSRF origin check, error mapping
│   ├── routes/            # auth.js, drafts.js, images.js, share.js
│   ├── share/render.js    # One-time share page + markdown renderers (pure JS)
│   ├── db.js              # Lazy pg pool (max 1 connection per function instance)
│   ├── session.js         # HS256 JWT session cookie
│   └── blob.js            # Vercel Blob put/delete wrappers
├── db/
│   └── migrations/        # Additive SQL, applied at build time by scripts/migrate.mjs
├── tests/
│   ├── unit/              # Vitest + Testing Library
│   ├── api/               # API route tests (PGlite)
│   └── e2e/               # Playwright
├── src/
│   ├── components/        # React components
│   │   ├── PostBox.jsx    # Individual post editor
│   │   ├── EmojiPicker.jsx
│   │   ├── ImageUpload.jsx
│   │   ├── TweetEmbed.jsx
│   │   ├── LoginPage.jsx
│   │   ├── DraftList.jsx
│   │   └── ...
│   ├── pages/
│   │   └── DraftEditor.jsx # Main editing page
│   ├── utils/
│   │   ├── api.js         # Same-origin client for /api
│   │   ├── images.js      # Image upload helpers
│   │   └── ...
│   ├── styles/                # Design tokens (tokens.css)
│   ├── App.css                # App shell styles (tokens only)
│   └── App.jsx                # Router setup
├── vercel.json            # Vercel configuration
└── vite.config.js         # Vite + PWA config
```

## Database Schema

The main tables in Neon Postgres (all of them: `db/migrations/`):

### `users`
- `id` - UUID (primary key); users migrated from Supabase keep their original UUID
- `github_id` - Unique GitHub account id (users are matched on this at sign-in); null for an account made by X sign-in
- `x_id` - Unique X account id, or null
- `github_email_hash`, `x_email_hash` - SHA-256 of the verified email from each provider (never the address)
- `login`, `name`, `avatar_url` - Profile fields from GitHub

### `drafts`
- `id` - UUID (primary key)
- `user_id` - UUID (foreign key to users)
- `title` - Text
- `posts` - JSONB (array of post objects)
- `is_published` - Boolean
- `published_at` - Timestamp
- `created_at` - Timestamp
- `updated_at` - Timestamp

### `share_tokens`
- `token` - UUID (primary key); share link
- `draft_id`, `created_by` - Draft and owner
- `expires_at` - When the link stops working (no value: one hour after `created_at`)
- `one_time` - true: the link works once; false: it works until it expires or is revoked
- `used`, `used_at` - Set atomically on first use (`used` only for one-time links)

### Post Object Structure
```json
{
  "id": "uuid",
  "text": "Post content",
  "images": ["url1", "url2"],
  "embeddedTweet": "https://x.com/user/status/123"
}
```

## Features in Detail

### Shareable Links

Each draft has a unique URL (`/draft/:id`). It opens only for the owner. To show a draft to someone else, use the **Share** menu: a reusable link with a chosen lifetime, or one of its two one-time items, "One-time X preview link" and "One-time link for an agent" (one-time links that stop after 1 hour). An admin also sees a **Viewers** button next to Share: who opened the draft's share links (a signed-in viewer by GitHub name and picture, an anonymous one by country, device, time and IP prefix), with a Clear button.

When the owner has the share-view log switched on (`share_views`, admin flags), the HTML share page tells the viewer, in English and Hebrew, that the author can see when the link was opened and how often, the viewer's country and part of their IP address, their browser and device, and their GitHub name and picture if signed in. The markdown answer has no such line. With the switch on, each successful open is also recorded (time, country, IP prefix, browser summary, GitHub account if signed in); they are kept for 30 days after the last visit, then deleted.


### X-thread preview links

The **Share** menu item "One-time X preview link" generates a one-time share token that stops after 1 hour, and copies a URL like:

`https://<your-app-domain>/x-thread-preview/<token>`

Why this shape: some edge gateway/CDN paths force `.html` URLs to `text/plain` regardless of response headers. The app route fetches the one-time HTML payload from `/api/share/<token>?format=html` and writes it into the document, avoiding `text/html` rewrite behavior on direct navigation.

Behavior:
- First successful open consumes the token and renders the styled HTML thread preview.
- Any later open, or any open after the link expires, returns an expired/invalid response (`410 Gone`).
- The "One-time link for an agent" item copies `/api/share/<token>.md` (markdown). The same rules apply.
- The **Share** button copies a reusable `/x-thread-preview/<token>` link that stops after 15 minutes, 1 hour (default), 1 day or 7 days.

### Published Feature

Mark a draft as "published" to:
- Move it to the Published tab
- Delete all uploaded images (to save storage)
- Archive the draft (read-only for owner too)

### Offline Support

The editor loads a draft from the server. When that fails for a reason other than signed out (401) or not found (404), it opens this browser's copy of the draft with a banner that says so.
- Service Worker (PWA) for the app shell
- IndexedDB keeps a copy of the last saved draft and, after a conflict, your text from a conflict; the editor opens the draft copy when a load fails (not on 401 or 404, which delete it)
- Every save sends `If-Match` with the draft version; a 412 means another app changed the draft, and the editor shows a banner instead of overwriting

### Image Upload

- Drag & drop or click to upload
- Automatic compression (max 1600px width)
- 4MB per image limit (uploads are checked by the API)
- 4 images per post max
- Stored in Vercel Blob (new uploads go to the private store); images are deleted when a draft is published or deleted

## Environment Variables

### Vercel (set by integrations)

- `DATABASE_URL` - Neon pooled connection string (used by the API)
- `DATABASE_URL_UNPOOLED` - Neon direct connection string (used by migrations at build time)
- `BLOB_READ_WRITE_TOKEN` - Vercel Blob store token (the old public store: existing images)
- `BLOB_PRIVATE_READ_WRITE_TOKEN` - the private Blob store token (new images, #387)

### Vercel (set by you, per environment)

- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` - GitHub OAuth App credentials
- `X_CLIENT_ID`, `X_CLIENT_SECRET` - optional, X OAuth 2.0 app (Sign in with X); without them the X button does not show. Steps: [docs/operations/x-sign-in.md](./docs/operations/x-sign-in.md)
- `SESSION_SECRET` - 32+ random bytes, e.g. `openssl rand -base64 48`
- `PUBLIC_APP_URL` - Public origin of the deployment, no trailing slash
- `TYPESAFE_API_KEY` - optional, TypeSafe key for quick yes or no checks against writing rules; without it those checks answer "not set up"

### Setup

See [SETUP.md](./SETUP.md) for detailed setup instructions.

## Cost

The app can run entirely for free:

- **Vercel Hobby**: Free for personal, non-commercial projects
- **Neon Free**: Free Postgres database
- **Vercel Blob Free**: Free storage quota

Images are deleted on publish, so storage stays small. Free-tier limits stop the service when exceeded; they do not bill.

## Contributing

Contributions are welcome! Please open an issue or PR.

### Documentation update policy

When a task changes behavior, contributors should update:
- `docs/features/*.md`
- `README.md` (if user-facing behavior/setup changed)
- a new timestamped changelog file under `docs/changelogs/` (`YYYYMMDD-HHMMSS-<slug>.md`)

## License

MIT (see [LICENSE](./LICENSE)), except the third-party files listed in THIRD_PARTY_LICENSES/, which keep their own licences.

## Credits

Built with React, Vercel, Neon, and Vercel Blob.

Some interface components come from [Rare UI](https://rareui.com) (MIT with Commons Clause and attribution; see THIRD_PARTY_LICENSES/rare-ui.md).
