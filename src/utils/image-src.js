// A private image (#387) is not readable at its stored address; the editor shows it through the app, which checks
// the sign-in. `https://<store>.private.blob.vercel-storage.com/drafts/<uid>/<draft>/<file>` -> `/api/images/<uid>/<draft>/<file>`.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const FILE = /^[A-Za-z0-9._-]+$/

/** The address an <img> loads for a stored image URL. Other URLs come back unchanged. The new address is rebuilt from checked parts only. */
export function displayImageUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('https://')) return url
  const [host, root, uid, draft, file, ...rest] = url.slice('https://'.length).split('/')
  if (!/^[a-z0-9]+\.private\.blob\.vercel-storage\.com$/.test(host) || root !== 'drafts' || rest.length > 0) return url
  if (!UUID.test(uid) || !UUID.test(draft) || !FILE.test(file)) return url
  return `/api/images/${encodeURIComponent(uid)}/${encodeURIComponent(draft)}/${encodeURIComponent(file)}`
}

/**
 * The `src` of an <img> for an image of a draft: displayImageUrl, only for an https, app, data image or blob address, or the local
 * image store of `npm run dev:api` (no picture otherwise), with quotes and angle brackets percent-encoded as a browser would. A draft
 * that comes back in a save conflict is read from the error.
 */
export function imageSrcOf(url) {
  const shown = displayImageUrl(url)
  if (typeof shown !== 'string' || !/^(?:https:\/\/|\/api\/images\/|data:image\/|blob:|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/dev-blob\/)/.test(shown)) return undefined
  return shown.replace(/["'<>]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

const readAsDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/**
 * The posts with every private image (#387) replaced by its bytes as a data address, fetched through the app with the
 * sign-in. Pasted HTML and exported Markdown then show the picture without access to the store. A picture that cannot be
 * fetched keeps its stored address. Other images are left as they are. Returns a copy; the posts are not changed.
 */
export async function inlinePrivateImages(posts) {
  const inline = async (img) => {
    const url = typeof img === 'string' ? img : img?.url
    const shown = displayImageUrl(url)
    if (shown === url) return img
    try {
      const res = await fetch(shown)
      if (!res.ok) return img
      const data = await readAsDataUrl(await res.blob())
      return typeof img === 'string' ? data : { ...img, url: data }
    } catch {
      return img
    }
  }
  return Promise.all(
    (posts || []).map(async (post) => (Array.isArray(post?.images) && post.images.length > 0 ? { ...post, images: await Promise.all(post.images.map(inline)) } : post))
  )
}
