# CI/CD Notes

## Local
- Pre-commit hook runs `npm run precommit:checks`.
- `precommit:checks` runs lint + unit tests.

## Build and migrations
- `vercel.json` build command: `node scripts/migrate.mjs && vite build`. Migrations run on every Vercel build (Production and Preview each use their own Neon database).
- `scripts/migrate.mjs` warns and skips when `DATABASE_URL_UNPOOLED` is not set, so local builds still work. `npm run db:migrate` runs it with `--strict`, which fails instead.
- Migrations are additive only; the `checks` job (step "Lint database migrations") fails on destructive SQL in `db/migrations/`. It reads each file as one text, so a statement split over lines is refused, as in `tests/api/oauth-migration.test.js`. The test and the workflow allow only the complete line that makes `users.github_id` optional for X sign-in, approved on 2026-12-06 in #830. It deletes no data.
- The migration test starts one empty PGlite instance, checks the full ordered file list on the first run, then verifies that the second run skips every applied migration.

## GitHub Actions
- `.github/workflows/tests.yml`: the `checks` job lints migrations, runs the static checks and then the smoke test against the local API; the unit and API tests run in six `Unit tests shard n/6` jobs (`npm run test:budget -- --shard=n/6`, split by `tests/shard-assignment.json`, see `docs/operations/shard-timings.md`); each shard is a check of its own, and a merge needs all of them green (#576 removed the jobs that summed them up). E2E is the default gate and runs in four shards (`e2e-shard`, `E2E_SHARD=n`, #576; `tests/e2e-shards.json` names the files of each shard, the mark files that share one worker (`marks`) and the others that start first, and a new spec file needs a line there). The `chromium` Playwright project starts the local API (`npm run dev:api`, port 8787) and the built app (`vite preview`, port 4173) itself, unless `XT_BASE_URL` points at a deployment. On a laptop an already running preview on port 4173 is reused, so stop it first to test a fresh build.
- `.github/workflows/encrypt-drafts.yml`: manual dry run of `scripts/encrypt-drafts.mjs` (#391, #771) against the production database, whose address it reads from 1Password on `main`. Counts only in the log. Runbook: `docs/operations/encrypt-drafts.md`.
- `.github/workflows/sync-secrets.yml`: manual copy of named secrets from 1Password to Vercel. Guide: `docs/operations/secrets.md`.
- Removed: `keep-supabase-alive.yml` (Neon Free does not pause), `supabase-deploy.yml`, and on 2026-12-25 `supabase-backup.yml` and `data-migrate.yml` (the Supabase move ended on 2026-11-07, and their Supabase secrets are no longer stored).

## Speed metrics
- `scripts/speed-metrics.mjs` measures the four stages of `docs/plans/speed.md` section 1 (CI, merge wait, Vercel, smoke) from the GitHub API only. It writes `speed.json` and `speed.md`; the job summary shows `speed.md`. A wait for a runner is not running time: it is in the column "Waiting".
- Manual run: Actions, "Speed metrics", "Run workflow", input `last` (default 50). It prints the p90 table to the job log, sends one Telegram line when a stage's p90 is over its limit, and keeps the artifact `speed-metrics` for 90 days.
- Per merge: `metrics-daily.yml` stores the stages of every merge with `ok` or `over` ([metrics-daily.md](metrics-daily.md)), and the daily check reads the slow ones. No issue and no message.
- Local: `GITHUB_TOKEN=<read token> GITHUB_REPOSITORY=Shaked/x-thread-draft-tool node scripts/speed-metrics.mjs --last 50`. The token needs read access only.

## Request timing (`[perf]`)
Every API request logs one line `[perf] {...}` on the function's log and sends a `server-timing` header. The line has `m` (method), `p` (the route template, such as `/drafts/:id`, or `unmatched`; never a real path, id, token, header, body or query), `s` (status), `ms` (total time), `q` (SQL round trips), `db` (ms spent in SQL and connecting), `conn` (new connections opened), `cold` (1 for the first request of a function instance), `region` (`VERCEL_REGION`, the region the function ran in), and for MCP, `rpc` and `tool`. To read it in production, use the Vercel log search for `[perf]` over the last 30 minutes. A high `conn` with `cold` 0 means the pool reconnected after an idle period, and `db` close to `ms` means the database is the slow part. `npm run smoke` prints a `TIME` line per step with the client time and the server header.
