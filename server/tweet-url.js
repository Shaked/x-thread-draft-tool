/** The one rule for a tweet link: https, x.com or twitter.com, a handle, /status/ and digits. No query, no fragment. */
const TWEET_URL_RE = /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/

export const isTweetUrl = (value) => typeof value === 'string' && TWEET_URL_RE.test(value)

/** What the editor shows as a quoted post: an https address of X with status/<digits>, also a share link with a query. */
const QUOTED_POST_RE = /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/\S*status\/\d+\S*$/

export const isQuotedPost = (value) => typeof value === 'string' && value.length <= 2048 && QUOTED_POST_RE.test(value)
