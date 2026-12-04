// Vitest global setup for the API project. Applies the migrations once to a PGlite database,
// saves it as an uncompressed data dir (tar; gzip cost about 250 ms per file to unpack), and hands the file path to every API test file. Each file
// then loads that snapshot instead of replaying all migrations. The snapshot is cached under
// node_modules/.cache and keyed by a hash of db/migrations/*.sql, so a new migration rebuilds it.
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { applyMigrations } from '../../../scripts/migrate.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const MIGRATIONS_DIR = join(ROOT, 'db/migrations')
const CACHE_DIR = join(ROOT, 'node_modules/.cache/xt-test')

export function migrationsHash() {
  const hash = createHash('sha256')
  const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).sort()
  for (const name of files) {
    hash.update(name).update('\0').update(readFileSync(join(MIGRATIONS_DIR, name))).update('\0')
  }
  return hash.digest('hex')
}

// An empty, initialised database with no migrations. A test that needs a fresh database loads it instead of
// running initdb: new PGlite() costs 1.6-2.4 s, loading this file about 0.4 s. Keyed by the PGlite version.
function emptySnapshotPath() {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'node_modules/@electric-sql/pglite/package.json'), 'utf8'))
  return join(CACHE_DIR, `pglite-empty-${version}.tar`)
}

// Opening the file is the check: no separate exists-then-use step (CodeQL js/file-system-race).
function isCached(path) {
  try {
    closeSync(openSync(path, 'r'))
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

// Writes a dump under a private name, then renames it, so a parallel run never reads a half-written file.
async function saveDump(pg, path) {
  const dump = await pg.dumpDataDir('none')
  mkdirSync(CACHE_DIR, { recursive: true })
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, Buffer.from(await dump.arrayBuffer()))
  renameSync(temp, path)
}

// The empty snapshot and the migrated one come from one PGlite instance: initdb (new PGlite) is the slow step.
export default async function setup(project) {
  const path = join(CACHE_DIR, `pglite-${migrationsHash()}.tar`)
  const emptyPath = emptySnapshotPath()
  if (!isCached(path) || !isCached(emptyPath)) {
    const pg = new PGlite()
    await pg.query('select 1')
    if (!isCached(emptyPath)) await saveDump(pg, emptyPath)
    if (!isCached(path)) {
      await applyMigrations((text, params) =>
        params === undefined
          ? pg.exec(text).then((results) => ({ rows: results.at(-1)?.rows ?? [] }))
          : pg.query(text, params)
      )
      await saveDump(pg, path)
    }
    await pg.close()
  }
  project.provide('pgliteSnapshot', path)
  project.provide('pgliteEmptySnapshot', emptyPath)
}
