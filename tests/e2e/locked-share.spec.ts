// #397 (E273 task H17): the share page of a locked draft. The test plays the owner's browser (it opens the draft with the
// private key, encrypts a snapshot with a share key and uploads the ciphertext), then opens the link in a real browser and
// records every request: the server never receives the `#k=` part. Fake data only.
import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test'
import { decryptSnapshot, encryptSnapshot, newShareKey } from '../../src/utils/lockedShare.js'
import { postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const ORIGIN = new URL(BASE).origin
const APP_ORIGIN = ORIGIN === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : ORIGIN
const WORDS = 'locked share words for the recipient'

let api: APIRequestContext
let cookie = ''
let draftId = ''
let token = ''
let shareKey = ''

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: BASE })
  const login = `lockedshare-${Date.now()}`
  const session = await api.post('/api/dev/session', { data: { login } })
  expect(session.ok()).toBeTruthy()
  cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1] ?? ''
  expect(cookie).toBeTruthy()
  const headers = { cookie: `xt_session=${cookie}`, origin: APP_ORIGIN }

  // A key record (the server checks shapes only), then a locked draft sealed to that key.
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const pub = { kty: 'EC', crv: 'P-256', x, y }
  const put = await api.put('/api/keys/me', { headers, data: { public_key: pub, wrapped_private: 'W'.repeat(60), wrapped_private_recovery: 'R'.repeat(60), salt: 'S'.repeat(22), iterations: 600000 } })
  expect(put.ok()).toBeTruthy()
  draftId = crypto.randomUUID()
  const posts = [{ id: 'p1', sealed: await sealJson(pub, postInfo(draftId, 'p1'), { text: WORDS, embeddedTweet: null }), xlen: WORDS.length, images: [] }]
  const created = await api.post('/api/drafts', { headers, data: { locked: true, id: draftId, title: await sealJson(pub, titleInfo(draftId), 'Locked share title'), posts } })
  expect(created.status()).toBe(201)

  shareKey = newShareKey()
  const snapshot = await encryptSnapshot(shareKey, { title: 'Locked share title', posts: [{ id: 'p1', text: WORDS, embeddedTweet: null }] })
  const share = await api.post(`/api/drafts/${draftId}/share-tokens`, { headers, data: { one_time: false, expires_in: 3600, snapshot } })
  expect(share.status()).toBe(201)
  token = (await share.json()).token
  expect(await decryptSnapshot(shareKey, snapshot)).toMatchObject({ title: 'Locked share title' })
})

test.afterAll(async () => {
  await api.dispose()
})

test('the recipient reads the thread with the key in the link, and the server never receives the key', async ({ page }) => {
  const urls: string[] = []
  const bodies: string[] = []
  page.on('request', (req) => {
    urls.push(req.url())
    if (req.postData()) bodies.push(req.postData() as string)
  })
  await page.goto(`${BASE}/x-thread-preview/${token}#k=${shareKey}`)
  const frame = page.frameLocator('iframe[title="Thread preview"]')
  await expect(frame.getByText(WORDS)).toBeVisible()
  expect(urls.some((url) => url.includes(`/api/share/${token}?format=sealed`))).toBe(true)
  // Not in any request URL, header-visible path or body: the browser never sends the part after #.
  expect(urls.filter((url) => url.includes(shareKey) || url.includes('k='))).toEqual([])
  expect(bodies.filter((body) => body.includes(shareKey))).toEqual([])
})

test('a wrong key or a missing key shows an error and no text', async ({ page }) => {
  await page.goto(`${BASE}/x-thread-preview/${token}#k=${newShareKey()}`)
  await expect(page.getByRole('alert')).toContainText('does not open the draft')
  await expect(page.locator('iframe[title="Thread preview"]')).toHaveCount(0)

  await page.goto(`${BASE}/x-thread-preview/${token}`)
  await expect(page.getByRole('alert')).toContainText('missing its key')
  await expect(page.locator('body')).not.toContainText(WORDS)
})

test('GET /share/<token>.md for a locked draft is 410 "This draft is private"', async () => {
  const res = await api.get(`/api/share/${token}.md`)
  expect(res.status()).toBe(410)
  expect(await res.text()).toBe('This draft is private. Open the link in a browser. הטיוטה הזאת פרטית. פתחו את הקישור בדפדפן.')
})
