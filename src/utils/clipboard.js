// Clipboard writes for the editor's Copy buttons (#662, #679) and the Export menu (#682). Each one throws on failure; the caller shows a toast.

import { displayImageUrl, inlinePrivateImages } from './image-src'

export async function copyText(text) {
  if (!navigator.clipboard?.writeText) throw new Error('This browser cannot copy text')
  await navigator.clipboard.writeText(text)
}

const imageUrlOf = (img) => (typeof img === 'string' ? img : img.url)

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The picture as a PNG blob. A PNG is written as it is; any other type is drawn on a canvas and converted.
async function pngBlobOf(url) {
  const res = await fetch(displayImageUrl(url))
  if (!res.ok) throw new Error('Could not load the image')
  const blob = await res.blob()
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('Could not convert the image')
  return png
}

export async function copyImage(url) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('This browser cannot copy pictures')
  // write() is called at once with the picture's promise: Safari refuses a write that starts after an await (WebKit bug 222262).
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlobOf(url) })])
}

// An absolute address, or null. Links are http(s) only. Pictures are http(s) or a data:image address (an <img> cannot run script).
// Anything else (javascript:, data:text/html, a broken address) is never written to the clipboard.
const webAddressOf = (value, origin, { picture = false } = {}) => {
  if (!value) return null
  try {
    const url = new URL(value, origin)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
    if (picture && url.protocol === 'data:' && /^data:image\//i.test(url.href)) return url.href
    return null
  } catch {
    return null
  }
}

// The post's pictures as absolute http(s) addresses (the same ones the HTML uses).
const imageHrefsOf = (post, origin) => (post?.images || []).map((img) => webAddressOf(imageUrlOf(img), origin, { picture: true })).filter(Boolean)

// What Copy post puts on the clipboard: plain text (post text, then the link) and HTML (the text, the link, every image).
function postClipboardParts(post, origin = window.location.origin) {
  const text = post?.text || ''
  const link = webAddressOf(post?.embeddedTweet, origin) || ''
  const images = imageHrefsOf(post, origin)
  const plain = [text, link].filter(Boolean).join('\n\n')
  const html = [
    text && `<p dir="auto">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`,
    link && `<p dir="auto"><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    ...images.map((src) => `<p><img src="${escapeHtml(src)}"></p>`)
  ].filter(Boolean).join('')
  return { plain, html }
}

// What Copy all posts puts on the clipboard. Empty posts (no text, link or image) are skipped and the rest are numbered i/N.
// Plain: each post as i/N, its text and link, then its image addresses one per line; posts are separated by a blank line, ---, and a blank line.
// HTML: each post as <p><b>i/N</b></p> and the same blocks as Copy post; posts are separated by <hr>.
export function draftClipboardParts(posts, origin = window.location.origin) {
  const kept = (posts || []).filter((post) => post?.text || webAddressOf(post?.embeddedTweet, origin) || imageHrefsOf(post, origin).length)
  const blocks = kept.map((post, index) => {
    const label = `${index + 1}/${kept.length}`
    const { plain, html } = postClipboardParts(post, origin)
    return {
      plain: [label, plain, ...imageHrefsOf(post, origin)].filter(Boolean).join('\n'),
      html: `<p><b>${label}</b></p>${html}`
    }
  })
  return {
    count: kept.length,
    plain: blocks.map((b) => b.plain).join('\n\n---\n\n'),
    html: blocks.map((b) => b.html).join('<hr>')
  }
}

// The lines of Copy all links (each post's link) and Copy all image addresses (each picture's absolute address), one per line.
export const draftLinks = (posts, origin = window.location.origin) => (posts || []).map((post) => webAddressOf(post?.embeddedTweet, origin)).filter(Boolean)
export const draftImageAddresses = (posts, origin = window.location.origin) => (posts || []).flatMap((post) => imageHrefsOf(post, origin))

// Copy text: only the post text, no link and no images.
export const copyPostText = (post) => copyText(post?.text || '')

export async function copyPost(post) {
  // Private images are embedded as bytes (#387). The write starts at once, with promises, so Safari accepts it.
  const parts = inlinePrivateImages([post]).then(([inlined]) => postClipboardParts(inlined))
  if (typeof ClipboardItem === 'undefined') return copyText((await parts).plain)
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/plain': parts.then(({ plain }) => new Blob([plain], { type: 'text/plain' })),
      'text/html': parts.then(({ html }) => new Blob([html], { type: 'text/html' }))
    })
  ])
}

// Copy all posts: one clipboard item with the plain text and the HTML. Returns how many posts were copied.
// Like copyPost, the write is called at once, with no await before it (Safari). X's composer takes plain text only.
export async function copyDraft(posts) {
  const { count } = draftClipboardParts(posts)
  const parts = inlinePrivateImages(posts).then((inlined) => draftClipboardParts(inlined))
  if (typeof ClipboardItem === 'undefined') {
    await copyText((await parts).plain)
    return count
  }
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/plain': parts.then(({ plain }) => new Blob([plain], { type: 'text/plain' })),
      'text/html': parts.then(({ html }) => new Blob([html], { type: 'text/html' }))
    })
  ])
  return count
}
