import { describe, expect, it } from 'vitest'
import { DIAGRAM_DIRECTIONS, DIAGRAM_LANGUAGES, MARKER_SEEDS, MARK_KIND_IDS, MARK_KINDS, MARK_TARGETS, TEXT_KIND_IDS, diagramText, kindOfMarker, kindsFor, markKindOf, swatchOptions, targetOf } from '../../src/utils/markKinds.js'
import { isCleanServerText } from '../../server/mcp/language.js'

const HEBREW = /[\u0590-\u05FF]/
const LATIN = /[A-Za-z]/
const UNDERLINES = ['solid', 'wavy', 'dashed', 'dotted', 'double']

describe('mark kinds (docs/plans/draft-marks.md section 2, docs/plans/mark-media.md section 2)', () => {
  it('has the five kinds on words in the order of the plan, then the kinds for media and requests', () => {
    expect(TEXT_KIND_IDS).toEqual(['hebrew', 'voice', 'shorter', 'clearer', 'note'])
    expect(MARK_KIND_IDS).toEqual(['hebrew', 'voice', 'shorter', 'clearer', 'note', 'remove', 'add_image', 'add_gif', 'add_embed', 'find_mine', 'diagram', 'post_length'])
  })

  it('gives every kind every text, a different underline to each kind drawn on words, and none to the others', () => {
    for (const kind of MARK_KINDS) {
      for (const field of ['id', 'label', 'short', 'en', 'he', 'labelHe']) {
        expect(typeof kind[field], `${kind.id}.${field}`).toBe('string')
        expect(kind[field].trim(), `${kind.id}.${field}`).not.toBe('')
      }
      expect(Object.keys(kind).sort()).toEqual(['en', 'he', 'id', 'label', 'labelHe', 'short', 'targets', 'underline'])
      expect(kind.targets.length, kind.id).toBeGreaterThan(0)
      for (const target of kind.targets) expect(MARK_TARGETS).toContain(target)
      expect(kind.underline === null, kind.id).toBe(!kind.targets.includes('text'))
    }
    expect(kindsFor('text').map((kind) => kind.underline)).toEqual(UNDERLINES)
    expect(new Set(MARK_KINDS.map((kind) => kind.label)).size).toBe(MARK_KINDS.length)
    expect(new Set(MARK_KINDS.map((kind) => kind.short)).size).toBe(MARK_KINDS.length)
  })

  it('gives every target "My note" and at least one more kind', () => {
    expect(kindsFor('image').map((kind) => kind.id)).toEqual(['note', 'remove', 'diagram'])
    expect(kindsFor('embed').map((kind) => kind.id)).toEqual(['note', 'remove'])
    expect(kindsFor('post').map((kind) => kind.id)).toEqual(['note', 'add_image', 'add_gif', 'add_embed', 'find_mine', 'diagram', 'post_length'])
    expect(targetOf({})).toBe('text')
    expect(targetOf({ target: 'image' })).toBe('image')
  })

  it('says the options of a diagram in English and in Hebrew, with the defaults for unknown values', () => {
    expect(diagramText({ language: 'he', direction: 'rtl' })).toEqual({ en: 'words in Hebrew, flow right to left', he: 'מילים בעברית, זרימה מימין לשמאל' })
    expect(diagramText(null)).toEqual(diagramText({ language: 'post', direction: 'reading' }))
    for (const one of [...DIAGRAM_LANGUAGES, ...DIAGRAM_DIRECTIONS]) {
      expect(one.en, one.id).not.toMatch(HEBREW)
      expect(one.he, one.id).toMatch(HEBREW)
      expect(one.he, one.id).not.toMatch(LATIN)
    }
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

  it('replaces all five positions without removing the native note kind or adding extra swatches', () => {
    const replacements = TEXT_KIND_IDS.map((slot, index) => kindOfMarker({ id: 'marker' + index, kind: 'revision' + index, slot, version: 2, label: 'My choice ' + index, targets: ['text'], ask: 'A specific instruction.' }))
    const custom = kindOfMarker({ id: 'extra', color: '#3456de', targets: ['image', 'text'], ask: 'Add this.', label: 'Add it' })
    const all = [custom, ...replacements.toReversed()]
    expect(kindsFor('text', all)).toEqual([...replacements, custom])
    expect(kindsFor('image', all)).toEqual([...kindsFor('image'), custom])
    expect(markKindOf('note', all)).toBe(markKindOf('note'))
    expect(replacements.map((one) => one.underline)).toEqual(UNDERLINES)
    expect(replacements.map((one) => one.color)).toEqual(TEXT_KIND_IDS.map((slot) => MARKER_SEEDS[slot]))
    expect(markKindOf('revision2', all)).toMatchObject({ marker_id: 'marker2', version: 2, slot: 'shorter' })
    expect(swatchOptions([custom])).toEqual([{ value: 'extra', label: 'Add it', sample: 'AI', color: '#3456de', underline: 'custom' }])
  })

  it('finds a kind by id', () => {
    expect(markKindOf('voice').short).toBe('My voice')
    expect(markKindOf('nope')).toBeUndefined()
  })
})
