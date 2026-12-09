// @vitest-environment node
// #961: the feature flag `header` (values right and left) uses the audience model of #956. It starts at audience admin with
// `right`, so nothing changes on deploy; /api/auth/me tells each account which layout it gets.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { FLAGS, loadFlagConfig } from '../../server/admin/flags.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const HEADER = { 'x-xt-admin': '1' }

let db
let adminCookie
let normalCookie

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  adminCookie = await db.cookieFor(await db.insertUser({ github_id: 960015, login: 'shaked' }))
  normalCookie = await db.cookieFor(await db.insertUser({ github_id: 1, login: 'alice' }))
})

beforeEach(async () => {
  await db.pg.query("delete from feature_flags where name = 'header'")
  await db.pg.query('delete from admin_audit')
})

const me = async (cookie) => (await (await route(apiRequest('/api/auth/me', { cookie }))).json()).user
const post = (body, cookie = adminCookie) => route(apiRequest('/api/admin/flags', { method: 'POST', cookie, headers: HEADER, body }))

describe('the header flag', () => {
  it('is in the flag list with the values right and left, and right is the default', () => {
    const flag = FLAGS.find((item) => item.name === 'header')
    expect(flag.values).toEqual(['right', 'left'])
    expect(FLAGS[3].name, 'encryption keeps its place: effectiveFlags reads it by index').toBe('encryption')
  })

  it('starts at audience admin with right, with no stored row: everyone gets right', async () => {
    expect((await loadFlagConfig()).header).toEqual({ audience: 'admin', value: 'right' })
    expect((await me(adminCookie)).flags.header).toBe('right')
    expect((await me(normalCookie)).flags.header).toBe('right')
    expect((await me(adminCookie)).flags_covered.header).toBe(true)
    expect((await me(normalCookie)).flags_covered.header).toBe(false)
  })

  it.each([
    ['none', 'right', 'right'],
    ['admin', 'left', 'right'],
    ['all', 'left', 'left']
  ])('value left, audience %s: the admin gets %s and a normal account gets %s', async (audience, forAdmin, forNormal) => {
    const res = await post({ name: 'header', value: 'left', audience })
    expect(res.status).toBe(200)
    const listed = (await res.json()).flags.find((flag) => flag.name === 'header')
    expect(listed).toMatchObject({ value: 'left', audience, effective: forAdmin, values: ['right', 'left'], default: 'right' })
    expect((await me(adminCookie)).flags.header).toBe(forAdmin)
    expect((await me(normalCookie)).flags.header).toBe(forNormal)
  })

  it('refuses an unknown value and a normal account, and changes nothing', async () => {
    expect((await post({ name: 'header', value: 'middle' })).status).toBe(400)
    expect((await post({ name: 'header', value: 'left', audience: 'all' }, normalCookie)).status).not.toBe(200)
    expect((await loadFlagConfig()).header).toEqual({ audience: 'admin', value: 'right' })
    expect((await me(normalCookie)).flags.header).toBe('right')
  })

  it('writes one audit row for the value and one for the audience', async () => {
    await post({ name: 'header', value: 'left', audience: 'all' })
    const { rows } = await db.pg.query('select action, details from admin_audit order by action')
    expect(rows.map((row) => [row.action, row.details.flag, row.details.from, row.details.to])).toEqual([
      ['set_flag', 'header', 'right', 'left'],
      ['set_flag_audience', 'header', 'admin', 'all']
    ])
  })
})
