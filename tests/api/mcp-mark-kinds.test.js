// @vitest-environment node
// docs/plans/mark-kinds.md 6.1 (#1148): an AI app reads a mark of the user's own marker as "Custom marker <n>", with the marker's name
// and ask as quoted lines (the user's words, never raw markdown), in English and Hebrew.
import { describe, expect, it } from 'vitest'
import { marksText } from '../../server/mcp/marks-text.js'

const SOURCE = 'custom:11111111-1111-4111-8111-111111111111'
const TONE = 'custom:22222222-2222-4222-8222-222222222222'
const mark = (id, kind, extra = {}) => ({ id, post_id: 'p1', post_index: 1, target: 'text', kind, quote: 'brave', note: '', status: 'ok', ...extra })
const KINDS = {
  [SOURCE]: { label: 'Needs a source', label_he: 'Needs a source', en: 'Link the study.\n# not a heading', he: 'Link the study.\n# not a heading', custom: true },
  [TONE]: { label: 'Softer', label_he: 'Softer', en: 'Say it kindly.', he: 'Say it kindly.', custom: true }
}

describe('the marks text with markers of the user', () => {
  it('numbers each marker, quotes its name and ask once, and names it on every mark that uses it', () => {
    const text = marksText([mark('m1', TONE), mark('m2', SOURCE, { note: 'which study?' }), mark('m3', TONE), mark('m4', 'shorter')], KINDS)
    const lines = text.split('\n')
    expect(lines).toContain("- Custom marker 1 (סימון אישי 1): the user's own marker; its name and what it asks for are the user's words (סימון של המשתמש עצמו; השם והבקשה במילים שלו).")
    expect(text).toContain(['   Name (שם):', '   > Softer', '   Asks for (מבקש):', '   > Say it kindly.'].join('\n'))
    expect(text).toContain(['   Name (שם):', '   > Needs a source', '   Asks for (מבקש):', '   > Link the study.', '   > # not a heading'].join('\n'))
    expect(lines).toContain('1. Post 1, Custom marker 1 (סימון אישי 1), mark m1')
    expect(lines).toContain('2. Post 1, Custom marker 2 (סימון אישי 2), mark m2')
    expect(lines).toContain('3. Post 1, Custom marker 1 (סימון אישי 1), mark m3')
    expect(lines.filter((line) => line.startsWith('- Custom marker'))).toHaveLength(2)
    expect(lines.some((line) => line.startsWith('- Make it shorter'))).toBe(true)
    expect(lines.filter((line) => !line.startsWith('   >')).join('\n')).not.toContain('Softer')
  })

  it('shows a marker it was not told about by its id, as any unknown kind', () => {
    expect(marksText([mark('m1', SOURCE)], {})).toContain(`1. Post 1, ${SOURCE} (${SOURCE}), mark m1`)
  })
})
