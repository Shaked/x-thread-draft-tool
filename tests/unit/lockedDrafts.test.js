// @vitest-environment node
// #398: a save of a locked draft seals only the posts that changed; unchanged posts keep their stored ciphertext.
import { describe, expect, it } from 'vitest'
import { isSealed, openJson, postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { openLockedDraft, sealChanges } from '../../src/utils/lockedDrafts.js'
import { lockedPosts, lockedTitle } from '../../server/locked-drafts.js'

const DRAFT = '11111111-2222-4333-8444-555555555555'

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { privateKey: pair.privateKey, publicJwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y } }
}

async function storedDraft(publicJwk, title, posts) {
  return {
    id: DRAFT,
    locked: true,
    version: 3,
    title: title === '' ? null : await sealJson(publicJwk, titleInfo(DRAFT), title),
    posts: await Promise.all(posts.map(async ([id, text, embeddedTweet = null]) => ({
      id, sealed: await sealJson(publicJwk, postInfo(DRAFT, id), { text, embeddedTweet }), xlen: text.length, images: []
    })))
  }
}

describe('locked drafts in the editor', () => {
  it('opens the title and posts with the key', async () => {
    const key = await keyPair()
    const stored = await storedDraft(key.publicJwk, 'My title', [['p1', 'one'], ['p2', 'two', 'https://x.com/a/status/1']])
    const { draft } = await openLockedDraft(stored, key.privateKey)
    expect(draft.title).toBe('My title')
    expect(draft.posts).toEqual([
      { id: 'p1', text: 'one', embeddedTweet: null, images: [] },
      { id: 'p2', text: 'two', embeddedTweet: 'https://x.com/a/status/1', images: [] }
    ])
    expect(draft.version).toBe(3)
    expect(JSON.stringify(draft)).not.toContain('"sealed"')
  })

  it('refuses to open with another key: no half draft', async () => {
    const key = await keyPair()
    const other = await keyPair()
    const stored = await storedDraft(key.publicJwk, 'T', [['p1', 'one']])
    await expect(openLockedDraft(stored, other.privateKey)).rejects.toMatchObject({ code: 'OPEN_FAILED' })
  })

  it('a save seals only the changed post; the others keep their stored ciphertext and X length', async () => {
    const key = await keyPair()
    const stored = await storedDraft(key.publicJwk, 'Title', [['p1', 'one'], ['p2', 'two'], ['p3', 'three']])
    const { draft, seals } = await openLockedDraft(stored, key.privateKey)
    const edited = { ...draft, posts: draft.posts.map((post) => (post.id === 'p2' ? { ...post, text: 'two, edited' } : post)) }
    const { body, seals: next } = await sealChanges({ draftId: DRAFT, publicJwk: key.publicJwk, draft: edited, seals })

    expect(body.title).toBeUndefined() // the title did not change: not sent
    expect(body.posts.map((post) => post.id)).toEqual(['p1', 'p2', 'p3'])
    expect(body.posts[0]).toEqual({ id: 'p1', sealed: stored.posts[0].sealed, xlen: stored.posts[0].xlen, images: [] })
    expect(body.posts[2]).toEqual({ id: 'p3', sealed: stored.posts[2].sealed, xlen: stored.posts[2].xlen, images: [] })
    expect(body.posts[1].sealed).not.toEqual(stored.posts[1].sealed)
    expect(body.posts[1].xlen).toBe('two, edited'.length)
    expect(await openJson(key.privateKey, postInfo(DRAFT, 'p2'), body.posts[1].sealed)).toEqual({ text: 'two, edited', embeddedTweet: null })
    // The body passes the server's own checks, and holds no plain text.
    expect(lockedPosts(body.posts)).toHaveLength(3)
    expect(JSON.stringify(body)).not.toContain('edited')

    // Saved: a second save with no edit sends the same ciphertext for every post (the server sees a replay).
    const again = await sealChanges({ draftId: DRAFT, publicJwk: key.publicJwk, draft: edited, seals: next })
    expect(again.body.posts).toEqual(body.posts)
  })

  it('a new post, an embed change and a title change are sealed; a cleared title is null', async () => {
    const key = await keyPair()
    const stored = await storedDraft(key.publicJwk, 'Old', [['p1', 'one']])
    const { draft, seals } = await openLockedDraft(stored, key.privateKey)
    const edited = {
      ...draft,
      title: 'New',
      posts: [{ ...draft.posts[0], embeddedTweet: 'https://x.com/a/status/2' }, { id: 'p9', text: 'added', embeddedTweet: null, images: [] }]
    }
    const { body } = await sealChanges({ draftId: DRAFT, publicJwk: key.publicJwk, draft: edited, seals })
    expect(isSealed(body.title)).toBe(true)
    expect(lockedTitle(body.title)).toContain('"v":1')
    expect(await openJson(key.privateKey, titleInfo(DRAFT), body.title)).toBe('New')
    expect(body.posts[0].sealed).not.toEqual(stored.posts[0].sealed)
    expect(await openJson(key.privateKey, postInfo(DRAFT, 'p9'), body.posts[1].sealed)).toEqual({ text: 'added', embeddedTweet: null })

    const cleared = await sealChanges({ draftId: DRAFT, publicJwk: key.publicJwk, draft: { ...draft, title: '' }, seals })
    expect(cleared.body.title).toBeNull()
  })

  it('seals to the given public key: the private key of that pair opens it', async () => {
    const key = await keyPair()
    const stranger = await keyPair()
    const stored = await storedDraft(key.publicJwk, '', [['p1', 'one']])
    const { draft, seals } = await openLockedDraft(stored, key.privateKey)
    const { body } = await sealChanges({ draftId: DRAFT, publicJwk: key.publicJwk, draft: { ...draft, posts: [{ ...draft.posts[0], text: 'x' }] }, seals })
    await expect(openJson(stranger.privateKey, postInfo(DRAFT, 'p1'), body.posts[0].sealed)).rejects.toMatchObject({ code: 'OPEN_FAILED' })
    expect((await openJson(key.privateKey, postInfo(DRAFT, 'p1'), body.posts[0].sealed)).text).toBe('x')
  })

  it('images go as { url } only', async () => {
    const key = await keyPair()
    const stored = await storedDraft(key.publicJwk, '', [['p1', 'one']])
    stored.posts[0].images = [{ url: 'https://a.private.blob.vercel-storage.com/drafts/x/y/z.sealed' }]
    const { draft, seals } = await openLockedDraft(stored, key.privateKey)
    const withExtra = { ...draft, posts: [{ ...draft.posts[0], images: [{ url: draft.posts[0].images[0].url, alt: 'a', sourceUrl: 'https://s' }] }] }
    const { body } = await sealChanges({ draftId: DRAFT, publicJwk: key.publicJwk, draft: withExtra, seals })
    expect(body.posts[0].images).toEqual([{ url: 'https://a.private.blob.vercel-storage.com/drafts/x/y/z.sealed' }])
    expect(body.posts[0].sealed).toEqual(stored.posts[0].sealed)
  })
})
