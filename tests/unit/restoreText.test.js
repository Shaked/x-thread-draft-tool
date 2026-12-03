import { afterEach, describe, expect, it } from 'vitest'
import { pageLang, restoreSwapText, RESTORE_SWAP_TEXT } from '../../src/utils/restoreText.js'

// #734: the History restore message shown during a lock or unlock swap, in English and Hebrew.
describe('restore swap message', () => {
  afterEach(() => {
    document.documentElement.lang = ''
  })

  it('has English and Hebrew text', () => {
    expect(RESTORE_SWAP_TEXT.en).toBe('This draft is being locked or unlocked. Wait for it to finish, then try again.')
    expect(RESTORE_SWAP_TEXT.he).toMatch(/[֐-׿]/)
    expect(RESTORE_SWAP_TEXT.he).not.toBe(RESTORE_SWAP_TEXT.en)
    expect(RESTORE_SWAP_TEXT.he).toBe('הנעילה או ביטול הנעילה של הטיוטה עדיין בתהליך. חכו שזה יסתיים ונסו שוב.')
  })

  it('returns the text for the given language, English for an unknown one', () => {
    expect(restoreSwapText('en')).toBe(RESTORE_SWAP_TEXT.en)
    expect(restoreSwapText('he')).toBe(RESTORE_SWAP_TEXT.he)
    expect(restoreSwapText('fr')).toBe(RESTORE_SWAP_TEXT.en)
  })

  it('picks the language from the page lang, like the lock texts', () => {
    document.documentElement.lang = 'he'
    expect(pageLang()).toBe('he')
    expect(restoreSwapText()).toBe(RESTORE_SWAP_TEXT.he)
    document.documentElement.lang = 'en'
    expect(pageLang()).toBe('en')
    expect(restoreSwapText()).toBe(RESTORE_SWAP_TEXT.en)
  })
})
