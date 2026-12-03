// Private drafts, step 4 (#398, plan docs/plans/revisions-and-encryption.md sections 3.3 to 3.6). The editor's side of a
// locked draft: open the sealed title and posts in the browser, and seal a save. A save seals only the posts whose text
// changed; every other post is sent with the ciphertext the server holds, so the revision trigger sees it as unchanged.
// Seals go to the public key from the unwrapped blob (`publicJwk` of the unlocked key), never to the copy the server sends.
// Nothing here writes to storage: the plain text lives only in the editor's memory.
import { createContext } from 'react'
import { openJson, postInfo, sealJson, titleInfo } from './sealedBox.js'
import { xLength } from './xLength.js'

export const isLockedDraft = (draft) => draft?.locked === true

const textOf = (value) => (typeof value === 'string' ? value : '')
const embedOf = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null)
const imagesOf = (images) => (Array.isArray(images) ? images : []).map((img) => ({ url: typeof img === 'string' ? img : img?.url }))

/**
 * Opens a locked draft as the server sends it to the browser. Returns `{ draft, seals }`: the draft in the editor's plain
 * form, and `seals`, the stored ciphertext with what it opens to (what `sealChanges` compares against). Any value that does
 * not open throws (SealedBoxError OPEN_FAILED): the editor then shows an error, never ciphertext and never half a draft.
 */
export async function openLockedDraft(draft, privateKey) {
  const posts = Array.isArray(draft.posts) ? draft.posts : []
  const title = draft.title ? textOf(await openJson(privateKey, titleInfo(draft.id), draft.title)) : ''
  const opened = await Promise.all(posts.map(async (post) => {
    const value = await openJson(privateKey, postInfo(draft.id, post.id), post.sealed)
    return { id: post.id, text: textOf(value?.text), embeddedTweet: embedOf(value?.embeddedTweet), images: imagesOf(post.images) }
  }))
  const seals = {
    title,
    posts: new Map(opened.map((post, i) => [post.id, { text: post.text, embeddedTweet: post.embeddedTweet, sealed: posts[i].sealed, xlen: posts[i].xlen }]))
  }
  return { draft: { ...draft, title, posts: opened }, seals }
}

/**
 * The PATCH body for a save of the plain `draft`, and the seals once the server holds it. A post whose text and embed equal
 * its entry in `seals` keeps that ciphertext and X length; any other post is sealed again. The title is sent only when it
 * changed (`null` clears it). Images go as `{ url }` only.
 */
export async function sealChanges({ draftId, publicJwk, draft, seals }) {
  const title = textOf(draft.title)
  const body = {}
  if (title !== seals.title) body.title = title === '' ? null : await sealJson(publicJwk, titleInfo(draftId), title)
  const next = new Map()
  body.posts = await Promise.all(draft.posts.map(async (post) => {
    const text = textOf(post.text)
    const embeddedTweet = embedOf(post.embeddedTweet)
    const kept = seals.posts.get(post.id)
    const same = kept && kept.text === text && kept.embeddedTweet === embeddedTweet
    const sealed = same ? kept.sealed : await sealJson(publicJwk, postInfo(draftId, post.id), { text, embeddedTweet })
    const xlen = same && Number.isInteger(kept.xlen) ? kept.xlen : xLength(text)
    next.set(post.id, { text, embeddedTweet, sealed, xlen })
    return { id: post.id, sealed, xlen, images: imagesOf(post.images) }
  }))
  return { body, seals: { title, posts: next } }
}

/** True inside the editor of a locked draft. Its images are sealed files, which this step does not open or add (part 2 of #398). */
export const LockedDraftContext = createContext(false)
export const LOCKED_IMAGES_REASON = 'Images in locked drafts are not available yet'
