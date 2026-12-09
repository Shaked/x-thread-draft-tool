import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { applyFlags, applySkin, forgetFlags, getKit, getSkin, KIT_KEY, SKIN_KEY } from '../../src/utils/skin.js'

// The server decides who gets a flag (#956): GET /api/auth/me answers the value of each flag for the signed-in account after the
// audience (none, admin or all) is applied. A value stored on the device never decides anything.
describe('skin (look and components feature flags)', () => {
  beforeEach(() => {
    localStorage.clear()
    applyFlags(null)
    delete document.documentElement.dataset.skin
  })
  afterEach(() => {
    localStorage.clear()
  })

  it('a stored value is ignored when the server gives the default (audience none, or admin for an account that is not the admin)', () => {
    localStorage.setItem(SKIN_KEY, 'rare')
    localStorage.setItem(KIT_KEY, 'rare')
    expect(getSkin()).toBe('default') // before the answer of the server
    expect(getKit()).toBe('default')
    expect(applyFlags({ look: 'default', components: 'default' })).toBe('default')
    expect(document.documentElement.dataset.skin).toBe('default')
    expect([getSkin(), getKit()]).toEqual(['default', 'default'])
    // The device copy now says what the server said, so the next first paint is right too.
    expect([localStorage.getItem(SKIN_KEY), localStorage.getItem(KIT_KEY)]).toEqual(['default', 'default'])
  })

  it('gives the Rare UI look and components to an account whose audience is all, whatever was stored before', () => {
    localStorage.setItem(SKIN_KEY, 'default')
    expect(applyFlags({ look: 'rare', components: 'rare' })).toBe('rare')
    expect(document.documentElement.dataset.skin).toBe('rare')
    expect([getSkin(), getKit()]).toEqual(['rare', 'rare'])
    expect([localStorage.getItem(SKIN_KEY), localStorage.getItem(KIT_KEY)]).toEqual(['rare', 'rare'])
  })

  it('keeps the look and the components apart', () => {
    applyFlags({ look: 'default', components: 'rare' })
    expect([getSkin(), getKit()]).toEqual(['default', 'rare'])
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('reads a value it does not know, or no answer, as the default', () => {
    applyFlags({ look: 'neon', components: 42 })
    expect([getSkin(), getKit()]).toEqual(['default', 'default'])
    applyFlags(undefined)
    expect(applySkin()).toBe('default')
    expect(applySkin('neon')).toBe('default')
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('still applies the answer of the server for this page when storage is blocked', () => {
    localStorage.clear()
    const real = Storage.prototype.setItem
    Storage.prototype.setItem = () => {
      throw new Error('blocked')
    }
    try {
      expect(applyFlags({ look: 'rare', components: 'rare' })).toBe('rare')
      expect([getSkin(), getKit()]).toEqual(['rare', 'rare'])
    } finally {
      Storage.prototype.setItem = real
    }
    expect(localStorage.getItem(SKIN_KEY)).toBeNull()
  })

  it('forgets the device copy and goes back to the default when nobody is signed in', () => {
    applyFlags({ look: 'rare', components: 'rare' })
    localStorage.setItem('xt-admin', '1') // a mark of the older build
    expect(forgetFlags()).toBe('default')
    expect([SKIN_KEY, KIT_KEY, 'xt-admin'].map((key) => localStorage.getItem(key))).toEqual([null, null, null])
    expect([getSkin(), getKit()]).toEqual(['default', 'default'])
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('index.html paints the stored look only with the mark that an answer of the server writes, and applyFlags writes it', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain("localStorage.getItem('xt-admin') === '1' && localStorage.getItem('xt-skin') === 'rare'")
    applyFlags({ look: 'rare' })
    expect(localStorage.getItem('xt-admin')).toBe('1')
  })
})
