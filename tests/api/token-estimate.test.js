// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { callTokens, estimateTokens } from '../../server/mcp/token-estimate.js'

// The _TOKENS numbers were counted once with the o200k_base tokenizer (#1045); it is not a dependency of the app.
const EN = 'Most teams treat their backlog as a promise. It is not one. It is a list of guesses made on days when you knew less than you know today, and the older a guess is the less it deserves your attention.'
const EN_TOKENS = 45
const HE = 'רוב הצוותים מתייחסים לרשימת המשימות שלהם כאל הבטחה. היא לא הבטחה. היא רשימה של ניחושים מהימים שבהם ידעתם פחות ממה שאתם יודעים היום.'
const HE_TOKENS = 47
const JSON_TEXT = '{"draft":{"id":"8f14e45f-ceea-467f-a0e6-1b2c3d4e5f60","title":"Backlog","version":3,"posts":[{"id":"c9f0f895-fb98-4b91-99c4-0a1b2c3d4e5f","position":1,"text":"Most teams treat their backlog as a promise.","weighted_length":44}],"updated_at":"2026-12-23T08:11:00.000Z"}}'
const JSON_TOKENS = 118

describe('estimateTokens', () => {
  it.each([
    ['English prose', EN, EN_TOKENS],
    ['Hebrew prose', HE, HE_TOKENS],
    ['JSON with ids', JSON_TEXT, JSON_TOKENS]
  ])('is within 15% of a real tokenizer: %s', (_, text, tokens) => {
    expect(Math.abs(estimateTokens(text) / tokens - 1)).toBeLessThan(0.15)
  })

  it('is 0 for no text', () => {
    expect(estimateTokens('')).toBe(0)
  })
})

describe('callTokens', () => {
  const result = { content: [{ type: 'text', text: 'one two' }, { type: 'text', text: 'three' }], structuredContent: { big: 'x '.repeat(500) }, _meta: { view: 'y '.repeat(500) } }

  it('counts the text parts of a tool answer, not the view data', () => {
    expect(callTokens('tools/call', { name: 'get_draft', arguments: {} }, result)).toEqual({ in: 0, out: 3 })
  })

  it('counts the arguments without image bytes, and takes missing or null arguments', () => {
    const small = callTokens('tools/call', { arguments: { id: 'abc' } }, result).in
    expect(small).toBeGreaterThan(0)
    expect(callTokens('tools/call', { arguments: { id: 'abc', data: 'A'.repeat(100000) } }, result).in).toBe(small)
    expect(callTokens('tools/call', { arguments: null }, result).in).toBe(0)
    expect(callTokens('tools/call', {}, result).in).toBe(0)
  })

  it('counts the tool list as a model gets it, and the instructions', () => {
    const tool = { name: 'a', description: 'b', inputSchema: { type: 'object' } }
    const listed = callTokens('tools/list', {}, { tools: [tool] })
    expect(callTokens('tools/list', {}, { tools: [{ ...tool, _meta: { icon: 'z '.repeat(500) } }] })).toEqual(listed)
    expect(callTokens('initialize', {}, { instructions: 'one two three' })).toEqual({ in: 0, out: 3 })
  })

  it('does not measure what no model reads', () => {
    expect(callTokens('resources/read', {}, { contents: [{ text: '<html>' }] })).toBeNull()
    expect(callTokens('ping', {}, {})).toBeNull()
  })
})
