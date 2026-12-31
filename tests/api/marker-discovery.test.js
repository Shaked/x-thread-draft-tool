// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { SEALED_RE } from '../../server/data-crypto.js'
import { db } from './helpers/lock-draft.js'
import { asked, finish, note, padding, scan, used, useDiscoverySetup } from './helpers/marker-discovery.js'
import { add, history, send } from './helpers/marker-kinds.js'
import { body, made, resolve } from './helpers/marks.js'

useDiscoverySetup()

describe('Suggest markers', () => {
  it('reads the kept notes of cleared marks and of open ones, counts the kinds and suggests what two notes ask for', async () => {
    const notes = ['Where is this from?', 'לינק למחקר', 'Add an example here.', 'Is this right?']
    const marks = []
    for (const text of notes) marks.push(await note(text))
    marks.push(await made(body('p1', 'world', { kind: 'shorter' })))
    expect((await resolve(marks.slice(0, 3).map((mark) => mark.id))).status).toBe(200)
    const kept = await history()
    expect(kept).toHaveLength(3)
    for (const row of kept) expect(row.note).toMatch(SEALED_RE)
    const result = await scan()
    expect(result).toMatchObject({ status: 200, marks: 5, scanned: 4, total: 4, unmatched: 0, partial: false, cursor: null })
    expect(result.kinds_used).toEqual([used('note', 'My note', 4), used('shorter', 'Make it shorter', 1)])
    expect(result.suggestions).toEqual([{ key: expect.stringMatching(/^note:[a-f0-9]{24}$/), label: 'Add a source', ask: 'Where is this from', targets: ['text'], matches: 2, examples: expect.arrayContaining(notes.slice(0, 2)) }])
    expect(JSON.stringify(asked)).toContain('לינק למחקר')
    expect((await db.pg.query('select count(*)::int as n from judge_calls')).rows[0].n).toBeGreaterThan(0)
  })

  it('does not scan without notes and compares meaning even when a marker name or suggestion key changes', async () => {
    await note('   ', 'shorter')
    expect(await scan()).toMatchObject({ status: 200, marks: 1, scanned: 0, partial: false, suggestions: [] })
    expect(asked).toEqual([])
    await note('Add a link.')
    await note('Where is this from?')
    const { marker } = await add({ label: 'Add a source', ask: 'Link it.', from: 'source' })
    expect((await scan()).suggestions).toEqual([])
    await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { label: 'Another task', ask: 'Underline names.' } })
    expect((await scan()).suggestions).toEqual([expect.objectContaining({ label: 'Add a source', ask: 'Add a link', matches: 2 })])
    delete process.env.TYPESAFE_API_KEY
    expect((await scan()).code).toBe('judge_off')
  })

  it('keeps shared objects and abbreviations in the instruction a writer repeats', async () => {
    for (const text of ['Keep the names and dates unchanged.', 'Use U.S. English.']) {
      await note(text)
      await note(text)
    }
    expect((await scan()).suggestions).toMatchObject([
      { ask: 'Keep the names and dates unchanged', matches: 2 },
      { ask: 'Use U.S. English', matches: 2 }
    ])
  })

  it('finds a repeated request beyond the first comparison blocks within the existing daily allowance', async () => {
    await note('Show the clock.')
    await padding(520)
    await note('Make the clock visible.')
    const page = await finish(await scan())
    expect(page).toMatchObject({ scanned: 522, suggestions: [{ matches: 2, examples: ['Show the clock.', 'Make the clock visible.'] }] })
  })

  it('uses a familiar label only after Jev confirms the two notes have equivalent intent', async () => {
    await note('Add a citation.')
    await note('Show a study.')
    expect((await scan()).suggestions).toEqual([])
  })

  it('checks every batch of long active definitions and sends bounded states', async () => {
    for (let i = 0; i < 19; i++) await add({ label: 'Marker ' + i, ask: 'א'.repeat(493) + i })
    const last = await add({ label: 'Missing', ask: 'Keep the first line verbatim.' })
    expect(last.status).toBe(201)
    await note('Do not change the opening sentence.')
    await note('Preserve the first sentence.')
    expect((await scan()).suggestions).toEqual([])
    const requests = asked.flatMap((item) => Object.values(item.state))
    expect(requests.length).toBeGreaterThan(1)
    for (const post of requests) expect(Buffer.byteLength(post.text)).toBeLessThan(17_000)
    expect(JSON.stringify(requests)).toContain(last.marker.ask)
  })

  it('checks replacement asks only on their target and ranks removed revisions alongside defaults', async () => {
    const { marker } = await add({ label: 'Cut repetition', ask: 'Remove repeated ideas. Keep examples and numbers.', slot: 'shorter' })
    const old = await note('Drop duplicate ideas.', 'shorter')
    await resolve([old.id])
    await note('Cut repetition.', marker.kind)
    await note('Cut repetition.', marker.kind)
    const post = (text) => made({ post_id: 'p1', target: 'post', kind: 'note', note: text })
    await post('Remove duplicate ideas.')
    await post('Cut repetition.')
    const result = await scan()
    expect(result.suggestions).toEqual([expect.objectContaining({ targets: ['post'], matches: 2 })])
    expect(result.kinds_used).toContainEqual({ source: 'override', kind: marker.kind, marker_id: marker.id, label: marker.label, color: marker.color, slot: 'shorter', count: 2 })
    await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })
    const restored = await scan()
    expect(restored.suggestions).toEqual([expect.objectContaining({ targets: ['text', 'post'], matches: 5 })])
    expect(restored.kinds_used).toEqual(result.kinds_used)
  })
})
