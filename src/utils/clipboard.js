// Clipboard writes for the editor's Copy buttons (#662). Each one throws on failure; the caller shows a toast.

export async function copyText(text) {
  if (!navigator.clipboard?.writeText) throw new Error('This browser cannot copy text')
  await navigator.clipboard.writeText(text)
}

const imageUrlOf = (img) => (typeof img === 'string' ? img : img.url)

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The picture as a PNG blob. A PNG is written as it is; any other type is drawn on a canvas and converted.
async function pngBlobOf(url) {
  const res = await fetch(url)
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

// What Copy post puts on the clipboard: plain text (post text, then the link) and HTML (the text, the link, every image).
function postClipboardParts(post, origin = window.location.origin) {
  const text = post?.text || ''
  const link = post?.embeddedTweet || ''
  const images = (post?.images || []).map((img) => new URL(imageUrlOf(img), origin).href)
  const plain = [text, link].filter(Boolean).join('\n\n')
  const html = [
    text && `<p dir="auto">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`,
    link && `<p dir="auto"><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    ...images.map((src) => `<p><img src="${escapeHtml(src)}"></p>`)
  ].filter(Boolean).join('')
  return { plain, html }
}

// Copy text: only the post text, no link and no images.
export const copyPostText = (post) => copyText(post?.text || '')

export async function copyPost(post) {
  const { plain, html } = postClipboardParts(post)
  if (typeof ClipboardItem === 'undefined') return copyText(plain)
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/plain': new Blob([plain], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' })
    })
  ])
}
