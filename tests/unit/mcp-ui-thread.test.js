// Plan Task 3 (#173): the X-style thread view in jsdom. Counter text, the image rule (D4), the embedded tweet card
// (D5), long drafts, the banner for an unsaved text, and draft text as plain text in every place it can appear
// (rule 9). The Playwright check of the same view is in tests/e2e/mcp-thread-view.spec.ts.
import './helpers/page-globals.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTweetUrl } from '../../server/tweet-url.js'
import { bridge, changesFrom, clampInset, headerNode, linksIn, renderChanges, renderThread, safeImage, threadFrom, tweetFrom, underEditorBase } from '../../server/mcp/ui/client.js'
import { readUiResource, uiResourceUri } from '../../server/mcp/ui/index.js'

const BLOB = 'https://store1.public.blob.vercel-storage.com'
// The exact XSS sentence of plan Task 1 step 7 (git show 6d3f919:docs/plans/mcp-apps.md, line 98).
const XSS = '<img src=x onerror=alert(1)>'

function render(thread, open = vi.fn()) {
  const root = document.createElement('main')
  renderThread(root, thread, open)
  return root
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.textContent = ''
})

describe('the changes of an edit (#405)', () => {
  it('shows only the changed and removed posts, the old text as text, and a button for the whole thread', () => {
    const changes = { version: 3, full: false, posts: [{ status: 'edited', index: 2, before: 'old ' + XSS, after: 'new' }, { status: 'removed', index: 4, before: 'gone' }] }
    const result = { structuredContent: { draft: { title: 'T', posts: [{ text: 'one' }, { text: 'new' }, { text: 'three' }] } }, _meta: { 'x-thread/changes': changes } }
    const root = document.createElement('main')
    renderChanges(root, threadFrom(result), changesFrom(result), vi.fn())
    expect(root.querySelectorAll('article')).toHaveLength(1)
    expect(root.textContent).toContain('Before' + 'old ' + XSS)
    expect(root.textContent).not.toContain('three')
    expect(root.querySelector('img')).toBeNull()
    const thread = threadFrom(result)
    thread.drawn = vi.fn()
    renderChanges(root, thread, changesFrom(result), vi.fn())
    root.querySelector('main > button').click()
    expect(root.querySelectorAll('article')).toHaveLength(3)
    // The view adds its share action again after the whole thread is drawn (Codex review on PR 422).
    expect(thread.drawn).toHaveBeenCalledTimes(1)
    expect(changesFrom({ _meta: { 'x-thread/changes': { ...changes, full: true } } })).toBeNull()
  })

  it('skips entries it cannot show: not an object, an unknown status, a title that is not before and after', () => {
    const root = document.createElement('main')
    const thread = threadFrom({ structuredContent: { draft: { title: 'T', posts: [{ text: 'b' }] } } })
    const changes = { version: 2, posts: [null, { status: 'constructor', index: 1 }, { status: 'edited', index: 1, before: 'a', after: 'b' }], title: 'x' }
    renderChanges(root, thread, changes, vi.fn())
    expect(root.textContent).not.toMatch(/function|undefined/)
    expect(root.querySelectorAll('article')).toHaveLength(1)
  })
})

describe('threadFrom', () => {
  it('reads a saved draft with its counts, editor base and image origin from _meta', () => {
    const thread = threadFrom({
      structuredContent: { draft: { title: 'T', posts: [{ text: 'a' }], url: 'https://app.example/draft/1', is_published: true } },
      _meta: {
        'x-thread/outline': { posts: [{ chars: 3, over_limit: false }] },
        'x-thread/editorBase': 'https://app.example/draft/',
        'x-thread/imageOrigin': BLOB
      }
    })
    expect(thread).toMatchObject({ saved: true, is_published: true, editorBase: 'https://app.example/draft/', imageOrigin: BLOB })
    expect(thread.counts).toHaveLength(1)
  })

  it('reads a bare posts list as not saved, with no counts when the outline is missing', () => {
    expect(threadFrom({ structuredContent: { posts: [{ text: 'a' }] } })).toMatchObject({ saved: false, counts: null })
  })

  it('uses the full posts from _meta for a create result, when they match the outline in count', () => {
    const outline = { posts: [{ chars: 5 }, { chars: 6 }] }
    const full = [{ text: 'Hello', images: [] }, { text: 'Second!', images: [] }]
    const thread = threadFrom({
      structuredContent: { draft: { title: 'T', posts: [{ index: 1 }, { index: 2 }] } },
      _meta: { 'x-thread/outline': outline, 'x-thread/posts': full }
    })
    expect(thread.posts).toEqual(full)
    expect(thread.saved).toBe(true)
  })

  it('takes the editor link from the top level of a create result when the draft has none', () => {
    const thread = threadFrom({
      structuredContent: { draft: { title: 'T', posts: [{ index: 1 }] }, url: 'https://app.example/draft/9' }
    })
    expect(thread.url).toBe('https://app.example/draft/9')
  })

  it('ignores _meta posts whose count differs from the structured posts', () => {
    const thread = threadFrom({
      structuredContent: { draft: { title: 'T', posts: [{ index: 1 }, { index: 2 }] } },
      _meta: { 'x-thread/posts': [{ text: 'only one' }] }
    })
    expect(thread.posts).toEqual([{ index: 1 }, { index: 2 }])
  })

  it('returns null for anything without posts', () => {
    expect(threadFrom({ structuredContent: { draft: { title: 'x' } } })).toBeNull()
    expect(threadFrom({})).toBeNull()
  })
})

