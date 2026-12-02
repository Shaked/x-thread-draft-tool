// @vitest-environment node
// Fake data only. Tests pass a small `iterations`; the default is pinned separately.
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    await rejectsWith(unlock({ record, userId: USER }), 'BAD_RECORD')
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
