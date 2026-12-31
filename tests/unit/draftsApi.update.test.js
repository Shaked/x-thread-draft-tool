import { afterEach, expect, it, vi } from 'vitest'
import { draftsApi } from '../../src/utils/api'

afterEach(() => vi.unstubAllGlobals())

it('a write on an older version throws with the current version and draft of the 412 answer', async () => {
  const draft = { id: 'd1', version: 5, title: 'Theirs' }
  const fetchMock = vi.fn(async () => Response.json({ error: 'The draft changed.', code: 'stale', version: 5, draft }, { status: 412 }))
  vi.stubGlobal('fetch', fetchMock)
  await expect(draftsApi.update('d1', { title: 'Mine' }, 4)).rejects.toMatchObject({ message: 'The draft changed.', status: 412, code: 'stale', version: 5, draft })
  expect(fetchMock.mock.calls[0][1].headers['if-match']).toBe('"4"')
})
