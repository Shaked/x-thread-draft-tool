import { afterEach, describe, expect, it, vi } from 'vitest'
import { writingRulesApi } from '../../src/utils/api'

describe('writingRulesApi.test', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends at most 20 rules in one request and joins the results by rule', async () => {
    const fetchMock = vi.fn(async (url, { body }) => new Response(JSON.stringify({ results: JSON.parse(body).ids.map((id) => ({ rule_id: id })) }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const ids = Array.from({ length: 41 }, (_, i) => `r${i}`)
    expect(Object.keys((await writingRulesApi.test(ids)).results)).toEqual(ids)
    await writingRulesApi.test(['a'], { judge: true })
    expect(JSON.parse(fetchMock.mock.calls.pop()[1].body)).toEqual({ ids: ['a'], judge: true })
    expect(fetchMock.mock.calls.map(([url, { body }]) => [url, JSON.parse(body).ids.length])).toEqual([20, 20, 1].map((count) => ['/api/writing-rules/test', count]))
  })

  it('saves many rules 20 at a time, in turn, and stops at the first request that fails', async () => {
    const sent = []
    vi.stubGlobal('fetch', async (url, { method, body }) => {
      const { save } = JSON.parse(body)
      sent.push([method, url, save.length])
      return sent.length === 3 ? Response.json({ error: 'old' }, { status: 412 }) : Response.json({ saved: save.map(({ id }) => ({ id, version: 2 })) })
    })
    const changes = Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, version: 1, presets: ['Blog'] }))
    expect((await writingRulesApi.saveAll(changes)).map((one) => one.id)).toEqual(changes.map((one) => one.id))
    expect(sent).toEqual([['PATCH', '/api/writing-rules', 20], ['PATCH', '/api/writing-rules', 5]])
    await expect(writingRulesApi.saveAll(changes)).rejects.toMatchObject({ status: 412, saved: [] })
    expect(sent).toHaveLength(3)
    // The second request fails: the error has what the first one saved.
    let calls = 0
    vi.stubGlobal('fetch', async (url, { body }) => ((calls += 1) === 2 ? Response.json({ error: 'down' }, { status: 500 }) : Response.json({ saved: JSON.parse(body).save.map(({ id }) => ({ id, version: 2 })) })))
    const failed = await writingRulesApi.saveAll(changes).then(() => null, (error) => error)
    expect(failed).toMatchObject({ status: 500 })
    expect(failed.saved).toHaveLength(20)
  })

  it('sends a change of presets with the last request, after every rule, and alone when no rule changes', async () => {
    const sent = []
    vi.stubGlobal('fetch', async (url, { body }) => {
      const { save = [], presets } = JSON.parse(body)
      sent.push([save.length, presets])
      return Response.json({ saved: save.map(({ id }) => ({ id, version: 2 })) })
    })
    const presets = { save: [{ name: 'Posts', from: 'Blog' }] }
    const changes = (count) => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, version: 1, presets: ['Blog'] }))
    expect(await writingRulesApi.saveAll(changes(20), presets)).toHaveLength(20)
    expect(await writingRulesApi.saveAll(changes(19), presets)).toHaveLength(19)
    expect(await writingRulesApi.saveAll([], { delete: ['Blog'] })).toEqual([])
    expect(await writingRulesApi.saveAll([])).toEqual([])
    expect(sent).toEqual([[19, undefined], [1, presets], [19, presets], [0, { delete: ['Blog'] }]])
  })

  it('keeps the results of the requests that worked when one fails', async () => {
    vi.stubGlobal('fetch', async (url, { body }) => {
      const { ids } = JSON.parse(body)
      return ids.includes('r0') ? Response.json({ error: 'The judge did not answer.', code: 'judge_failed' }, { status: 502 }) : Response.json({ results: ids.map((id) => ({ rule_id: id })) })
    })
    const { results, error } = await writingRulesApi.test(Array.from({ length: 21 }, (_, i) => `r${i}`), { judge: true })
    expect(Object.keys(results)).toEqual(['r20'])
    expect(error).toMatchObject({ status: 502, code: 'judge_failed' })
  })
})
