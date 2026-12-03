// @vitest-environment node
// Fake data only. Tests pass a small `iterations`; the default is pinned separately.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ITERATIONS, PrivateKeyError, changePassphrase, checkPassphrase, generatePassphrase,
  generateRecoveryCode, makeKeys, parseRecoveryCode, recoverWithCode, unlock
} from '../../src/utils/privateKeys.js'
import { WORDS } from '../../src/utils/wordlist.js'

const IT = 1000
const USER = '00000000-0000-4000-8000-000000000001'
const PASS = 'fake correct horse battery staple test'
const PASS2 = 'another fake passphrase for tests'

const make = (extra = {}) => makeKeys({ passphrase: PASS, userId: USER, iterations: IT, ...extra })
const b64uToBytes = (s) => Uint8Array.from(Buffer.from(s, 'base64url'))
const bytesToB64u = (b) => Buffer.from(b).toString('base64url')
const code = (e) => e?.code
const rejectsWith = async (p, c) => { await expect(p).rejects.toBeInstanceOf(PrivateKeyError); await p.catch((e) => expect(code(e)).toBe(c)) }

// The module refuses fewer than 600,000 iterations; a test build reads this override (not exported) so the suite stays fast.
beforeAll(() => { globalThis.__XT_TEST_MIN_ITERATIONS__ = IT })
afterAll(() => { delete globalThis.__XT_TEST_MIN_ITERATIONS__ })
afterEach(() => vi.restoreAllMocks())

describe('wrap and unwrap', () => {
  it('unlocks with the passphrase and with the recovery code, with the same public key', async () => {
    const { record, recoveryCode } = await make()
    const a = await unlock({ record, passphrase: PASS, userId: USER })
    const b = await unlock({ record, recoveryCode: recoveryCode.toLowerCase().replaceAll('-', ' '), userId: USER })
    expect(a.publicJwk).toEqual(record.public_key)
    expect(b.publicJwk).toEqual(record.public_key)
    expect(a.privateKey.type).toBe('private')
  })

  it('the unlocked key works for ECDH and is not extractable', async () => {
    const { record, privateKey } = await make()
    const { privateKey: k } = await unlock({ record, passphrase: PASS, userId: USER })
    expect(k.extractable).toBe(false)
    expect(privateKey.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('jwk', k)).rejects.toThrow()
    await expect(crypto.subtle.exportKey('pkcs8', privateKey)).rejects.toThrow()
    const peer = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    const pub = await crypto.subtle.importKey('jwk', record.public_key, { name: 'ECDH', namedCurve: 'P-256' }, true, [])
    const s1 = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer.publicKey }, k, 256)
    const s2 = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, peer.privateKey, 256)
    expect(Buffer.from(s1)).toEqual(Buffer.from(s2))
  })

  it('wrong passphrase and wrong recovery code fail', async () => {
    const { record } = await make()
    await rejectsWith(unlock({ record, passphrase: PASS2, userId: USER }), 'UNLOCK_FAILED')
    await rejectsWith(unlock({ record, recoveryCode: generateRecoveryCode(), userId: USER }), 'UNLOCK_FAILED')
  })

  it('a wrap for another user fails', async () => {
    const { record } = await make()
    await rejectsWith(unlock({ record, passphrase: PASS, userId: 'someone-else' }), 'UNLOCK_FAILED')
  })

  it('a wrap passed off as the other kind fails', async () => {
    const { record, recoveryCode } = await make()
    // Same secret, but the passphrase wrap placed in the recovery slot: the kind in the AAD differs.
    const swapped = { ...record, wrapped_private_recovery: record.wrapped_private }
    await expect(unlock({ record: swapped, recoveryCode, userId: USER })).rejects.toBeInstanceOf(PrivateKeyError)
    const swapped2 = { ...record, wrapped_private: record.wrapped_private_recovery }
    await expect(unlock({ record: swapped2, passphrase: PASS, userId: USER })).rejects.toBeInstanceOf(PrivateKeyError)
  })

  it('detects tampering with either wrap, the salt and the iterations', async () => {
    const { record, recoveryCode } = await make()
    for (const field of ['wrapped_private', 'wrapped_private_recovery']) {
      const b = b64uToBytes(record[field])
      b[b.length - 1] ^= 1 // last byte of the GCM tag
      const bad = { ...record, [field]: bytesToB64u(b) }
      await rejectsWith(unlock({ record: bad, ...(field === 'wrapped_private' ? { passphrase: PASS } : { recoveryCode }), userId: USER }), 'UNLOCK_FAILED')
      const b2 = b64uToBytes(record[field])
      b2[b2.length - 20] ^= 1 // inside the ciphertext or the IV
      const bad2 = { ...record, [field]: bytesToB64u(b2) }
      await expect(unlock({ record: bad2, ...(field === 'wrapped_private' ? { passphrase: PASS } : { recoveryCode }), userId: USER })).rejects.toBeInstanceOf(PrivateKeyError)
    }
    await rejectsWith(unlock({ record: { ...record, iterations: IT + 1 }, passphrase: PASS, userId: USER }), 'UNLOCK_FAILED')
    const s = b64uToBytes(record.salt); s[0] ^= 1
    await rejectsWith(unlock({ record: { ...record, salt: bytesToB64u(s) }, passphrase: PASS, userId: USER }), 'UNLOCK_FAILED')
  })

  it('rejects malformed records and absurd iteration counts', async () => {
    const { record } = await make()
    await rejectsWith(unlock({ record: { ...record, iterations: 10000001 }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, iterations: 0 }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, wrapped_private: 'AAAA' }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, public_key: undefined }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record, userId: USER }), 'BAD_ARGUMENT')
    // Malformed base64url must be a PrivateKeyError, not a DOMException from atob (length 4n+1 is never valid).
    await rejectsWith(unlock({ record: { ...record, wrapped_private: 'AAAAA' }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, salt: 'A' }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, wrapped_private_recovery: 'AAAAA' }, recoveryCode: generateRecoveryCode(), userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, wrapped_private: 'a+b/' }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
  })
})