describe('the counter (chars/280)', () => {
  it('shows chars/280 per post from the outline', () => {
    const root = render({ title: 'T', saved: true, posts: [{ text: 'a' }], counts: [{ chars: 120, over_limit: false }] })
    expect(root.querySelector('footer small').textContent).toBe('120/280')
  })

  it('turns red with "over by n" when over_limit', () => {
    const root = render({ title: 'T', saved: true, posts: [{ text: 'a' }], counts: [{ chars: 285, over_limit: true }] })
    expect(root.querySelector('footer strong').textContent).toBe('285/280 · over by 5')
  })

  it('is hidden when the outline is missing (split_text)', () => {
    const root = render({ title: 'T', saved: false, posts: [{ text: 'a' }], counts: null })
    expect(root.querySelector('footer')).toBeNull()
  })
})

describe('signed image links of the app (#387)', () => {
  const APP = 'https://app.example'
  const U = '11111111-1111-4111-8111-111111111111'
  const D = '22222222-2222-4222-8222-222222222222'
  const EDIT = `${APP}/draft/`
  const SIG = 'a'.repeat(64)
  const signed = `${APP}/api/images/${U}/${D}/f.png?exp=1790000000&sig=${SIG}`

  it('accepts exactly the app origin, the images path and the signed query', () => {
    expect(safeImage(signed, null, EDIT)).toBe(signed)
    expect(safeImage(signed, BLOB, EDIT)).toBe(signed)
    for (const bad of [
      `https://evil.example/api/images/${U}/${D}/f.png?exp=1&sig=${SIG}`,
      `${APP}.evil.example/api/images/${U}/${D}/f.png?exp=1&sig=${SIG}`,
      `${APP}/api/drafts/${U}?exp=1&sig=${SIG}`,
      `${APP}/api/images/${U}/${D}/f.png`,
      `${APP}/api/images/${U}/${D}/f.png?exp=1&sig=short`,
      `${APP}/api/images/${U}/${D}/../x.png?exp=1&sig=${SIG}`,
      `${APP}/api/images/${U}/${D}/f.png?exp=1&sig=${SIG}&x=1`
    ]) expect(safeImage(bad, null, EDIT)).toBeNull()
    expect(safeImage(signed, null, 'http://app.example/draft/')).toBeNull()
    expect(safeImage(signed, null, null)).toBeNull()
  })

  it.each([
    ['English', 'Hello'],
    ['Hebrew', 'שלום עולם']
  ])('shows the picture in the %s thread view', (_name, text) => {
    const root = render({ title: 'T', saved: true, imageOrigin: null, editorBase: EDIT, posts: [{ text, images: [{ url: signed }] }] })
    expect(root.querySelector('img').getAttribute('src')).toBe(signed)
  })
})

