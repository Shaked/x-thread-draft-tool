// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { markKindOf } from '../../src/utils/markKinds.js'
import { APP_URL } from './helpers/db.js'
import { carol, db } from './helpers/lock-draft.js'
import { add, send, useMarkersSetup } from './helpers/marker-kinds.js'
import { body, draft, list, made } from './helpers/marks.js'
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

describe('get_draft and immutable marker versions', () => {
  useMarkersSetup()

  async function readDraft() {
    const url = `${APP_URL}/api/mcp`
    await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_marker_test', 'registered', 'Marker test') on conflict do nothing")
    const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_marker_test', 'drafts', $2) returning id", [carol.id, url])
    const { access_token } = await issuePair(rows[0].id)
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${access_token}` }
    const params = { name: 'get_draft', arguments: { id: draft.id } }
    const response = await route(new Request(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) }))
    return (await response.json()).result
  }

  it('reads the default, two saved overrides and the restored default in English and Hebrew', async () => {
    await made(body('p1', 'Hello', { kind: 'shorter' }))
    const { marker } = await add({ label: 'Cut repetition', ask: 'Remove repeated ideas. Keep examples and numbers.', slot: 'shorter' })
    await made(body('p1', 'brave', { kind: marker.kind }))
    const { marker: next } = await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { label: 'בלי חזרות', ask: 'למחוק חזרות ולשמור על המספרים.', color: '#7510c3' } })
    await made(body('p2', 'שלום', { kind: next.kind }))
    await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })
    await made(body('p2', 'עולם', { kind: 'shorter' }))
    const rest = await (await list()).json()
    const { structuredContent, content } = await readDraft()
    expect(structuredContent.marks).toEqual(rest.marks)
    expect(structuredContent.mark_kinds).toEqual(rest.kinds)
    expect(JSON.parse(content[0].text).marks).toEqual(rest.marks)
    expect(rest.marks.map((item) => item.kind)).toEqual(['shorter', marker.kind, next.kind, 'shorter'])
    const shorter = markKindOf('shorter')
    expect(rest.kinds.shorter).toMatchObject({ en: shorter.en, he: shorter.he })
    const text = content.find((part) => part.text.startsWith('Marks to fix:')).text
    expect(text).toContain(shorter.en)
    expect(text).toContain(shorter.he)
    for (const revision of [marker, next]) {
      const applied = rest.marks.find((item) => item.kind === revision.kind).marker
      expect(applied).toMatchObject({ id: marker.id, ask: revision.ask, label: revision.label, targets: ['text'], slot: 'shorter', version: revision.version, color: revision.color })
      expect(rest.kinds[revision.kind]).toEqual({ label: revision.label, label_he: revision.label, en: revision.ask, he: revision.ask, custom: true })
      expect(text).toContain(`Custom marker ${revision.version} (סימון אישי ${revision.version})`)
      expect(text).toContain(`   > ${revision.label}`)
      expect(text).toContain(`   > ${revision.ask}`)
    }
  })
})
