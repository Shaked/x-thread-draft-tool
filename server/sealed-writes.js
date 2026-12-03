// Sealed writes (E273 task H16, #394 PR B; plan docs/plans/revisions-and-encryption.md section 3.2 C, way 2). An AI app or an
// API token sends plain text for a locked draft; the server seals it at once to the user's stored public key
// (src/utils/sealedBox.js, the same format the browser makes) and keeps no copy. The plain text lives only in this
// request's memory: no log line, error, metric or answer holds it. Whoever can change the stored public key (anyone with
// database access) gets later sealed writes sealed to their key: these writes are not covered by "cannot read".
import { query } from './db.js'
import { HttpError } from './http.js'
import { isBrowser } from './locked-drafts.js'
import { imageInfo, postInfo, sealBytes, sealJson, titleInfo } from '../src/utils/sealedBox.js'
import { xLength } from '../src/utils/xLength.js'

/** The callers whose plain text is sealed by the server: AI apps, API tokens and CI. The browser seals itself. */
export const sealsForCaller = (session) => !isBrowser(session) && !session?.viewAs

/**
 * True when such a caller may have a locked draft. Only a user with a key record has one (a locked draft is created only
 * with a key; keys are never deleted; `locked` never changes). The token and OAuth lookups load `hasKey` in the statement
 * they already run, so a user with no key pays no extra query; a caller without the flag (CI) counts as maybe.
 */
export const mayHaveLocked = (session) => sealsForCaller(session) && session.hasKey !== false

/** The user's stored public key; 409 when private drafts are not turned on. */
export async function publicKeyOf(uid) {
  const { rows } = await query('select public_key from user_keys where user_id = $1', [uid])
  if (!rows[0]) throw new HttpError(409, 'Turn on private drafts first.')
  return rows[0].public_key
}

// The errors name no value: the text never reaches an error answer or a log line. A bad stored key is a 409, not a 500.
async function seal(publicKey, info, value, sealer = sealJson) {
  try {
    return await sealer(publicKey, info, value)
  } catch (err) {
    if (err?.code === 'TOO_LONG') throw new HttpError(400, 'This text is too long to seal.')
    throw new HttpError(409, 'The public key on our server is not a valid key. Nothing was changed.')
  }
}

/** The bytes of an image file of a locked draft, sealed for its place (`fileId` starts the file name). */
export const sealFile = (publicKey, draftId, fileId, bytes) => seal(publicKey, imageInfo(draftId, fileId), bytes, sealBytes)

/** The stored fields of one post of a locked draft: { sealed, xlen }. `xlen` is counted on the plain text, before sealing. */
export async function sealPost(publicKey, draftId, postId, text, embeddedTweet = null) {
  return { sealed: await seal(publicKey, postInfo(draftId, postId), { text, embeddedTweet }), xlen: xLength(text) }
}

/** The title column of a locked draft: '' for no title, else the JSON of the sealed title. */
export async function sealTitle(publicKey, draftId, title) {
  return title === '' ? '' : JSON.stringify(await seal(publicKey, titleInfo(draftId), title))
}