describe('images (D4)', () => {
  it('loads an image only from the image origin the result names, with alt and lazy loading', () => {
    const root = render({
      title: 'T',
      saved: true,
      imageOrigin: BLOB,
      posts: [{ text: 'a', images: [{ url: `${BLOB}/drafts/u/1.png` }, { url: 'https://other.example/x.png' }] }]
    })
    const imgs = root.querySelectorAll('img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute('src')).toBe(`${BLOB}/drafts/u/1.png`)
    expect(imgs[0].getAttribute('alt')).toBe('Image 1 of 2')
    expect(imgs[0].loading).toBe('lazy')
    // The other host becomes a link button, not an image.
    expect(root.querySelector('ol').textContent).toContain('https://other.example/x.png')
  })

  it('loads no image when the result names no image origin', () => {
    const root = render({ title: 'T', saved: true, imageOrigin: null, posts: [{ text: 'a', images: [`${BLOB}/a.png`] }] })
    expect(root.querySelector('img')).toBeNull()
  })

  it('refuses hostile image URLs, a wildcard origin and a non-https origin', () => {
    expect(safeImage('javascript:alert(1)', BLOB)).toBeNull()
    expect(safeImage(`"><img src=x onerror=alert(1)>`, BLOB)).toBeNull()
    expect(safeImage(`${BLOB}/a.png`, '*.public.blob.vercel-storage.com')).toBeNull()
    expect(safeImage(`${BLOB}/a.png`, 'http://store1.public.blob.vercel-storage.com')).toBeNull()
    expect(safeImage(`${BLOB}/a.png`, BLOB)).toBe(`${BLOB}/a.png`)
  })

  it('shows a hostile image URL as text in a button, never as an image', () => {
    const hostile = `https://evil.example/${XSS}`
    const root = render({ title: 'T', saved: true, imageOrigin: BLOB, posts: [{ text: 'a', images: [hostile] }] })
    expect(root.querySelector('img')).toBeNull()
    // The button shows the normalized https URL; the markup in it stays inside the URL, never an element.
    expect(root.querySelector('ol button').textContent).toBe(new URL(hostile).href)
  })
})

describe('draft text is plain text (rule 9)', () => {
  it('keeps the XSS sentence in the title, the text and an embedded tweet label as text', () => {
    const root = render({
      title: XSS,
      saved: true,
      posts: [{ text: XSS, embeddedTweet: `https://x.com/a/status/1?q=${XSS}` }]
    })
    expect(root.querySelector('img')).toBeNull()
    expect(root.textContent).toContain(XSS)
  })

  it('a tweet URL with markup in it is not a card: no element is made from it', () => {
    const card = tweetFrom('https://x.com/a"><img src=x onerror=alert(1)>/status/1')
    expect(card).toBeNull()
    expect(tweetFrom('javascript:alert(1)')).toBeNull()
  })

  it.each(['https://x.com/a/status/123', 'https://twitter.com/abc_2/status/999', 'https://x.com/nobody', 'https://other.example/a/status/1', 'https://x.com/a/status/123?from=here', 'https://x.com/a/status/1#y', 'https://x.com/1234567890123456/status/1', 'http://x.com/a/status/1'])('uses the draft embed rule for %s in the standalone card', (url) => {
    expect(Boolean(tweetFrom(url))).toBe(isTweetUrl(url))
  })

  it('embedded tweets show a card with an Open on X button only for a post link', () => {
    const open = vi.fn(() => Promise.resolve())
    const root = render({ title: 'T', saved: true, posts: [{ text: 'a', embeddedTweet: 'https://x.com/jack/status/20' }] }, open)
    expect(root.querySelector('section p').textContent).toBe('@jack / status 20')
    root.querySelector('section button').click()
    expect(open).toHaveBeenCalledWith('https://x.com/jack/status/20')
  })
})

describe('links and direction', () => {
  it('finds https links in text, trims trailing punctuation and refuses other schemes', () => {
    expect(linksIn('see https://example.com/a. and http://x.example and javascript:alert(1)')).toEqual(['https://example.com/a'])
  })

  it('keeps a closing parenthesis that the URL opens itself, and drops one it does not', () => {
    expect(linksIn('read https://en.wikipedia.org/wiki/Function_(mathematics)')).toEqual([
      'https://en.wikipedia.org/wiki/Function_(mathematics)'
    ])
    expect(linksIn('(see https://example.com/a)')).toEqual(['https://example.com/a'])
  })

  it('every post text has dir="auto" (Hebrew, English and mixed text)', () => {
    const root = render({ title: 'T', saved: true, posts: [{ text: 'שלום' }, { text: 'Hello' }, { text: 'שלום https://example.com' }] })
    const texts = [...root.querySelectorAll('article p[dir]')]
    expect(texts.map((p) => p.getAttribute('dir'))).toEqual(['auto', 'auto', 'auto'])
    expect(root.querySelector('article ul button').textContent).toBe('https://example.com/')
  })
})

describe('the header and long drafts', () => {
  it('shows Published only when the draft is published', () => {
    expect(render({ title: 'T', saved: true, is_published: true, posts: [{ text: 'a' }] }).textContent).toContain('Published')
    expect(render({ title: 'T', saved: true, is_published: false, posts: [{ text: 'a' }] }).textContent).not.toContain('Published')
  })

  it('offers Open in editor only for a draft URL under the editor base', () => {
    const base = 'https://app.example/draft/'
    const open = vi.fn(() => Promise.resolve())
    const ok = render({ title: 'T', saved: true, url: `${base}1`, editorBase: base, posts: [{ text: 'a' }] }, open)
    const bad = render({ title: 'T', saved: true, url: 'https://evil.example/1', editorBase: base, posts: [{ text: 'a' }] }, open)
    expect([...ok.querySelectorAll('button')].map((b) => b.textContent)).toContain('Open in editor')
    expect([...bad.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Open in editor')
  })

  it('a look-alike host, http, or a path outside the base does not pass the editor check', () => {
    expect(underEditorBase('https://app.example.evil.com/draft/1', 'https://app.example')).toBe(false)
    expect(underEditorBase('https://app.example/draft/1', 'https://app.example')).toBe(true)
    expect(underEditorBase('http://app.example/draft/1', 'https://app.example/draft/')).toBe(false)
    expect(underEditorBase('https://app.example/other/1', 'https://app.example/draft/')).toBe(false)
  })

  it('says a text is not saved yet when it has no draft', () => {
    expect(render({ title: 'T', saved: false, posts: [{ text: 'a' }] }).textContent).toContain('Not saved yet.')
  })

  it('has no "Show all" button at exactly 25 posts, and one at 26', () => {
    const make = (n) => Array.from({ length: n }, (_, i) => ({ text: 'p' + i }))
    expect(render({ title: 'T', saved: true, posts: make(25) }).querySelectorAll('article')).toHaveLength(25)
    expect([...render({ title: 'T', saved: true, posts: make(25) }).querySelectorAll('button')].some((b) => b.textContent.startsWith('Show all'))).toBe(false)
    const twentySix = render({ title: 'T', saved: true, posts: make(26) })
    expect(twentySix.querySelectorAll('article')).toHaveLength(25)
    expect([...twentySix.querySelectorAll('button')].some((b) => b.textContent === 'Show all 26 posts')).toBe(true)
  })

  it('shows the first 25 posts, then all of them on "Show all"', () => {
    const posts = Array.from({ length: 30 }, (_, i) => ({ text: 'post ' + (i + 1) }))
    const root = render({ title: 'T', saved: true, posts })
    expect(root.querySelectorAll('article')).toHaveLength(25)
    const more = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Show all 30 posts')
    more.click()
    expect(root.querySelectorAll('article')).toHaveLength(30)
  })

  it('shows a Full screen button only when the view was given a way to go full screen (T10, #238)', () => {
    const base = { title: 'T', posts: [{ text: 'a' }] }
    const none = headerNode(base, vi.fn())
    expect([...none.querySelectorAll('button')].some((b) => b.textContent === 'Full screen')).toBe(false)
    const expand = vi.fn()
    const yes = headerNode({ ...base, expand }, vi.fn())
    const button = [...yes.querySelectorAll('button')].find((b) => b.textContent === 'Full screen')
    expect(button).toBeDefined()
    button.click()
    expect(expand).toHaveBeenCalledTimes(1)
  })

  it('puts Open in editor and Full screen in one action row (#357)', () => {
    const base = { title: 'T', posts: [{ text: 'a' }], url: 'https://example.test/app/d/1', editorBase: 'https://example.test/app/', expand: vi.fn() }
    const node = headerNode(base, vi.fn())
    const rows = node.querySelectorAll('.actions')
    expect(rows).toHaveLength(1)
    expect([...rows[0].querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Open in editor', 'Full screen'])
    const none = headerNode({ ...base, url: null, expand: null }, vi.fn())
    expect(none.querySelector('.actions').children).toHaveLength(0)
  })

  it('takes safe-area insets only as whole numbers from 0 to 96 (T10, #238)', () => {
    expect(clampInset(12.4)).toBe(12)
    expect(clampInset(0)).toBe(0)
    expect(clampInset(96)).toBe(96)
    expect(clampInset(97)).toBeNull()
    expect(clampInset(-1)).toBeNull()
    expect(clampInset('12px; background: red')).toBeNull()
    expect(clampInset(undefined)).toBeNull()
    expect(clampInset(Infinity)).toBeNull()
  })

  it('marks the start of the thread, and the end only once every post is shown (T10, #238)', () => {
    const make = (n) => Array.from({ length: n }, (_, i) => ({ text: 'p' + i }))
    const short = render({ title: 'T', saved: true, posts: make(3) })
    expect(short.textContent).toContain('Start of thread')
    expect(short.textContent).toContain('End of thread')
    expect(short.textContent.indexOf('Start of thread')).toBeLessThan(short.textContent.indexOf('p0'))
    expect(short.textContent.indexOf('End of thread')).toBeGreaterThan(short.textContent.indexOf('p2'))
    const exact = render({ title: 'T', saved: true, posts: make(25) })
    expect(exact.textContent).toContain('End of thread')
    expect([...exact.querySelectorAll('button')].some((b) => b.textContent.startsWith('Show all'))).toBe(false)
    const long = render({ title: 'T', saved: true, posts: make(26) })
    expect(long.textContent).not.toContain('End of thread')
    ;[...long.querySelectorAll('button')].find((b) => b.textContent === 'Show all 26 posts').click()
    expect(long.textContent).toContain('End of thread')
  })
})

describe('the view size and host context', () => {
  it('the view HTML is under 48 KB', () => {
    const [view] = readUiResource(uiResourceUri('thread'))
    expect(Buffer.byteLength(view.text, 'utf8')).toBeLessThan(48 * 1024)
  })

  it('answers a request it does not handle with -32601, so the host does not wait', () => {
    const postSpy = vi.spyOn(window, 'postMessage').mockImplementation(() => {})
    bridge({})
    window.dispatchEvent(new MessageEvent('message', { data: { jsonrpc: '2.0', id: 42, method: 'sampling/createMessage' }, source: window }))
    expect(postSpy.mock.calls.map((c) => c[0])).toContainEqual({
      jsonrpc: '2.0',
      id: 42,
      error: { code: -32601, message: 'Method not found: sampling/createMessage' }
    })
  })

  it('the bridge hands host context to the view when it changes', () => {
    const context = vi.fn()
    bridge({ context })
    window.dispatchEvent(
      new MessageEvent('message', { data: { jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'dark' } }, source: window })
    )
    expect(context).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' }))
  })
})

describe('a host that passes only text parts (#352)', () => {
  it('reads the posts from the markdown part, and an outline post without text shows its preview', async () => {
    const { threadText } = await import('../../server/mcp/thread-text.js')
    const posts = [{ text: 'a\n**2/2**' }, { text: '> b ```' }]
    const content = [{ type: 'text', text: threadText({ title: 'T', posts, url: 'https://app.example/draft/1', saved: true }) }]
    expect(threadFrom({ content }).posts.map((post) => post.text)).toEqual(posts.map((post) => post.text))
    const outline = { draft: { title: 'T', posts: [{ preview: 'a' }, { preview: '> b' }] } }
    expect(threadFrom({ content, structuredContent: outline }).posts.map((post) => post.text)).toEqual(posts.map((post) => post.text))
    expect(render(threadFrom({ structuredContent: outline })).querySelectorAll('article p')[1].textContent).toBe('> b')
  })
})

describe('the preview fallback and quoted posts (#352)', () => {
  it('a cut preview gets "…" and no link button, so a URL cut in the middle is never opened', () => {
    const open = vi.fn()
    const root = render(threadFrom({ structuredContent: { draft: { posts: [{ preview: 'Full story is here at https://example.co', chars: 44 }] } } }), open)
    expect(root.querySelector('article p').textContent).toBe('Full story is here at https://example.co…')
    expect(root.querySelectorAll('article ul button')).toHaveLength(0)
  })

  it('reads a quoted post back from the markdown part', async () => {
    const { threadText } = await import('../../server/mcp/thread-text.js')
    const content = [{ type: 'text', text: threadText({ posts: [{ text: 'a', embeddedTweet: 'https://x.com/jack/status/20' }], saved: false }) }]
    expect(threadFrom({ content }).posts[0].embeddedTweet).toBe('https://x.com/jack/status/20')
  })
})
