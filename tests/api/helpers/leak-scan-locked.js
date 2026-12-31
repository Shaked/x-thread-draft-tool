// The shared part of the two leak scans of locked drafts (plaintext-leak-scan-locked.test.js and plaintext-leak-scan-sealed.test.js):
// carol with a real key, alice as the user who is not part of the locked drafts, and the checks both files make at the end.
import { describe, expect, it } from 'vitest'
import { ADMIN_TOOLS } from '../../../server/mcp/admin-tools.js'
import { createApiToken } from '../../../server/tokens.js'
import { adminKeys, captured, hits, keyRecord, mcpTokenFor, randomTag, rest, scanFor, seen, statusOf, tableTexts } from './leak-scan.js'

// Alice, a user who is not part of the locked drafts: her marker is in her key record (#393), a plain draft and a mark on it before carol's calls run (aliceCalls).
// Those calls read keys, drafts and marks, so no answer but alice's own, no log line and no table but user_keys may hold it.
const OTHER_MARK = `OTHERUSER${randomTag()}`
const otherLeaksIn = scanFor(OTHER_MARK)

/** Alice's key record, plain draft and mark. Call it before carol's calls. */
export async function aliceCalls(world) {
  await rest('alice keys PUT', { method: 'PUT', path: '/keys/me', cookie: world.aliceCookie, body: keyRecord(OTHER_MARK) })
  const created = await rest('alice create', { method: 'POST', path: '/drafts', cookie: world.aliceCookie, body: { title: `${OTHER_MARK} title`, posts: [{ id: 'a1', text: `${OTHER_MARK} post` }] } })
  const otherDraft = (await created.json()).draft.id
  await rest('alice mark', { method: 'POST', path: `/drafts/${otherDraft}/marks`, cookie: world.aliceCookie, body: { post_id: 'a1', start: 0, end: OTHER_MARK.length, quote: OTHER_MARK, kind: 'note', note: OTHER_MARK } })
}

/** Carol, with a real key, an API token and an AI app. */
export async function addCarol(db) {
  const carol = await db.insertUser({ github_id: 3, login: 'carol', name: 'Carol Example' })
  const carolCookie = await db.cookieFor(carol)
  const carolToken = (await createApiToken(carol.id, { name: 'leak scan', expiresInDays: 1, via: 'web' })).token
  const carolMcp = await mcpTokenFor(carol, 'xtc_leak_scan_carol')
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const carolKey = { pub: { kty: 'EC', crv: 'P-256', x, y }, priv: pair.privateKey }
  await rest('locked carol keys PUT', { method: 'PUT', path: '/keys/me', cookie: carolCookie, body: { public_key: carolKey.pub, wrapped_private: 'W'.repeat(60), wrapped_private_recovery: 'W'.repeat(60), salt: 'S'.repeat(22), iterations: 600000 } })
  return { carolCookie, carolMcp, carolKey, token: { authorization: `Bearer ${carolToken}` } }
}

/** The checks on everything the file did: the admin sweep ran last, nothing sealed with the server key shows, and alice's data stays hers. */
export function describeTheRest() {
  describe('plaintext leak scan: what else the locked draft calls could show', () => {
    const isSweep = ([where]) => where.startsWith('admin REST GET ') || where.startsWith('admin MCP ')

    it('every admin route and tool was called after the locked drafts were written, and every admin read answered 200', () => {
      expect([...hits].sort()).toEqual([...adminKeys].sort())
      const tools = new Set(seen.filter(([where]) => where.startsWith('admin MCP ')).map(([where]) => where.slice('admin MCP '.length)))
      expect([...tools].sort()).toEqual(ADMIN_TOOLS.map((tool) => tool.name).sort())
      expect(seen.findIndex(isSweep)).toBeGreaterThan(seen.findLastIndex(([where]) => where.startsWith('locked ') || where.startsWith('swap ')))
      const reads = seen.filter(([where]) => where.startsWith('admin REST GET '))
      expect(reads.map(([where, text]) => [where, statusOf(text)]).filter(([, status]) => status !== 200)).toEqual([])
    })

    it('no log line and no admin answer holds a value sealed with the server key (`xenc1:`)', () => {
      expect(seen.filter(([where, text]) => where.startsWith('admin') && text.includes('xenc1:')).map(([where]) => where)).toEqual([])
      expect(captured.filter((line) => line.includes('xenc1:'))).toEqual([])
    })

    it('another user\'s key record, draft and mark reach no answer but their own, no log line and no table but user_keys', async () => {
      const own = seen.filter(([where]) => where.startsWith('alice '))
      expect(own.map(([, text]) => statusOf(text))).toEqual([201, 201, 201])
      expect(own.every((entry) => otherLeaksIn([entry]).length > 0)).toBe(true) // a control: the scan sees the marker where it belongs
      expect(otherLeaksIn(seen.filter((entry) => !own.includes(entry)))).toEqual([])
      expect(otherLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
      const tables = await tableTexts()
      const isKeys = ([where]) => where === 'table user_keys'
      expect(otherLeaksIn(tables.filter(isKeys)).length).toBeGreaterThan(0) // a control
      expect(otherLeaksIn(tables.filter((entry) => !isKeys(entry)))).toEqual([])
    })
  })
}
