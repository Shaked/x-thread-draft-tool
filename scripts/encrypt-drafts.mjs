// Encrypt existing drafts, command line (E273 task H14, #391). The job itself lives in server/encrypt-job.js (#771), which the
// admin route also calls, so both give the same counts. Modes, the account flag and the safety rules are described there.
// The usual way to run it is in the app (docs/operations/encrypt-drafts.md); this CLI stays for local runs and dry runs.
//
// Environment: DATABASE_URL_UNPOOLED (or DATABASE_URL); for --apply and --verify the master keys DRAFT_MASTER_KEY_1, 2, ...
// Exit codes: 0 done; 1 the job could not run (usage, no key, no cutover, database error); 2 stopped on a mismatch or a blocked row.

import path from 'node:path'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { BatchMismatch, DataCryptoError, UsageError, clientDb, runJob } from '../server/encrypt-job.js'

export { BatchMismatch, TABLES, UsageError, clientDb, otherColumns, runJob } from '../server/encrypt-job.js'

export function parseArgs(argv) {
  const modes = ['--dry-run', '--apply', '--verify', '--restore-plain'].filter((flag) => argv.includes(flag))
  if (modes.length > 1) throw new UsageError(`Use one mode only (got ${modes.join(', ')})`)
  const number = (flag) => {
    const at = argv.indexOf(flag)
    if (at === -1) return undefined
    const value = Number(argv[at + 1])
    if (!Number.isInteger(value) || value < 1) throw new UsageError(`${flag} needs a whole number`)
    return value
  }
  const known = new Set(['--dry-run', '--apply', '--verify', '--restore-plain', '--batch', '--max-batches'])
  for (const [i, arg] of argv.entries()) {
    if (arg.startsWith('--') && !known.has(arg)) throw new UsageError(`Unknown option ${arg}`)
    if (!arg.startsWith('--') && !['--batch', '--max-batches'].includes(argv[i - 1])) throw new UsageError(`Unexpected argument ${arg}`)
  }
  return { mode: (modes[0] ?? '--dry-run').slice(2), batch: number('--batch'), maxBatches: number('--max-batches') }
}

/** The report as lines of counts for a log and the job summary. */
export function formatReport(report) {
  const lines = [`mode: ${report.mode}`, `batches: ${report.batches} (size ${report.batch_size}), rolled back: ${report.rolled_back_batches}`, `locked drafts skipped: ${report.locked_drafts_skipped}`]
  if (report.locked_backups_to_clear) lines.push(`locked-draft backups an apply would clear: ${Object.entries(report.locked_backups_to_clear).map(([key, value]) => `${key}=${value}`).join(' ')}`)
  if (report.locked_backups_total) lines.push(`locked-draft backups in all: ${Object.entries(report.locked_backups_total).map(([key, value]) => `${key}=${value}`).join(' ')}`)
  for (const [table, counts] of Object.entries(report.tables)) lines.push(`${table}: ${Object.entries(counts).map(([key, value]) => `${key}=${value}`).join(' ')}`)
  for (const item of report.other_columns?.user_text_unsealed ?? []) lines.push(`user text still plain: ${item.column} (${item.non_empty_values} non-empty values)`)
  for (const item of report.other_columns?.admin_text_unsealed ?? []) lines.push(`admin text still plain: ${item.column} (${item.non_empty_values} non-empty values)`)
  for (const name of report.other_columns?.unclassified ?? []) lines.push(`unclassified text column: ${name}`)
  if (report.stopped) lines.push(`STOPPED: ${report.stopped}`)
  return lines
}

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL
  if (!url) throw new UsageError('DATABASE_URL_UNPOOLED (or DATABASE_URL) is not set')
  const args = parseArgs(process.argv.slice(2))
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const report = await runJob(clientDb(client), { mode: args.mode, batch: args.batch, maxBatches: args.maxBatches })
    const lines = formatReport(report)
    console.log(lines.join('\n'))
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Encrypt drafts\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`)
    process.exitCode = report.stopped ? 2 : 0
  } finally {
    await client.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    // Database errors can quote a row: show their code only. Our own errors and the crypto errors never hold a value.
    const ours = error instanceof UsageError || error instanceof BatchMismatch || error instanceof DataCryptoError
    console.error(ours ? `[encrypt-drafts] ${error.message}` : `[encrypt-drafts] unexpected ${error?.name ?? 'error'}${error?.code ? ` (code ${error.code})` : ''}; details are hidden because they could hold draft text`)
    process.exit(error instanceof BatchMismatch ? 2 : 1)
  })
}
