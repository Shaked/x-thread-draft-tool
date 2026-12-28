import { useEffect, useRef, useState } from 'react'
import { isTweetUrl } from '../../server/tweet-url.js'
import { resolvedTheme, THEME_CHANGE_EVENT } from '../utils/theme'
import './TweetEmbed.css'

export default function TweetEmbed({ url }) {
  if (!url) return null
  if (!isTweetUrl(url)) return <div className="tweet-embed-error"><p>Invalid tweet URL</p></div>
  return <ValidEmbed key={url} url={url} />
}

function ValidEmbed({ url }) {
  const containerRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [themeKey, setThemeKey] = useState(0)

  useEffect(() => {
    const onThemeChange = () => setThemeKey((key) => key + 1)
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange)
  }, [])

  const tweetId = url.slice(url.lastIndexOf('/') + 1)

  useEffect(() => {
    const container = containerRef.current
    let isMounted = true

    if (!window.twttr) {
      const script = document.createElement('script')
      script.src = 'https://platform.twitter.com/widgets.js'
      script.async = true
      script.onload = () => {
        if (isMounted) {
          renderTweet(tweetId)
        }
      }
      script.onerror = () => {
        if (isMounted) {
          setError('Failed to load Twitter widget')
          setLoading(false)
        }
      }
      document.body.appendChild(script)
    } else {
      renderTweet(tweetId)
    }

    function renderTweet(id) {
      if (container && isMounted) {
        container.innerHTML = ''

        window.twttr.widgets.createTweet(
          id,
          container,
          {
            theme: resolvedTheme(),
            conversation: 'none',
            cards: 'visible',
            align: 'center'
          }
        ).then((el) => {
          if (isMounted) {
            if (el) {
              setLoading(false)
              setError(null)
            } else {
              setError('Tweet not found or unable to load')
              setLoading(false)
            }
          }
        }).catch((err) => {
          if (isMounted) {
            console.error('Error embedding tweet:', err)
            setError('Failed to embed tweet')
            setLoading(false)
          }
        })
      }
    }

    return () => {
      isMounted = false
      if (container) container.innerHTML = ''
    }
  }, [tweetId, themeKey])

  if (error) {
    return (
      <div className="tweet-embed-error">
        <p>{error}</p>
        <a className="tweet-embed-link" href={url} target="_blank" rel="noopener noreferrer">
          View tweet on X/Twitter
        </a>
      </div>
    )
  }

  return (
    <div className="tweet-embed">
      {loading && (
        <div className="embed-status">
          Loading tweet...
        </div>
      )}
      <div ref={containerRef} />
    </div>
  )
}
