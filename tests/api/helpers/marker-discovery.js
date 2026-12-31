// Shared by the marker-discovery test files: a stand-in for Jev that answers by topic, and helpers to scan the notes page by page.
import { beforeEach, expect, vi } from 'vitest'
import { carol, db } from './lock-draft.js'
import { send, useMarkersSetup } from './marker-kinds.js'
import { body, draft, made } from './marks.js'

export const scan = (cursor, options) => send('/mark-kinds/suggest', { method: 'POST', body: cursor ? { cursor } : undefined, ...options })
export const note = (text, kind = 'note', options) => made(body('p1', 'brave', { kind, note: text }), options)
export const used = (kind, label, count) => ({ kind, label, count, source: 'default' })
const topics = {
  source: /source|link|where is this from|לינק למחקר/i,
  opening: /opening sentence|first sentence|first line verbatim|משפט הפתיחה/i,
  lines: /line breaks|מעברי השורות/i,
  voice: /author's voice|voice|sound like me/i,
  repeats: /repetit|repeated ideas|duplicate ideas/i,
  screen: /make the clock visible|show the clock|לראות את השעון/i
}
const topic = (text) => Object.keys(topics).find((key) => topics[key].test(text)) ?? text

function answer(state, data) {
  if (data.proposal) {
    if (/feels off|unclear/i.test(data.proposal)) return 0.5
    if (state.active.some((one) => topic(one.ask) === topic(data.proposal))) return 0.1
    return 0.9
  }
  const list = Array.isArray(state) ? state : [state]
  return list.some((one) => topic(one.instruction) === topic(data.instruction)) ? 0.9 : 0.1
}

export let asked
export const jev = vi.fn(async (url, init) => {
  const sent = JSON.parse(init.body)
  asked.push(sent)
  const answers = Object.fromEntries(Object.entries(sent.questions).map(([name, { instructions }]) => {
    const post = instructions.match(/Judge only (post_\d+_\d+)/)[1]
    const state = JSON.parse(sent.state[post].text)
    const data = JSON.parse(instructions.split('What the rule wants: ')[1])
    return [name, { type: 'noul', noul: answer(state, data) }]
  }))
  return Response.json({ model: sent.model, answers, usage: { input_tokens: 1, output_tokens: 1 } })
})

export async function padding(count) {
  await db.pg.query(
    `insert into mark_history (id, user_id, draft_id, kind, target, note, created_at, resolved_at)
      select gen_random_uuid(), $1, $2, 'note', 'text', 'Keep item ' || n, now(), now() from generate_series(1, $3::int) n`,
    [carol.id, draft.id, count]
  )
}

export async function finish(first) {
  let page = first
  for (let i = 0; i < 40 && page.partial; i++) {
    expect(page.cursor).toEqual(expect.any(String))
    const next = await scan(page.cursor)
    expect(next.status).toBe(200)
    expect(next.scanned).toBeGreaterThanOrEqual(page.scanned)
    expect(next.total).toBe(page.total)
    page = next
  }
  expect(page).toMatchObject({ partial: false, cursor: null, scanned: first.total })
  return page
}

export function useDiscoverySetup() {
  useMarkersSetup()
  beforeEach(() => {
    asked = []
    process.env.TYPESAFE_API_KEY = 'fake-key-for-tests'
    vi.stubGlobal('fetch', jev)
  })
}
