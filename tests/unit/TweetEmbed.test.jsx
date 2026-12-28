import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import TweetEmbed from '../../src/components/TweetEmbed.jsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('embed fallbacks', () => {
  it.each(['javascript:status/1', 'http://x.com/name/status/1', 'https://example.com/a/status/1', 'https://x.com/a/status/1?s=20', { url: 'https://x.com/a/status/1' }])('does not load or link invalid stored data %j', (url) => {
    const createTweet = vi.fn().mockResolvedValue(null)
    vi.stubGlobal('twttr', { widgets: { createTweet } })
    render(<TweetEmbed url={url} />)
    expect(screen.getByText('Invalid tweet URL')).toBeVisible()
    expect(screen.queryByRole('link')).toBeNull()
    expect(createTweet).not.toHaveBeenCalled()
  })

  it.each(['x.com', 'twitter.com'])('links to a valid %s post when the widget fails', async (host) => {
    const url = `https://${host}/writer_2/status/9876543210123456789`
    const createTweet = vi.fn().mockResolvedValue(null)
    vi.stubGlobal('twttr', { widgets: { createTweet } })
    const { rerender } = render(<TweetEmbed url={url} />)
    expect(await screen.findByRole('link')).toHaveAttribute('href', url)
    expect(createTweet.mock.calls[0][0]).toBe('9876543210123456789')
    rerender(<TweetEmbed url="https://wrong.example/any/status/123" />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(createTweet).toHaveBeenCalledTimes(1)
  })
})