describe('argument checks', () => {
  it('a missing user id is BAD_ARGUMENT, and so is giving both secrets', async () => {
    const { record, recoveryCode } = await make()
    await rejectsWith(makeKeys({ passphrase: PASS, iterations: IT }), 'BAD_ARGUMENT')
    await rejectsWith(unlock({ record, passphrase: PASS }), 'BAD_ARGUMENT')
    await rejectsWith(unlock({ record, passphrase: PASS, recoveryCode, userId: USER }), 'BAD_ARGUMENT')
  })
})

describe('wrap internals', () => {
  const ivOf = (w) => Buffer.from(w, 'base64url').subarray(1, 13)
  const recSaltOf = (w) => Buffer.from(w, 'base64url').subarray(1, 17)

  it('every wrap gets a fresh random IV and a different ciphertext', async () => {
    const { record } = await make()
    const a = await changePassphrase({ record, passphrase: PASS, newPassphrase: PASS, userId: USER, iterations: IT })
    const b = await changePassphrase({ record, passphrase: PASS, newPassphrase: PASS, userId: USER, iterations: IT })
    expect(ivOf(a.wrapped_private)).not.toEqual(ivOf(b.wrapped_private))
    expect(ivOf(a.wrapped_private)).not.toEqual(ivOf(record.wrapped_private))
    expect(a.wrapped_private).not.toBe(b.wrapped_private)
    expect(a.salt).not.toBe(b.salt)
  })

  it('a full-width passphrase opens the wrap made with the plain one (NFKC)', async () => {
    const { record } = await make()
    const wide = [...PASS].map((c) => (c === ' ' ? '\u3000' : c >= 'a' && c <= 'z' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join('')
    expect(wide).not.toBe(PASS)
    expect((await unlock({ record, passphrase: wide, userId: USER })).publicJwk).toEqual(record.public_key)
  })

  it('change and recover default to 600,000 iterations, with no override passed', async () => {
    const { record, recoveryCode } = await make()
    const changed = await changePassphrase({ record, passphrase: PASS, newPassphrase: PASS2, userId: USER })
    expect(changed.iterations).toBe(600000)
    const recovered = await recoverWithCode({ record, recoveryCode, newPassphrase: PASS2, userId: USER })
    expect(recovered.record.iterations).toBe(600000)
    expect((await unlock({ record: changed, passphrase: PASS2, userId: USER })).publicJwk).toEqual(record.public_key)
  })

  it('the recovery key is a 256-bit AES-GCM key from HKDF-SHA-256 with a 16-byte salt, random per record', async () => {
    const spy = vi.spyOn(crypto.subtle, 'deriveKey')
    const a = await make()
    const calls = spy.mock.calls.filter((c) => c[0].name === 'HKDF')
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toMatchObject({ name: 'HKDF', hash: 'SHA-256' })
    expect(Buffer.from(calls[0][0].salt)).toEqual(recSaltOf(a.record.wrapped_private_recovery))
    expect(calls[0][0].salt.length).toBe(16)
    expect(calls[0][2]).toEqual({ name: 'AES-GCM', length: 256 })
    expect(calls[0][3]).toBe(false)
    const b = await make()
    expect(recSaltOf(a.record.wrapped_private_recovery)).not.toEqual(recSaltOf(b.record.wrapped_private_recovery))
  })

  it('the kind is part of the additional data: right key, wrong label fails', async () => {
    // Build a wrap by hand with the real passphrase key. Only the AAD label differs between the two.
    const exp = vi.spyOn(crypto.subtle, 'exportKey')
    const { record } = await make()
    const jwk = await exp.mock.results[0].value
    exp.mockRestore()
    const salt = b64uToBytes(record.salt)
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(PASS), 'PBKDF2', false, ['deriveKey'])
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: IT }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const build = async (kind, user) => {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const plain = new TextEncoder().encode(JSON.stringify({ d: jwk.d, x: jwk.x, y: jwk.y }))
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`xt-private-keys v1 ${kind} ${user}`) }, key, plain))
      return bytesToB64u(Uint8Array.from([1, ...iv, ...ct]))
    }
    // Control: the correct label opens, so the construction above matches the module's format.
    const ok = { ...record, wrapped_private: await build('passphrase', USER) }
    expect((await unlock({ record: ok, passphrase: PASS, userId: USER })).publicJwk).toEqual(record.public_key)
    await rejectsWith(unlock({ record: { ...record, wrapped_private: await build('recovery', USER) }, passphrase: PASS, userId: USER }), 'UNLOCK_FAILED')
    await rejectsWith(unlock({ record: { ...record, wrapped_private: await build('passphrase', 'other-user') }, passphrase: PASS, userId: USER }), 'UNLOCK_FAILED')
  })

  it('the word list is frozen', () => {
    expect(Object.isFrozen(WORDS)).toBe(true)
  })
})

