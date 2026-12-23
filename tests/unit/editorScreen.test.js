import { describe, it, expect } from 'vitest'
import { screenStateOf } from '../../src/utils/editorScreen'

const open = { loading: false, error: null, sealedDraft: null, draft: { id: 'd' }, conflict: null, published: false, signedOut: false }

describe('screenStateOf', () => {
  it('names each screen', () => {
    expect(screenStateOf({ ...open, loading: true })).toBe('loading')
    expect(screenStateOf({ ...open, error: { status: 404 } })).toBe('load-error')
    expect(screenStateOf({ ...open, draft: null })).toBe('load-error')
    expect(screenStateOf({ ...open, draft: null, sealedDraft: { id: 'd' } })).toBe('locked')
    expect(screenStateOf({ ...open, conflict: { version: 2 } })).toBe('conflict')
    expect(screenStateOf({ ...open, published: true })).toBe('published')
    expect(screenStateOf({ ...open, signedOut: true })).toBe('signed-out')
    expect(screenStateOf(open)).toBe('editing')
  })

  it('gives one answer when states overlap', () => {
    expect(screenStateOf({ ...open, loading: true, error: {} })).toBe('loading')
    expect(screenStateOf({ ...open, error: {}, sealedDraft: {}, draft: null })).toBe('load-error')
    expect(screenStateOf({ ...open, conflict: {}, published: true, signedOut: true })).toBe('conflict')
    expect(screenStateOf({ ...open, published: true, signedOut: true })).toBe('published')
  })
})
