// Copy a post, an image or a link to the clipboard (#662). Everything here runs in the browser: the API and MCP have
// no clipboard (see docs/architecture/capabilities.md).

const imageUrlOf = (img) => (typeof img === 'string' ? img : img?.url)

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// The post as plain text: its text, then the embedded link on its own line.
export function postPlainText(post) {
  return [post?.text || '', post?.embeddedTweet || ''].filter(Boolean).join('\n\n')
}

// The post as HTML for rich editors: the text (line breaks kept, dir=auto so Hebrew stays right to left), the link, then every image in order.
export function postHtml(post) {
  const parts = []
  const text = post?.text || ''
  if (text) parts.push(`<p dir="auto">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`)
  const link = post?.embeddedTweet
  if (link) parts.push(`<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`)
  for (const url of (post?.images || []).map(imageUrlOf).filter(Boolean)) {
    parts.push(`<p><img src="${escapeHtml(url)}" alt=""></p>`)
  }
  return parts.join('')
}

export const copyText = (text) => navigator.clipboard.writeText(text)

// Copies text, the link and the images in one clipboard item. Falls back to plain text where ClipboardItem is missing.
export async function copyPost(post) {
  const plain = postPlainText(post)
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard.write) return copyText(plain)
  const item = new ClipboardItem({
    'text/plain': new Blob([plain], { type: 'text/plain' }),
    'text/html': new Blob([postHtml(post)], { type: 'text/html' })
  })
  return navigator.clipboard.write([item])
}

// Browsers accept only PNG pictures on the clipboard, so any other type is redrawn as PNG.
async function pngBlobOf(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Image fetch failed (${res.status})`)
  const blob = await res.blob()
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  bitmap.close?.()
  return new Promise((resolve, reject) => {
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('Image conversion failed'))), 'image/png')
  })
}

// Copies the picture itself (an image entry is a url or { url }). The blob is passed as a promise so Safari keeps the
// click as the user gesture.
export function copyImage(image) {
  const url = imageUrlOf(image)
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return Promise.reject(new Error('This browser cannot copy images'))
  }
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlobOf(url) })])
}
