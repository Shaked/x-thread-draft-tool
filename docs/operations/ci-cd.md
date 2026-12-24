# CI/CD Notes

## Local
- Pre-commit hook runs `npm run precommit:checks`.
- `precommit:checks` runs lint + unit tests.

## Build and migrations
- `vercel.json` build command: `node scripts/migrate.mjs && vite build`. Migrations run on every Vercel build (Production and Preview each use their own Neon database).
- `scripts/migrate.mjs` warns and skips when `DATABASE_URL_UNPOOLED` is not set, so local builds still work. `npm run db:migrate` runs it with `--strict`, which fails instead.
- Migrations are additive only; the `checks` job (step "Lint database migrations") fails on destructive SQL in `db/migrations/`. It reads each file as one text, so a statement split over lines is refused, as in the unit test `tests/api/oauth-migration.test.js`.

## GitHub Actions
- `.github/workflows/tests.yml`: the `checks` job lints migrations, runs the static checks and then the smoke test against the local API; the unit and API tests run in five `Unit tests shard n/5` jobs (`npm run test:budget -- --shard=n/5`, split by `tests/shard-assignment.json`, see `docs/operations/shard-timings.md`); each shard is a check of its own, and a merge needs all of them green (#576 removed the jobs that summed them up). E2E is the default gate and runs in four shards (`e2e-shard`, `--shard=n/4`, #576; `PWTEST_SHARD_WEIGHTS` sets how many tests each shard gets, so that they take equal time). The `chromium` Playwright project starts the local API (`npm run dev:api`, port 8787) and the built app (`vite preview`, port 4173) itself, unless `XT_BASE_URL` points at a deployment. On a laptop an already running preview on port 4173 is reused, so stop it first to test a fresh build.
- `.github/workflows/supabase-backup.yml`: manual, encrypted backup of Supabase (pre-migration). Kept until Supabase is deleted.
- `.github/workflows/data-migrate.yml`: manual copy of Supabase data into Neon and Blob. Dry run unless `apply` is set.
- `.github/workflows/encrypt-drafts.yml`: manual run of `scripts/encrypt-drafts.mjs` (#391) against the `preview` or `production` environment: dry run, apply in batches, verify, restore. Counts only in the log. Runbook: `docs/operations/encrypt-drafts.md`.
- `.github/workflows/sync-secrets.yml`: manual copy of named secrets from 1Password to Vercel. Guide: `docs/operations/secrets.md`.
- Removed: `keep-supabase-alive.yml` (Neon Free does not pause) and `supabase-deploy.yml`.

## Speed metrics
- `scripts/speed-metrics.mjs` measures the four stages of `docs/plans/speed.md` section 1 (CI, merge wait, Vercel, smoke) from the GitHub API only. It writes `speed.json` and `speed.md`; the job summary shows `speed.md`. A wait for a runner is not running time: it is in the column "Waiting".
- Manual run: Actions, "Speed metrics", "Run workflow", input `last` (default 50). It prints the p90 table to the job log, sends one Telegram line when a stage's p90 is over its limit, and keeps the artifact `speed-metrics` for 90 days.
- Per merge: after each production `Smoke test (deployed)` run, the same workflow measures that merge and writes one `::warning::` per stage over its limit. It never fails the run.
- Local: `GITHUB_TOKEN=<read token> GITHUB_REPOSITORY=Shaked/x-thread-draft-tool node scripts/speed-metrics.mjs --last 50`. The token needs read access only.

## Request timing (`[perf]`)
Every API request logs one line `[perf] {...}` on the function's log and sends a `server-timing` header. The line has `m` (method), `p` (the route template, such as `/drafts/:id`, or `unmatched`; never a real path, id, token, header, body or query), `s` (status), `ms` (total time), `q` (SQL round trips), `db` (ms spent in SQL and connecting), `conn` (new connections opened), `cold` (1 for the first request of a function instance), `region` (`VERCEL_REGION`, the region the function ran in), and for MCP, `rpc` and `tool`. To read it in production, use the Vercel log search for `[perf]` over the last 30 minutes. A high `conn` with `cold` 0 means the pool reconnected after an idle period, and `db` close to `ms` means the database is the slow part. `npm run smoke` prints a `TIME` line per step with the client time and the server header.
