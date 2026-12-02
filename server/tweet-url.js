/** The one rule for a tweet link: https, x.com or twitter.com, a handle, /status/ and digits. No query, no fragment. */
export const TWEET_URL_RE = /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/

export const isTweetUrl = (value) => typeof value === 'string' && TWEET_URL_RE.test(value)