describe('what is stored', () => {
  it('the record holds no passphrase, no code and no raw private key', async () => {
    const { record, recoveryCode } = await make()
    const json = JSON.stringify(record)
    expect(Object.keys(record).sort()).toEqual(['created_at', 'iterations', 'public_key', 'salt', 'wrapped_private', 'wrapped_private_recovery'])
    expect(json).not.toContain(PASS)
    expect(json).not.toContain(recoveryCode)
    expect(json).not.toContain(recoveryCode.replaceAll('-', ''))
    expect(Object.keys(record.public_key).sort()).toEqual(['crv', 'kty', 'x', 'y'])
    expect(record.public_key).not.toHaveProperty('d')
    // The wraps are opaque: no JSON, no plain "d" member, no x or y in the clear.
    for (const w of [record.wrapped_private, record.wrapped_private_recovery]) {
      const raw = Buffer.from(w, 'base64url').toString('latin1')
      expect(raw).not.toContain('"d"')
      expect(raw).not.toContain(record.public_key.x)
    }
  })

  it('the private scalar d never appears in the record', async () => {
    // Intercept the one export to learn d, then search the record for it in every common encoding.
    const spy = vi.spyOn(crypto.subtle, 'exportKey')
    const { record } = await make()
    const exported = await spy.mock.results[0].value
    const d = exported.d
    const dBytes = b64uToBytes(d)
    const json = JSON.stringify(record)
    const hay = [json, ...[record.wrapped_private, record.wrapped_private_recovery].map((w) => Buffer.from(w, 'base64url').toString('latin1'))]
    for (const h of hay) {
      expect(h).not.toContain(d)
      expect(h).not.toContain(Buffer.from(dBytes).toString('hex'))
      expect(h).not.toContain(Buffer.from(dBytes).toString('latin1'))
    }
  })

  it('every call uses a fresh salt, IV and recovery code', async () => {
    const a = await make()
    const b = await make()
    expect(a.record.salt).not.toBe(b.record.salt)
    expect(a.record.wrapped_private).not.toBe(b.record.wrapped_private)
    expect(a.recoveryCode).not.toBe(b.recoveryCode)
    expect(a.record.public_key.x).not.toBe(b.record.public_key.x)
  })

  it('the default iteration count asked of PBKDF2 is 600,000', async () => {
    expect(DEFAULT_ITERATIONS).toBe(600000)
    const spy = vi.spyOn(crypto.subtle, 'deriveKey').mockRejectedValue(new Error('stop'))
    await expect(makeKeys({ passphrase: PASS, userId: USER })).rejects.toThrow('stop')
    expect(spy.mock.calls[0][0]).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000 })
    expect(spy.mock.calls[0][0].salt.length).toBe(16)
    expect(spy.mock.calls[0][2]).toEqual({ name: 'AES-GCM', length: 256 })
    expect(spy.mock.calls[0][3]).toBe(false) // derived wrapping key is not extractable
  })
})

