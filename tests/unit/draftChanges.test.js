// #657: a blank or missing embed and null are the same embed, in the MCP edit results (changesOf).
import { describe, expect, it } from 'vitest'
import { changesOf, embedOf } from '../../src/utils/draftChanges.js'

const URL_ = 'https://x.com/example/status/1111'
const post = (id, extra = {}) => ({ id, text: `text ${id}`, images: [], ...extra })
const draft = (posts, title = 'T') => ({ id: 'd', title, version: 1, posts })

describe('embedOf (#657)', () => {
  it('gives null for null, a missing key, "" and blank text, and the stored string otherwise', () => {
    expect(embedOf({ embeddedTweet: null })).toBeNull()
    expect(embedOf({})).toBeNull()
    expect(embedOf({ embeddedTweet: '' })).toBeNull()
    expect(embedOf({ embeddedTweet: '  ' })).toBeNull()
    expect(embedOf({ embeddedTweet: URL_ })).toBe(URL_)
    expect(embedOf({ embeddedTweet: `  ${URL_}  ` })).toBe(`  ${URL_}  `)
  })

  it('returns a non-string value unchanged', () => {
    expect(embedOf({ embeddedTweet: { id: 'x' } })).toEqual({ id: 'x' })
  })
})

describe('changesOf: embeds (#657)', () => {
  it('"" and blank embeds against null are no change', () => {
    const before = draft([post('a', { embeddedTweet: null }), post('b', { embeddedTweet: null })])
    const after = draft([post('a', { embeddedTweet: '' }), post('b', { embeddedTweet: '  ' })], 'Renamed')
    expect(changesOf(before, after).posts).toEqual([])
    expect(changesOf(after, before).posts).toEqual([])
  })

  it('a URL against null is a change', () => {
    const before = draft([post('a', { embeddedTweet: null })])
    const after = draft([post('a', { embeddedTweet: URL_ })])
    expect(changesOf(before, after).posts.map((item) => item.id)).toEqual(['a'])
  })
})
