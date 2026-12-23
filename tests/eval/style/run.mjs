// `npm run eval:style`: runs the style suite with promptfoo and prints the pass count to paste in a PR.
// The model calls go through Claude Code (`claude -p`, see claude-code-provider.mjs): the Claude subscription of the
// session that runs this, no API key. Never run it in CI.
//
//   npm run eval:style                               the guide on this branch
//   STYLE_GUIDE=/path/to/old-ui-design.md npm run eval:style     another guide file (a "before" run)
//
// Exit code: 0 when every case passes, 1 when a case fails, 2 when the run could not reach Claude.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { guidePath } from './prompt.mjs'

const out = path.join('test-results', 'style-eval', 'results.json')
mkdirSync(path.dirname(out), { recursive: true })
rmSync(out, { force: true })

const env = {
  ...process.env,
  PROMPTFOO_DISABLE_TELEMETRY: '1',
  PROMPTFOO_DISABLE_UPDATE: '1',
  PROMPTFOO_DISABLE_SHARING: '1',
  PROMPTFOO_DISABLE_REMOTE_GENERATION: '1',
  PROMPTFOO_CONFIG_DIR: path.join(tmpdir(), 'promptfoo-style-eval')
}
// Not a dependency of the app: installing it added about 480 packages and 10 s to every CI job (#576). npx fetches the pinned version.
const args = ['--yes', 'promptfoo@0.126.0', 'eval', '-c', 'tests/eval/style/promptfooconfig.yaml', '--no-cache', '--no-progress-bar', '--no-table', '-j', '4', '-o', out]
spawnSync('npx', args, { env, stdio: ['ignore', 'ignore', 'inherit'] })

let rows
try {
  rows = JSON.parse(readFileSync(out, 'utf8')).results.results
} catch (error) {
  console.error(`No results file: promptfoo did not finish (${error.message}).`)
  process.exit(2)
}

const failed = rows.filter((row) => !row.success)
const unreachable = rows.filter((row) => row.error && /claude (did not start|-p exited)/.test(row.error))
for (const row of failed) {
  const reasons = (row.gradingResult?.componentResults ?? []).filter((part) => !part.pass).map((part) => part.reason)
  console.log(`FAIL ${row.testCase.description}: ${(reasons.length ? reasons.join(' | ') : row.error ?? 'no reason').replace(/\s+/g, ' ').slice(0, 300)}`)
}
console.log(`${rows.length - failed.length} of ${rows.length} passed (guide: ${guidePath()})`)
if (unreachable.length) {
  console.error(`${unreachable.length} cases could not reach Claude through Claude Code: ${unreachable[0].error}`)
  process.exit(2)
}
process.exit(failed.length ? 1 : 0)