describe('server public key check', () => {
  it('refuses when the server public key differs from the key in the blob', async () => {
    const { record, recoveryCode } = await make()
    const other = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const swapped = { ...record, public_key: await crypto.subtle.exportKey('jwk', other.publicKey) }
    await expect(unlock({ record: swapped, recoveryCode, userId: USER })).rejects.toMatchObject({ code: 'KEY_MISMATCH' })
    await expect(unlock({ record: swapped, passphrase: PASS, userId: USER })).rejects.toMatchObject({
      code: 'KEY_MISMATCH', message: 'Your key on our server was changed'
    })
    await expect(changePassphrase({ record: swapped, passphrase: PASS, newPassphrase: PASS2, userId: USER, iterations: IT })).rejects.toMatchObject({ code: 'KEY_MISMATCH' })
  })

  it('refuses a recovery unlock when only y differs', async () => {
    const { record, recoveryCode } = await make()
    const y = b64uToBytes(record.public_key.y); y[0] ^= 1
    const bad = { ...record, public_key: { ...record.public_key, y: bytesToB64u(y) } }
    await expect(unlock({ record: bad, recoveryCode, userId: USER })).rejects.toMatchObject({ code: 'KEY_MISMATCH' })
  })

  it('a blob authenticated under the right secret but holding another key is a mismatch', async () => {
    // Two honest records for the same user and passphrase: swap in the other record's public key.
    const a = await make(); const b = await make()
    await expect(unlock({ record: { ...a.record, public_key: b.record.public_key }, passphrase: PASS, userId: USER }))
      .rejects.toMatchObject({ code: 'KEY_MISMATCH' })
  })
})

describe('change passphrase and recovery', () => {
  it('re-wraps only: same public key, same recovery wrap, new salt and IV', async () => {
    const { record, recoveryCode } = await make()
    const next = await changePassphrase({ record, passphrase: PASS, newPassphrase: PASS2, userId: USER, iterations: IT })
    expect(next.public_key).toEqual(record.public_key)
    expect(next.wrapped_private_recovery).toBe(record.wrapped_private_recovery)
    expect(next.salt).not.toBe(record.salt)
    expect(next.wrapped_private).not.toBe(record.wrapped_private)
    await rejectsWith(unlock({ record: next, passphrase: PASS, userId: USER }), 'UNLOCK_FAILED')
    expect((await unlock({ record: next, passphrase: PASS2, userId: USER })).publicJwk).toEqual(record.public_key)
    expect((await unlock({ record: next, recoveryCode, userId: USER })).publicJwk).toEqual(record.public_key)
  })

  it('a wrong old passphrase cannot change it', async () => {
    const { record } = await make()
    await rejectsWith(changePassphrase({ record, passphrase: PASS2, newPassphrase: PASS, userId: USER, iterations: IT }), 'UNLOCK_FAILED')
  })

  it('recovers with the code and sets a new passphrase', async () => {
    const { record, recoveryCode } = await make()
    const r = await recoverWithCode({ record, recoveryCode, newPassphrase: PASS2, userId: USER, iterations: IT })
    expect(r.record.public_key).toEqual(record.public_key)
    expect(r.privateKey.extractable).toBe(false)
    expect((await unlock({ record: r.record, passphrase: PASS2, userId: USER })).publicJwk).toEqual(record.public_key)
    await rejectsWith(recoverWithCode({ record, recoveryCode: generateRecoveryCode(), newPassphrase: PASS2, userId: USER, iterations: IT }), 'UNLOCK_FAILED')
  })

  it('a new passphrase must be strong too', async () => {
    const { record, recoveryCode } = await make()
    await rejectsWith(changePassphrase({ record, passphrase: PASS, newPassphrase: 'short', userId: USER, iterations: IT }), 'WEAK_PASSPHRASE')
    await rejectsWith(recoverWithCode({ record, recoveryCode, newPassphrase: 'short', userId: USER, iterations: IT }), 'WEAK_PASSPHRASE')
  })
})

