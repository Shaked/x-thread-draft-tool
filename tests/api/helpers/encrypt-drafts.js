// Shared setup of the encrypt-drafts API tests (#391): tests/api/encrypt-drafts.test.js, encrypt-drafts-modes.test.js and encrypt-drafts-cleanup.test.js.
// One file became three so each stays under the per-file time budget. Fake data and a constant fake master only.
import { afterAll, beforeAll, beforeEach } from 'vitest'
import { fingerprintOf, loadMasters, wrapUserKey } from '../../../server/data-crypto.js'
import { runJob } from '../../../scripts/encrypt-drafts.mjs'
import { setupTestDb } from './db.js'

export const MASTER_BYTES = Buffer.alloc(32, 21)
export const ENV = { DRAFT_MASTER_KEY_1: MASTER_BYTES.toString('base64') }
export const MARK = 'ENCMARK-qzxwvu'

export let t
export let db
export let alice
export let bob
export let carol
export let fixture

export const q = (text, params) => t.pg.query(text, params)
// Every job run ends with the same lookup of the table columns (information_schema, about 8 ms in PGlite). The schema does not change
// inside a file, so the adapter runs that one lookup once per database and gives the same rows to the next runs. Data queries are never cached.
const adapter = (pg) => {
  let columnRows
  return {
    query: async (text, params) => {
      if (!/\binformation_schema\.columns\b/.test(text)) return pg.query(text, params)
      columnRows ??= await pg.query(text, params)
      return columnRows
    },
    transaction: (fn) => pg.transaction((tx) => fn((text, params) => tx.query(text, params)))
  }
}
export const run = (mode, extra = {}) => runJob(db, { mode, env: ENV, ...extra })
export const plainCounts = async () => (await run('dry-run')).tables

/** Every stored value of the three tables and the backup columns, so a test can say "nothing changed". */
export async function dump(withBackup = false) {
  const cols = withBackup ? ', plain_backup' : ''
  return {
    drafts: (await q(`select id, title, posts, version${cols} from drafts order by id`)).rows,
    revisions: (await q(`select draft_id, seq, title${cols} from draft_revisions order by draft_id, seq`)).rows,
    versions: (await q(`select draft_id, post_id, seq, body${cols} from draft_post_versions order by draft_id, post_id, seq`)).rows
  }
}

export async function seed() {
  await t.reset()
  await q('delete from data_key_masters')
  await q(`insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (1, $1, now())`, [fingerprintOf(new Uint8Array(MASTER_BYTES))])
  alice = await t.insertUser({ github_id: 7001, login: 'alice' })
  bob = await t.insertUser({ github_id: 7002, login: 'bob' })
  carol = await t.insertUser({ github_id: 7003, login: 'carol' })
  // alice already has a key (made by a sealed write); bob has none yet.
  const { masters } = await loadMasters(ENV)
  const wrapped = await wrapUserKey(masters.get(1), { userId: alice.id, keyNo: 1 }, new Uint8Array(32).fill(5))
  await q('insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, 1, 1, $2)', [alice.id, wrapped])
  const post = (id, text, extra = {}) => ({ id, text, images: [], embeddedTweet: null, ...extra })
  const a1 = await t.insertDraft(alice.id, { title: `${MARK} title one`, posts: [post('a', `${MARK} first`, { embeddedTweet: `${MARK} embed` }), post('b', 'second post')] })
  const a2 = await t.insertDraft(alice.id, { title: 'שרשור בעברית', posts: [post('c', 'טקסט בעברית')] })
  const b1 = await t.insertDraft(bob.id, { title: 'bob draft', posts: [post('d', 'bob text')] })
  await t.insertDraft(bob.id, { title: '', posts: [post('e', ''), post('f', 'x', { embeddedTweet: '   ' })] })
  // History: an edit makes revisions and post versions with plain text (the trigger writes them).
  await q(`update drafts set title = $2, posts = $3::jsonb, version = version + 1 where id = $1`, [a1.id, `${MARK} title two`, JSON.stringify([post('a', `${MARK} first edited`), post('b', 'second post')])])
  await q(`update drafts set title = $2, version = version + 1 where id = $1`, [b1.id, 'bob draft v2'])
  // A locked draft holds client-sealed text: the job never touches it.
  const locked = await t.insertDraft(carol.id, { title: 'locked-title-not-ours', posts: [post('l', 'locked-text-not-ours')] })
  await q('update drafts set locked = true where id = $1', [locked.id])
  fixture = { a1, a2, b1, locked }
  return fixture
}

/** Registers the hooks of the encrypt-drafts tests: a PGlite database, seeded again before each test. Call it once at the top of the file. */
export function useEncryptSetup() {
  beforeAll(async () => {
    t = await setupTestDb()
    db = adapter(t.pg)
  })
  afterAll(() => t?.pg.close())
  beforeEach(async () => {
    await seed()
  })
}

export const setFlag = (user, value) => q(`update users set ui_flags = jsonb_build_object('encryption', $2::text) where id = $1`, [user.id, value])
export const backupsOf = async (user) =>
  (await q(
    `select (select count(*)::int from drafts where user_id = $1 and plain_backup is not null) as drafts,
            (select count(*)::int from draft_revisions r join drafts d on d.id = r.draft_id where d.user_id = $1 and r.plain_backup is not null) as revisions,
            (select count(*)::int from draft_post_versions v join drafts d on d.id = v.draft_id where d.user_id = $1 and v.plain_backup is not null) as versions`,
    [user.id]
  )).rows[0]
