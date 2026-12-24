// @vitest-environment node
// E273 task H13a1 (#677): server/data-crypto.js. Fake data and fake keys only (constant bytes, never a real key).
import { describe, expect, it } from 'vitest'
import { DataCryptoError, SEALED_RE, collisionScan, fingerprintOf, loadMasters, looksSealed, macOf, newUserKeyBytes, open, openUserKey, openUserKeys, readValue, seal, deriveKeys, wrapUserKey } from '../../server/data-crypto.js'

const b64 = (byte) => Buffer.alloc(32, byte).toString('base64')
const ENV = { DRAFT_MASTER_KEY_1: b64(1), DRAFT_MASTER_KEY_2: b64(2) }
const where = { userId: 'user-a', draftId: 'draft-1', postId: 'p1', field: 'text' }
const TEXTS = ['\uFEFFstarts with a byte order mark', 'Hello world', 'שלום עולם, זה שרשור', '👩‍👩‍👧‍👦 family 🚀', '', 'x'.repeat(4000)]

async function setup(env = ENV) {
  const { masters, active } = await loadMasters(env)
  const bytes = newUserKeyBytes()
  const wrapped = await wrapUserKey(masters.get(active), { userId: 'user-a', keyNo: 1 }, bytes)
  const row = { key_no: 1, master_no: active, wrapped }
  const keys = await deriveKeys(bytes, 1)
  return { masters, active, row, keys }
}