describe('word list, passphrases and recovery codes', () => {
  it('the word list has 7,776 distinct entries', () => {
    expect(WORDS).toHaveLength(7776)
    expect(new Set(WORDS).size).toBe(7776)
    expect(WORDS.every((w) => /^[a-z]+(-[a-z]+)*$/.test(w))).toBe(true)
  })

  it('generates 6 words and passes the passphrase check', async () => {
    const p = generatePassphrase()
    const words = p.split(' ')
    expect(words).toHaveLength(6)
    words.forEach((w) => expect(WORDS).toContain(w))
    expect((await checkPassphrase(p)).ok).toBe(true)
  })

  it('draws without modulo bias: values in the biased tail are rejected', () => {
    // 7776 does not divide 2^32; draws at or above the largest multiple are thrown away.
    const limit = 0x100000000 - (0x100000000 % 7776)
    const feed = [0xffffffff, limit, limit + 5, 7776 * 3 + 7]
    let calls = 0
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((buf) => {
      buf[0] = feed[Math.min(calls++, feed.length - 1)]
      return buf
    })
    const p = generatePassphrase(1)
    expect(p).toBe(WORDS[7])
    expect(calls).toBe(4) // three rejected, the fourth accepted
  })

  it('refuses short, repetitive and common typed passphrases', async () => {
    expect(await checkPassphrase('only fifteen ch')).toEqual({ ok: false, reason: 'too_short' })
    expect(await checkPassphrase('aaaaaaaaaaaaaaaaaaaa')).toEqual({ ok: false, reason: 'too_repetitive' })
    expect(await checkPassphrase('Password-Password')).toEqual({ ok: false, reason: 'common' })
    expect(await checkPassphrase('1234567890123456')).toMatchObject({ ok: false })
    expect((await checkPassphrase('a perfectly unremarkable phrase')).ok).toBe(true)
    await rejectsWith(makeKeys({ passphrase: 'short', userId: USER, iterations: IT }), 'WEAK_PASSPHRASE')
  })

  it('recovery codes are 24 Crockford characters in 6 groups of 4', () => {
    const c = generateRecoveryCode()
    expect(c).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/)
  })

  it('the recovery parser accepts lowercase, spaces and O, I, L look-alikes, and refuses the rest', () => {
    const canon = '0123456789ABCDEFGHJKMNPQ'
    expect(parseRecoveryCode('0123-4567-89AB-CDEF-GHJK-MNPQ')).toBe(canon)
    expect(parseRecoveryCode('0123 4567 89ab cdef ghjk mnpq')).toBe(canon)
    expect(parseRecoveryCode('O123-4567-89AB-CDEF-GHJK-MNPQ')).toBe(canon)
    expect(parseRecoveryCode('o1Il' + canon.slice(4))).toBe('0111' + canon.slice(4))
    for (const bad of ['', 'ABCD', canon + 'A', 'U123-4567-89AB-CDEF-GHJK-MNPQ', '!123-4567-89AB-CDEF-GHJK-MNPQ', null]) {
      expect(() => parseRecoveryCode(bad)).toThrow(PrivateKeyError)
    }
  })
})

