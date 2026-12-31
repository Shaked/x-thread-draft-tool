// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// Guard for tests/e2e-shards.json: CI runs only the files it names, so a spec file that is missing there would never run.
const shards = JSON.parse(readFileSync(new URL('../e2e-shards.json', import.meta.url), 'utf8'))
const read = (name) => readFileSync(new URL(`../e2e/${name}`, import.meta.url), 'utf8')
const specs = readdirSync(new URL('../e2e', import.meta.url), { recursive: true })
  .filter((name) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(name) && name !== 'screens.spec.ts')
const listed = Object.values(shards).flatMap((shard) => [...shard.marks, ...shard.first, ...shard.then])

describe('E2E shards', () => {
  it('has the four shards of the workflow, and none is empty', () => {
    expect(Object.keys(shards)).toEqual(['1', '2', '3', '4'])
    for (const shard of Object.values(shards)) expect(shard.then.length).toBeGreaterThan(0)
  })

  it('names every spec file exactly once', () => {
    expect([...listed].sort()).toEqual([...specs].sort())
  })

  it('gives the files that take turns one worker, in `marks`, and no other file', () => {
    const turns = specs.filter((name) => /^useMarks\(/m.test(read(name)))
    expect(turns).toContain('draft-marks.spec.ts')
    expect(Object.values(shards).flatMap((shard) => shard.marks).sort()).toEqual(turns.sort())
  })

  it('starts the other files that run in one worker first', () => {
    const serial = specs.filter((name) => /mode: 'serial'/.test(read(name)))
    expect(serial).toContain('writing-rules.spec.ts')
    const first = Object.values(shards).flatMap((shard) => shard.first)
    expect(serial.filter((name) => !first.includes(name))).toEqual([])
  })

  it('keeps the two longest mark files in different shards, because they take turns', () => {
    const shardOf = (name) => Object.keys(shards).find((key) => shards[key].marks.includes(name))
    expect(shardOf('draft-marks.spec.ts')).not.toBe(shardOf('mark-brush.spec.ts'))
  })
})
