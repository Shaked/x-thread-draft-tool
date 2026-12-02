// A private image (#387) is not readable at its stored address; the editor shows it through the app, which checks
// the sign-in. `https://<store>.private.blob.vercel-storage.com/drafts/<uid>/<draft>/<file>` -> `/api/images/<uid>/<draft>/<file>`.
const PRIVATE = /^https:\/\/[a-z0-9]+\.private\.blob\.vercel-storage\.com\/drafts\/([0-9a-f-]{36}\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+)$/

/** The address an <img> loads for a stored image URL. Other URLs come back unchanged. */
export function displayImageUrl(url) {
  const match = typeof url === 'string' ? PRIVATE.exec(url) : null
  return match ? `/api/images/${match[1]}` : url
}
