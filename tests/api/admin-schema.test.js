// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import { setupTestDb } from './helpers/db.js'

// Admin plan A1: the schema the admin tools rely on. Runs on the migrated PGlite snapshot.
let db

beforeAll(async () => {
  db = await setupTestDb()
})

const query = (text, params) => db.pg.query(text, params)

// Reads pg_constraint: the same question through information_schema was over 10 times slower and went over the time limit in CI.
async function foreignKeysPointingAt(table) {
  const { rows } = await query(
    `select source.relname as source_table, case fk.confdeltype when 'c' then 'CASCADE' else fk.confdeltype::text end as delete_rule
     from pg_constraint fk
     join pg_class source on source.oid = fk.conrelid
     where fk.contype = 'f' and fk.connamespace = 'public'::regnamespace and fk.confrelid = $1::text::regclass`,
    [`public.${table}`]
  )
  return rows
}

// Every table that reaches users through foreign keys, found by walking the schema from users.
async function tablesWithPathToUsers() {
  const reached = new Set(['users'])
  let grew = true
  while (grew) {
    grew = false
    for (const target of [...reached]) {
      for (const row of await foreignKeysPointingAt(target)) {
        if (!reached.has(row.source_table)) {
          reached.add(row.source_table)
          grew = true
        }
      }
    }
  }
  reached.delete('users')
  return [...reached].sort()
}

describe('009_admin.sql', () => {
  it('admin_audit has no foreign key, so an audit row survives the deletion of the user it names', async () => {
    const { rows } = await query(
      `select conname from pg_constraint where contype = 'f' and conrelid = 'public.admin_audit'::regclass`
    )
    expect(rows).toEqual([])
  })

  it('every foreign key that points at users, drafts, api_tokens or oauth_grants cascades on delete', async () => {
    const offenders = []
    for (const target of ['users', 'drafts', 'api_tokens', 'oauth_grants']) {
      for (const row of await foreignKeysPointingAt(target)) {
        if (row.delete_rule !== 'CASCADE') offenders.push(`${row.source_table} -> ${target} (${row.delete_rule})`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('the tables with a foreign key path to users are exactly the ones the A9 delete counts cover', async () => {
    // A new table that reaches users fails this test. Add it to the delete counts of A9 before you update this list.
    expect(await tablesWithPathToUsers()).toEqual([
      'api_token_cap_backup',
      'api_tokens',
      'bot_hooks',
      'custom_mark_kinds',
      'draft_marks',
      'draft_post_versions',
      'draft_revisions',
      'draft_rule_verdicts',
      'drafts',
      'image_files',
      'image_upload_links',
      'judge_calls',
      'mark_history',
      'mark_hook_deliveries',
      'mark_hook_limits',
      'mark_hook_requests',
      'mark_requests',
      'mcp_rate_limits',
      'oauth_codes',
      'oauth_grants',
      'oauth_tokens',
      'share_link_views',
      'share_tokens',
      'user_data_keys',
      'user_keys',
      'writing_rules'
    ])
  })

  it('adds the suspension columns to users', async () => {
    const { rows } = await query(
      `select column_name, data_type, is_nullable from information_schema.columns
       where table_schema = 'public' and table_name = 'users' and column_name in ('suspended_at', 'suspended_reason')
       order by column_name`
    )
    expect(rows.map((r) => [r.column_name, r.data_type, r.is_nullable])).toEqual([
      ['suspended_at', 'timestamp with time zone', 'YES'],
      ['suspended_reason', 'text', 'YES']
    ])
  })
})
