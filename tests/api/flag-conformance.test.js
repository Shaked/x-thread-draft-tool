// @vitest-environment node
// #975a: the feature flags follow the stack's contract (plugins/feature-flags, references/resolver.md). The fixture
// tests/api/fixtures/flag-conformance.json is a byte copy of Shaked/ai plugins/feature-flags/fixtures/conformance.json at
// commit e905438048ce6e926a69c1b7205481ab1abce27b. Never edit a row of it: a resolver that fails a row is the one to change.
// No database here: these are the pure functions of server/admin/flags.js.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FLAGS, effectiveFlags, isRemovable, resolveFlag } from '../../server/admin/flags.js'
import { roleOf } from '../../server/admin/role.js'

const fixture = JSON.parse(readFileSync('tests/api/fixtures/flag-conformance.json', 'utf8'))
const ADMIN_ID = 960015
const USER_ID = 1
const DAY_MS = 24 * 60 * 60 * 1000

// The rule before #975a (origin/main, server/admin/flags.js), kept as the reference: the new effectiveFlags must give the same answer for every case.
function previousEffectiveFlags(config, { githubId, ownEncryption } = {}) {
  const admin = roleOf(githubId) === 'admin'
  const defaultOf = (flag) => flag.values[0]
  const result = {}
  for (const flag of FLAGS) {
    const { audience, value } = config[flag.name]
    result[flag.name] = audience === 'all' || (audience === 'admin' && admin) ? value : defaultOf(flag)
  }
  const { audience, value } = config.encryption
  if (audience === 'none') result.encryption = defaultOf(FLAGS[3])
  else if (admin) result.encryption = value
  else if (FLAGS[3].values.includes(ownEncryption)) result.encryption = ownEncryption
  else result.encryption = audience === 'all' ? value : defaultOf(FLAGS[3])
  return result
}

describe('the stack conformance fixture', () => {
  const pick = (rows, flag, account) => rows.find(([name, who]) => name === flag && who === account)?.[2]

  it('is the 20 cases of the contract, none removed', () => {
    expect(fixture.cases).toHaveLength(20)
  })

  it.each(fixture.cases)('%s for %s gives %s', (name, account, expected) => {
    const flag = fixture.flags.find((item) => item.name === name)
    const got = resolveFlag(
      flag,
      { audience: flag.audience, value: flag.value },
      { isAdmin: fixture.accounts[account] === 'admin', override: pick(fixture.overrides, name, account), choice: pick(fixture.choices, name, account) }
    )
    expect(got).toBe(expected)
  })
})

describe('every flag of this app', () => {
  it('is chosen by an admin today (chooser admin); no flag lets a user pick yet', () => {
    expect(FLAGS.map((flag) => flag.chooser)).toEqual(FLAGS.map(() => 'admin'))
  })
})

describe('effectiveFlags gives the same answer as before #975a', () => {
  const configWith = (name, audience, value) =>
    Object.fromEntries(FLAGS.map((flag) => [flag.name, flag.name === name ? { audience, value } : { audience: 'admin', value: flag.values[0] }]))

  it('for every flag, audience and value, an admin and a normal account, and every own encryption value', () => {
    let checked = 0
    for (const flag of FLAGS) {
      for (const audience of ['none', 'admin', 'all']) {
        for (const value of flag.values) {
          const config = configWith(flag.name, audience, value)
          for (const githubId of [ADMIN_ID, USER_ID]) {
            for (const ownEncryption of [undefined, 'shadow', 'no', 'yes', 'rare']) {
              const label = `${flag.name} ${audience} ${value} ${githubId} ${ownEncryption}`
              expect(effectiveFlags(config, { githubId, ownEncryption }), label).toEqual(previousEffectiveFlags(config, { githubId, ownEncryption }))
              checked += 1
            }
          }
        }
      }
    }
    expect(checked).toBe(FLAGS.reduce((sum, flag) => sum + flag.values.length, 0) * 3 * 2 * 5)
  })

  it('an admin own encryption value is ignored: the admin always gets the flag value', () => {
    const config = configWith('encryption', 'admin', 'yes')
    expect(effectiveFlags(config, { githubId: ADMIN_ID, ownEncryption: 'no' }).encryption).toBe('yes')
    expect(effectiveFlags(config, { githubId: USER_ID, ownEncryption: 'no' }).encryption).toBe('no')
  })
})

describe('removable: listed for removal once everyone has had one value for 30 days', () => {
  const look = FLAGS.find((flag) => flag.name === 'look')
  const now = Date.parse('2026-12-17T12:00:00Z')
  const since = (days) => new Date(now - days * DAY_MS).toISOString()

  it('is true at 30 and 31 days, false at 29 days', () => {
    expect(isRemovable(look, { audience: 'all', since: since(29) }, now)).toBe(false)
    expect(isRemovable(look, { audience: 'all', since: since(30) }, now)).toBe(true)
    expect(isRemovable(look, { audience: 'all', since: since(31) }, now)).toBe(true)
  })

  it('is false for an audience of admin or none, for encryption, for a flag a user chooses, and without a row', () => {
    expect(isRemovable(look, { audience: 'admin', since: since(31) }, now)).toBe(false)
    expect(isRemovable(look, { audience: 'none', since: since(31) }, now)).toBe(false)
    expect(isRemovable(FLAGS.find((flag) => flag.name === 'encryption'), { audience: 'all', since: since(31) }, now)).toBe(false)
    expect(isRemovable({ ...look, chooser: 'user' }, { audience: 'all', since: since(31) }, now)).toBe(false)
    expect(isRemovable(look, { audience: 'all', since: null }, now)).toBe(false)
  })
})
