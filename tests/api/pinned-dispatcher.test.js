// @vitest-environment node
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pinnedDispatcher } from '../../server/remote-image.js'

// The other image tests replace fetch, so they cannot see that Node's own fetch refuses the undici agent. This one makes a real request.
let server

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/moved') return response.writeHead(302, { location: '/image' }).end()
    response.writeHead(200, { 'content-type': 'image/png' }).end(`for ${request.headers.host}`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
})

afterAll(() => new Promise((resolve) => server.close(resolve)))

const get = async (path) => {
  const dispatcher = await pinnedDispatcher('127.0.0.1')
  try {
    const response = await fetch(`http://pinned.invalid:${server.address().port}${path}`, { redirect: 'manual', dispatcher })
    return { status: response.status, type: response.headers.get('content-type'), body: await response.text() }
  } finally {
    await dispatcher.close()
  }
}

it("Node's own fetch connects to the pinned address and keeps the URL's host", async () => {
  expect(await get('/image')).toEqual({ status: 200, type: 'image/png', body: `for pinned.invalid:${server.address().port}` })
})

it('returns a redirect instead of following it', async () => {
  expect(await get('/moved')).toMatchObject({ status: 302 })
})
