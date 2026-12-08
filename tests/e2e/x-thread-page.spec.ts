import { expect, test } from '@playwright/test'
import { renderHtml } from '../../server/share/render.js'

type Payload = {
  title: string
  posts: { id?: string; text?: string; images?: (string | { url?: string })[]; embeddedTweet?: string | null }[]
  author_name: string | null
  author_handle: string | null
  author_avatar: string | null
  created_at: string | null
}

function payload(overrides: Partial<Payload> = {}): Payload {
  return {
    title: 'My X Thread',
    posts: [
      { text: 'First post in the thread' },
      { text: 'Second post in the thread' }
    ],
    author_name: 'Jane Doe',
    author_handle: 'janedoe',
    author_avatar: 'https://placehold.co/80x80/png',
    created_at: '2026-04-26T06:34:00Z',
    ...overrides
  }
}

async function loadThread(page: import('@playwright/test').Page, p: Payload) {
  const html = renderHtml(p)
  await page.setContent(html, { waitUntil: 'load' })
}

test.describe('X-thread rendered page', () => {
  test('renders the sticky header and post title', async ({ page }) => {
    await loadThread(page, payload())
    await expect(page.locator('.x-header-title')).toHaveText('Post')
    await expect(page).toHaveTitle('My X Thread')
  })

  test('renders one article per post with author header', async ({ page }) => {
    await loadThread(page, payload())
    const posts = page.locator('article.x-post')
    await expect(posts).toHaveCount(2)

    const firstHead = posts.first().locator('.x-post-head')
    await expect(firstHead).toContainText('Jane Doe')
    await expect(firstHead).toContainText('@janedoe')
    await expect(firstHead).toContainText('26/04/2026')
  })

  test('shows the verified badge on every post', async ({ page }) => {
    await loadThread(page, payload())
    await expect(page.locator('svg.x-verified')).toHaveCount(2)
  })

  test('draws a thread connector line between posts but not after the last', async ({ page }) => {
    await loadThread(page, payload())
    await expect(page.locator('.x-thread-line')).toHaveCount(1)
    await expect(page.locator('article.x-post.x-post-last')).toHaveCount(1)
  })

  test('shows action bar buttons on every post', async ({ page }) => {
    await loadThread(page, payload())
    const actions = page.locator('.x-actions').first()
    await expect(actions).toContainText('Reply')
    await expect(actions).toContainText('Repost')
    await expect(actions).toContainText('Like')
    await expect(actions).toContainText('Views')
  })

  test('renders RTL posts with dir="rtl"', async ({ page }) => {
    await loadThread(
      page,
      payload({
        posts: [{ text: 'שלום עולם' }, { text: 'hello' }]
      })
    )
    const articles = page.locator('article.x-post')
    await expect(articles.nth(0)).toHaveAttribute('dir', 'rtl')
    await expect(articles.nth(1)).toHaveAttribute('dir', 'ltr')
  })

  test('renders an avatar fallback initial when no avatar URL is present', async ({ page }) => {
    await loadThread(
      page,
      payload({ author_avatar: null, posts: [{ text: 'just text' }] })
    )
    const fallback = page.locator('.x-avatar-fallback').first()
    await expect(fallback).toBeVisible()
    await expect(fallback).toHaveText('J')
  })

  test('renders an image grid with the right layout class for each count', async ({ page }) => {
    const cases: Array<[number, string]> = [
      [1, 'x-media-one'],
      [2, 'x-media-two'],
      [3, 'x-media-three'],
      [4, 'x-media-four']
    ]

    for (const [count, klass] of cases) {
      const images = Array.from({ length: count }, (_, i) => `https://placehold.co/600x400?text=${i + 1}`)
      await loadThread(page, payload({ posts: [{ text: 'has images', images }] }))
      await expect(page.locator(`.x-media.${klass}`)).toHaveCount(1)
      await expect(page.locator('.x-media .x-media-item img')).toHaveCount(count)
    }
  })

  test('renders embed blockquote and includes Twitter widgets script', async ({ page }) => {
    await loadThread(
      page,
      payload({
        posts: [
          { text: 'see this', embeddedTweet: 'https://twitter.com/jack/status/20' }
        ]
      })
    )
    await expect(page.locator('blockquote.twitter-tweet')).toHaveCount(1)
    const widgetSrc = await page
      .locator('script[src*="platform.twitter.com/widgets.js"]')
      .count()
    expect(widgetSrc).toBe(1)
  })

  test('falls back to a plain link when an embed URL has no status id', async ({ page }) => {
    await loadThread(
      page,
      payload({
        posts: [{ text: 'see this', embeddedTweet: 'https://example.com/no-status' }]
      })
    )
    await expect(page.locator('.x-embed-fallback')).toHaveCount(1)
    await expect(page.locator('blockquote.twitter-tweet')).toHaveCount(0)
  })

  test('linkifies URLs inside post text', async ({ page }) => {
    await loadThread(
      page,
      payload({
        posts: [{ text: 'visit https://example.com today' }]
      })
    )
    const link = page.locator('.x-text a.x-link')
    await expect(link).toHaveAttribute('href', 'https://example.com')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('escapes injected HTML in post text', async ({ page }) => {
    await loadThread(
      page,
      payload({ posts: [{ text: 'before <img src=x onerror="window.__pwned=1"> after' }] })
    )
    await expect(page.locator('.x-text img')).toHaveCount(0)
    const pwned = await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)
    expect(pwned).toBeUndefined()
  })

  test('escapes injected HTML in author name and title', async ({ page }) => {
    await loadThread(
      page,
      payload({
        title: '<script>window.__pwned=1</script>',
        author_name: '"><img src=x onerror="window.__pwned=2">'
      })
    )
    const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
    expect(pwned).toBeUndefined()
  })
})

// #919: the share page asks for the HTML again before the 10-minute image links die. Fake clock and fake images: the image
// answers only while its `exp` (in fake seconds) is not past.
test.describe('share page image links', () => {
  test('still shows the picture 11 minutes after the page opened', async ({ page }) => {
    let shareCalls = 0
    let fakeNow = 0
    await page.clock.install()
    await page.route('**/api/share/tok919?format=html', async (route) => {
      shareCalls += 1
      const html = renderHtml(payload({ posts: [{ text: 'with picture', images: [`https://img.test/a.png?exp=${shareCalls * 600}`] }] }))
      await route.fulfill({ status: 200, contentType: 'text/html', body: html })
    })
    await page.route('https://img.test/**', async (route) => {
      const exp = Number(new URL(route.request().url()).searchParams.get('exp'))
      if (exp < fakeNow) return route.fulfill({ status: 403, body: 'expired' })
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64')
      return route.fulfill({ status: 200, contentType: 'image/png', body: png })
    })
    await page.goto('/x-thread-preview/tok919')
    const img = page.frameLocator('iframe[title="Thread preview"]').locator('.x-media img')
    await expect(img).toHaveCount(1)
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)

    await page.clock.fastForward(11 * 60 * 1000)
    fakeNow = 660
    await expect.poll(() => shareCalls).toBeGreaterThanOrEqual(2)
    await expect(img).toHaveAttribute('src', /exp=1200/)
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  })
})