describe('data-crypto', () => {
  it('round-trips title, text and embedded tweet in several scripts, and never shows the plain text', async () => {
    const { keys } = await setup()
    for (const field of ['title', 'text', 'embeddedTweet']) {
      for (const text of TEXTS) {
        const w = { ...where, postId: field === 'title' ? '' : 'p1', field }
        const sealed = await seal(keys, w, text)
        expect(SEALED_RE.test(sealed)).toBe(true)
        expect(await open(keys, w, sealed)).toBe(text)
      }
    }
    const sealed = await seal(keys, where, 'שלום עולם secret-phrase')
    for (const piece of ['secret-phrase', 'secr', 'שלום', 'עולם']) expect(sealed).not.toContain(piece)
  })

  it('seals and opens a mark quote and note, and a value sealed for one mark id does not open for another (draft-marks Task 1)', async () => {
    const { keys } = await setup()
    for (const field of ['markQuote', 'markNote']) {
      for (const text of TEXTS) {
        const w = { userId: 'user-a', draftId: 'draft-1', postId: 'mark-1', field }
        const sealed = await seal(keys, w, text)
        expect(SEALED_RE.test(sealed)).toBe(true)
        expect(await open(keys, w, sealed)).toBe(text)
        await expect(open(keys, { ...w, postId: 'mark-2' }, sealed)).rejects.toMatchObject({ status: 500 })
        await expect(open(keys, { ...w, field: field === 'markQuote' ? 'markNote' : 'markQuote' }, sealed)).rejects.toMatchObject({ status: 500 })
        await expect(open(keys, { ...w, field: 'text' }, sealed)).rejects.toMatchObject({ status: 500 })
      }
    }
    const w = { userId: 'user-a', draftId: 'draft-1', postId: 'mark-1', field: 'markNote' }
    expect(await seal(keys, w, 'שלום עולם secret-note')).not.toContain('secret-note')
    expect(await macOf(keys, w, 'same')).not.toBe(await macOf(keys, { ...w, postId: 'mark-2' }, 'same'))
  })

  it('seals a writing rule for its user and its id only, and says "rule" when it does not open (#1053 Task 1)', async () => {
    const { keys } = await setup()
    const w = { userId: 'user-a', draftId: '', postId: 'rule-1', field: 'ruleBody' }
    const sealed = await seal(keys, w, '{"title":"secret-rule שלום"}')
    expect(sealed).not.toContain('secret-rule')
    expect(await open(keys, w, sealed)).toBe('{"title":"secret-rule שלום"}')
    for (const moved of [{ postId: 'rule-2' }, { userId: 'user-b' }, { draftId: 'draft-1' }, { field: 'ruleVerdict' }]) {
      await expect(open(keys, { ...w, ...moved }, sealed)).rejects.toMatchObject({ status: 500 })
    }
    await expect(open(await deriveKeys(newUserKeyBytes(), 1), w, sealed)).rejects.toThrow('The ruleBody of this rule could not be opened')
    await expect(readValue(sealed, w, { keys: new Map(), cutover: true })).rejects.toThrow('The key of this rule is missing')
    const answer = { userId: 'user-a', draftId: 'draft-1', postId: 'default:voice', field: 'ruleVerdict' }
    const verdict = await seal(keys, answer, '{"result":"pass"}')
    expect(await open(keys, answer, verdict)).toBe('{"result":"pass"}')
    await expect(open(keys, { ...answer, draftId: 'draft-2' }, verdict)).rejects.toThrow('The ruleVerdict of this draft could not be opened')
  })

  it('fails to open under a wrong key, a wrong key_no, or a moved value', async () => {
    const { keys } = await setup()
    const other = await deriveKeys(newUserKeyBytes(), 1)
    const sealed = await seal(keys, where, 'hello')
    await expect(open(other, where, sealed)).rejects.toMatchObject({ status: 500 })
    await expect(open({ ...keys, keyNo: 2 }, where, sealed)).rejects.toMatchObject({ status: 500 })
    for (const moved of [{ field: 'embeddedTweet' }, { postId: 'p2' }, { draftId: 'draft-2' }, { userId: 'user-b' }]) {
      await expect(open(keys, { ...where, ...moved }, sealed)).rejects.toBeInstanceOf(DataCryptoError)
    }
    const [a, b, mac, payload] = sealed.split(':')
    const flipped = `${a}:${b}:${mac}:${payload.slice(0, -2)}${payload.endsWith('AA') ? 'BB' : 'AA'}`
    const error = await open(keys, where, flipped).catch((e) => e)
    expect(error.status).toBe(500)
    expect(error.message).not.toContain('xenc1')
  })

  it('MAC: equal for equal text in one place, different across fields, posts and drafts', async () => {
    const { keys } = await setup()
    const mac = (w, t) => macOf(keys, w, t)
    expect(await mac(where, 'same')).toBe(await mac(where, 'same'))
    expect(await mac(where, 'same')).not.toBe(await mac({ ...where, field: 'embeddedTweet' }, 'same'))
    expect(await mac(where, 'same')).not.toBe(await mac({ ...where, postId: 'p2' }, 'same'))
    expect(await mac(where, 'same')).not.toBe(await mac({ ...where, draftId: 'draft-2' }, 'same'))
    expect(await seal(keys, where, 'same')).not.toBe(await seal(keys, where, 'same'))
  })

  it('wraps a user key under a master; a wrong master, user or key number does not open it', async () => {
    const { masters, row } = await setup()
    const ok = { ...row, userId: 'user-a' }
    expect((await openUserKey(masters, ok)).keyNo).toBe(1)
    await expect(openUserKey(masters, { ...ok, userId: 'user-b' })).rejects.toMatchObject({ status: 503 })
    await expect(openUserKey(masters, { ...ok, key_no: 2 })).rejects.toMatchObject({ status: 503 })
    await expect(openUserKey(masters, { ...ok, master_no: 1 })).rejects.toMatchObject({ status: 503 })
    await expect(openUserKey(new Map(), ok)).rejects.toThrow('DRAFT_MASTER_KEY_2 is not set')
  })

  it('the highest master number is active; a key wrapped under master 1 still opens with 1 and 2 loaded', async () => {
    const { masters, active } = await loadMasters(ENV)
    expect(active).toBe(2)
    expect((await loadMasters({})).active).toBeNull()
    const bytes = newUserKeyBytes()
    const wrapped = await wrapUserKey(masters.get(1), { userId: 'user-a', keyNo: 1 }, bytes)
    const keys = await openUserKeys(masters, 'user-a', [{ key_no: 1, master_no: 1, wrapped }])
    const sealed = await seal(keys.get(1), where, 'hi')
    expect(await open(await deriveKeys(bytes, 1), where, sealed)).toBe('hi')
  })

  it('fingerprint: known vector (same as the shell command of the design note, section 7 step 4)', async () => {
    // printf 'x-thread master check v1'; printf %s AQEB...AQE= | base64 -d  |  sha256sum | cut -c1-16
    expect(fingerprintOf(Buffer.alloc(32, 1))).toBe('71afb2f9bedc6b3b')
    expect((await loadMasters(ENV)).masters.get(1).fingerprint).toBe('71afb2f9bedc6b3b')
  })

  it('a bad master value is an error that names the variable and holds no part of the value', async () => {
    for (const value of ['short', Buffer.alloc(31, 9).toString('base64'), `${Buffer.alloc(32, 9).toString('base64')}AAAA`]) {
      const error = await loadMasters({ DRAFT_MASTER_KEY_1: value }).catch((e) => e)
      expect(error.message).toContain('DRAFT_MASTER_KEY_1')
      expect(error.message).not.toContain(value)
    }
    await expect(loadMasters({ DRAFT_MASTER_KEY_X: b64(1) })).rejects.toThrow('DRAFT_MASTER_KEY_X')
    expect((await loadMasters({ DRAFT_MASTER_KEY_1: '' })).active).toBeNull()
  })

  it('the pattern: sealed values match; plain samples, even typed xenc1 text, do not', async () => {
    const { keys } = await setup()
    expect(looksSealed(await seal(keys, where, ''))).toBe(true)
    for (const plain of ['hello', 'xenc1:', 'xenc1:1:abc:def', 'xenc1:0:' + 'A'.repeat(22) + ':' + 'B'.repeat(38), 'xenc1:1:' + 'A'.repeat(22) + ':' + 'B'.repeat(37), null, 7]) {
      expect(looksSealed(plain)).toBe(false)
    }
    expect(looksSealed(`xenc1:1:${'A'.repeat(22)}:${'B'.repeat(38)}`)).toBe(true) // the shortest 69-character look-alike
  })

  it('reading: a look-alike plain value is plain before the cutover and 503 after it; a real one opens', async () => {
    const { keys } = await setup()
    const lookAlike = `xenc1:5:${'A'.repeat(22)}:${'B'.repeat(38)}`
    const mine = new Map([[1, keys]])
    expect(await readValue('plain', where, { keys: new Map(), cutover: false })).toBe('plain')
    expect(await readValue(lookAlike, where, { keys: new Map(), cutover: false })).toBe(lookAlike)
    expect(await readValue(lookAlike, where, { keys: mine, cutover: false })).toBe(lookAlike) // key_no 5 is not the owner's
    for (const keysOf of [new Map(), mine]) {
      const error = await readValue(lookAlike, where, { keys: keysOf, cutover: true }).catch((e) => e)
      expect(error.status).toBe(503)
      expect(error.message).not.toContain('xenc1')
    }
    const sealed = await seal(keys, where, 'real text')
    expect(await readValue(sealed, where, { keys: mine, cutover: false })).toBe('real text')
    expect(await readValue(sealed, where, { keys: mine, cutover: true })).toBe('real text')
    await expect(readValue(sealed, { ...where, postId: 'p9' }, { keys: mine, cutover: false })).rejects.toMatchObject({ status: 500 })
    expect(await readValue('plain', where, { keys: new Map(), cutover: true })).toBe('plain')
  })

  it('a changed MAC part gives a 500 (the payload alone would still open)', async () => {
    const { keys } = await setup()
    const [a, b, mac, payload] = (await seal(keys, where, 'hello')).split(':')
    const other = mac.startsWith('A') ? `B${mac.slice(1)}` : `A${mac.slice(1)}`
    const error = await open(keys, where, [a, b, other, payload].join(':')).catch((e) => e)
    expect(error).toBeInstanceOf(DataCryptoError)
    expect(error.status).toBe(500)
    expect(error.message).not.toContain('xenc1')
  })

  it('the key-number check and the key number in the associated data each fail on their own', async () => {
    const { keys } = await setup()
    const sameBytes = newUserKeyBytes()
    const one = await deriveKeys(sameBytes, 1)
    const two = await deriveKeys(sameBytes, 2) // the same keys, another number
    const sealed = await seal(one, where, 'hello')
    const [a, , mac, payload] = sealed.split(':')
    // Only the check can refuse this: the text says key 2, but the keys that open it are number 1 and the associated data (1) matches.
    await expect(open(one, where, [a, '2', mac, payload].join(':'))).rejects.toMatchObject({ status: 500 })
    // Only the associated data can refuse this: the check passes (2 = 2) but the value was sealed as key 1.
    await expect(open(two, where, [a, '2', mac, payload].join(':'))).rejects.toMatchObject({ status: 500 })
    expect(await open(one, where, sealed)).toBe('hello')
    expect(keys.keyNo).toBe(1)
  })

  it('ids that hold the separator cannot be confused: a post id with `|` never matches another split', async () => {
    const { keys } = await setup()
    const a = { ...where, draftId: 'd|x', postId: 'y' }
    const b = { ...where, draftId: 'd', postId: 'x|y' }
    expect(await macOf(keys, a, 'same')).not.toBe(await macOf(keys, b, 'same'))
    await expect(open(keys, b, await seal(keys, a, 'same'))).rejects.toMatchObject({ status: 500 })
    const piped = { ...where, postId: 'p|1|text|' }
    expect(await open(keys, piped, await seal(keys, piped, 'ok'))).toBe('ok')
  })

  it('a pasted master value with a newline or spaces around it loads; a space inside is refused by name', async () => {
    expect((await loadMasters({ DRAFT_MASTER_KEY_1: `  ${b64(1)}\n` })).masters.get(1).fingerprint).toBe('71afb2f9bedc6b3b')
    const inside = `${b64(1).slice(0, 10)} ${b64(1).slice(10)}`
    const error = await loadMasters({ DRAFT_MASTER_KEY_1: inside }).catch((e) => e)
    expect(error.message).toContain('DRAFT_MASTER_KEY_1')
    expect(error.message).not.toContain(b64(1).slice(0, 10))
  })

  it('collisionScan runs on any query function and sums its counts', async () => {
    const counts = await collisionScan(async () => ({ rows: [{ titles: 1, posts: 2, revision_titles: 3, post_versions: 4 }] }))
    expect(counts.total).toBe(10)
  })
})