describe('hardening (Opus review of PR 716)', () => {
  const withRealFloor = async (fn) => {
    delete globalThis.__XT_TEST_MIN_ITERATIONS__
    try { await fn() } finally { globalThis.__XT_TEST_MIN_ITERATIONS__ = IT }
  }

  it('refuses fewer than 600,000 iterations on write and on read when the test override is off', async () => {
    const { record } = await make()
    await withRealFloor(async () => {
      await rejectsWith(makeKeys({ passphrase: PASS, userId: USER, iterations: 599999 }), 'BAD_RECORD')
      await rejectsWith(unlock({ record, passphrase: PASS, userId: USER }), 'BAD_RECORD') // record made with 1000
      await rejectsWith(changePassphrase({ record, passphrase: PASS, newPassphrase: PASS2, userId: USER }), 'BAD_RECORD')
    })
  })

  it('iterations must be a whole number, on write and on read', async () => {
    const { record } = await make()
    await rejectsWith(makeKeys({ passphrase: PASS, userId: USER, iterations: 1000.5 }), 'BAD_RECORD')
    await rejectsWith(makeKeys({ passphrase: PASS, userId: USER, iterations: '1000' }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, iterations: 1000.5 }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, iterations: '1000' }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    await rejectsWith(unlock({ record: { ...record, iterations: NaN }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
  })

  it('an unknown version byte is BAD_RECORD, for both wraps', async () => {
    const { record, recoveryCode } = await make()
    for (const field of ['wrapped_private', 'wrapped_private_recovery']) {
      const b = b64uToBytes(record[field])
      b[0] = 2
      const bad = { ...record, [field]: bytesToB64u(b) }
      await rejectsWith(unlock({ record: bad, ...(field === 'wrapped_private' ? { passphrase: PASS } : { recoveryCode }), userId: USER }), 'BAD_RECORD')
    }
  })

  it('the HKDF info label is "xt-private-keys recovery"', async () => {
    const spy = vi.spyOn(crypto.subtle, 'deriveKey')
    await make()
    const call = spy.mock.calls.find((c) => c[0].name === 'HKDF')
    expect(new TextDecoder().decode(call[0].info)).toBe('xt-private-keys recovery')
  })

  it('a passphrase salt that is not 16 bytes is BAD_RECORD', async () => {
    const { record } = await make()
    for (const salt of [bytesToB64u(new Uint8Array(15)), bytesToB64u(new Uint8Array(17)), '']) {
      await rejectsWith(unlock({ record: { ...record, salt }, passphrase: PASS, userId: USER }), 'BAD_RECORD')
    }
  })

  it('a blob that authenticates but holds a bad key is BAD_RECORD, not a raw DOMException', async () => {
    const { record } = await make()
    const real = crypto.subtle.importKey.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'importKey').mockImplementation((format, ...rest) =>
      format === 'jwk' ? Promise.reject(new DOMException('bad key', 'DataError')) : real(format, ...rest))
    await rejectsWith(unlock({ record, passphrase: PASS, userId: USER }), 'BAD_RECORD')
  })

  it('change and recover rebuild the record from known fields: an extra member is dropped', async () => {
    const { record, recoveryCode } = await make()
    const dirty = { ...record, evil: 'x', public_key: { ...record.public_key, d: 'leaked', extra: 1 } }
    const changed = await changePassphrase({ record: dirty, passphrase: PASS, newPassphrase: PASS2, userId: USER, iterations: IT })
    expect(Object.keys(changed).sort()).toEqual(['created_at', 'iterations', 'public_key', 'salt', 'wrapped_private', 'wrapped_private_recovery'])
    expect(changed.public_key).toEqual(record.public_key)
    const recovered = await recoverWithCode({ record: dirty, recoveryCode, newPassphrase: PASS2, userId: USER, iterations: IT })
    expect(Object.keys(recovered.record).sort()).toEqual(Object.keys(changed).sort())
    expect(recovered.record.public_key).toEqual(record.public_key)
  })

  it('AES-GCM is asked for a 128-bit tag, and the plaintext buffer is zeroed after use', async () => {
    const enc = vi.spyOn(crypto.subtle, 'encrypt')
    const dec = vi.spyOn(crypto.subtle, 'decrypt')
    const { record } = await make()
    await unlock({ record, passphrase: PASS, userId: USER })
    expect(enc.mock.calls.length).toBeGreaterThan(0)
    for (const c of [...enc.mock.calls, ...dec.mock.calls]) expect(c[0].tagLength).toBe(128)
    for (const c of enc.mock.calls) expect([...c[2]].every((byte) => byte === 0)).toBe(true) // c[2] is the plaintext view, filled with 0 after encrypt
  })
})
