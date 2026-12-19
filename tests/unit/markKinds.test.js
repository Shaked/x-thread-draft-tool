import { describe, expect, it } from 'vitest'
import { MARK_KIND_IDS, MARK_KINDS, markKindOf } from '../../src/utils/markKinds.js'
import { isCleanServerText } from '../../server/mcp/language.js'

const HEBREW = /[\u0590-\u05FF]/
const LATIN = /[A-Za-z]/
const UNDERLINES = ['solid', 'wavy', 'dashed', 'dotted', 'double']

describe('mark kinds (docs/plans/draft-marks.md section 2)', () => {
  it('has the five kinds in the order of the plan', () => {
    expect(MARK_KIND_IDS).toEqual(['hebrew', 'voice', 'shorter', 'clearer', 'note'])
    expect(MARK_KINDS).toHaveLength(5)
  })

  it('gives every kind every text, and a different underline to each', () => {
    for (const kind of MARK_KINDS) {
      for (const field of ['id', 'label', 'short', 'underline', 'en', 'he', 'labelHe']) {
        expect(typeof kind[field], `${kind.id}.${field}`).toBe('string')
        expect(kind[field].trim(), `${kind.id}.${field}`).not.toBe('')
      }
      expect(Object.keys(kind).sort()).toEqual(['en', 'he', 'id', 'label', 'labelHe', 'short', 'underline'])
    }
    expect(MARK_KINDS.map((kind) => kind.underline)).toEqual(UNDERLINES)
    expect(new Set(MARK_KINDS.map((kind) => kind.label)).size).toBe(5)
    expect(new Set(MARK_KINDS.map((kind) => kind.short)).size).toBe(5)
  })

  it('writes the English texts with no Hebrew, and the Hebrew texts with Hebrew and no Latin words', () => {
    for (const kind of MARK_KINDS) {
      for (const field of ['label', 'short', 'en']) expect(kind[field], `${kind.id}.${field}`).not.toMatch(HEBREW)
      for (const field of ['he', 'labelHe']) {
        expect(kind[field], `${kind.id}.${field}`).toMatch(HEBREW)
        expect(kind[field], `${kind.id}.${field}`).not.toMatch(LATIN)
        expect(isCleanServerText(kind[field]), `${kind.id}.${field}`).toBe(true)
      }
      expect(isCleanServerText(kind.en), `${kind.id}.en`).toBe(true)
    }
  })

  it('finds a kind by id', () => {
    expect(markKindOf('voice').short).toBe('My voice')
    expect(markKindOf('nope')).toBeUndefined()
  })
})
