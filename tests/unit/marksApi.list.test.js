import { afterEach, describe, expect, it, vi } from 'vitest'
import { marksApi } from '../../src/utils/api'

const answers = (body, init) => {
  const fetchMock = vi.fn(async () => new Response(body, init))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('marksApi.list (If-None-Match)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends the held tag and returns changed: false on 304', async () => {
    const fetchMock = answers(null, { status: 304 })
    await expect(marksApi.list('d1', '"7.a"')).resolves.toEqual({ changed: false })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/drafts/d1/marks')
    expect(init.headers['if-none-match']).toBe('"7.a"')
  })

  it('returns the marks with their tag on 200', async () => {
    answers(JSON.stringify({ marks: [{ id: 'm1' }], version: 7, marks_etag: '"7.b"' }), { status: 200 })
    await expect(marksApi.list('d1')).resolves.toEqual({ changed: true, marks: [{ id: 'm1' }], version: 7, etag: '"7.b"' })
  })

  it('throws with the server’s words, the status and the code', async () => {
    answers(JSON.stringify({ error: 'Marks are off.', code: 'marks_off' }), { status: 403 })
    await expect(marksApi.list('d1')).rejects.toMatchObject({ message: 'Marks are off.', status: 403, code: 'marks_off' })
  })

  it('throws with the status when the answer is not JSON', async () => {
    answers('<html>', { status: 502 })
    await expect(marksApi.list('d1')).rejects.toMatchObject({ message: 'HTTP 502', status: 502 })
  })
})
