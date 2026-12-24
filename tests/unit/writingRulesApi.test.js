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
