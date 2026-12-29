// The state line (docs/plans/draft-contract.md section 3, #390): one plain line at the end of every successful draft
// result. Only server-written words, the id, numbers and the editor link: never a title, post text or image url.
import { outline } from '../draft-stats.js'

const IMAGE_LIMIT = 4
const EDIT_HINT = 'Saved. Say in one line what changed; quote only the changed posts, not the whole draft.'
const REWRITE_HINT = 'Saved. Say in one line what changed; if no card shows the thread, quote the changed posts.'
const OUTLINE_HINT = 'Call get_draft for the text, or update_post to change a post.'
const UPLOAD_ONLY_HINT = 'Saved. The image is uploaded, not in a post yet. Say this in one line.'
const UPLOAD_LINK_HINT = 'Give the upload link to the user. When they say it is done, call get_draft_outline.'
const LOCKED_OUTLINE_HINT = "Open the draft in the browser to read it, or call update_post to replace a post's text."
const LOCKED_SAVED_HINT = 'Saved. You cannot read it back: say in one line that it was saved.'
const IMAGE_ELSEWHERE_HINT = (images) => `Saved. Say in one line which images changed; the draft has ${images} in all.`

const GROUP = {
  get_draft: 'read',
  create_draft: 'read',
  create_thread_from_text: 'read',
  duplicate_draft: 'read',
  get_draft_outline: 'outline',
  update_draft: 'rewrite',
  add_post: 'edit',
  update_post: 'edit',
  remove_post: 'edit',
  move_post: 'edit',
  add_image_from_url: 'image',
  remove_image: 'image',
  restore_revision: 'outline'
}

/** The tools whose successful results end with a state line. */
export const STATE_LINE_TOOLS = Object.keys(GROUP)

// #984: the nine write tools draw no thread card unless the flag mcp_write_card is every_write. Their hint then ends with the next step.
export const NO_CARD_WRITES = ['create_draft', 'create_thread_from_text', 'update_draft', 'add_post', 'update_post', 'remove_post', 'move_post', 'remove_image', 'add_image_from_url']
const NEXT_STEP = ' Use this version for the next write, with no get_draft in between unless you lack text, images or marks. After the last write, call get_draft once with view card to show the thread.'
// #984: an edit's hint without a card is shorter, so the result stays under 4000 bytes for a 25-post draft (#390); the changed posts are quoted from the text parts.
const EDIT_HINT_NO_CARD = 'Saved. Say what changed.'

// #1021: get_draft with view card, after the last write: the result has no post text or ids.
const CARD_HINT = 'In an app with cards the user now sees the thread: do not repeat its posts. If they cannot see it, call get_draft without view for the text.'

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The hint of an image tool: the upload link, the upload only, the post's count, or the total. */
function imageHint({ uploadOnly, uploadLink, imagePost, images }) {
  if (uploadLink) return UPLOAD_LINK_HINT
  if (uploadOnly) return UPLOAD_ONLY_HINT
  return imagePost ? `Saved. Post ${imagePost.index} has ${imagePost.image_count} of ${IMAGE_LIMIT} images. Say this in one line.` : IMAGE_ELSEWHERE_HINT(images)
}

/** The fixed sentence of a tool group. `quiet` is a write without a card (#984): its edit hint is the shorter one. */
function hintOf(group, { summary, locked, quiet, cardOnly, ...rest }) {
  if (cardOnly) return CARD_HINT
  if (group === 'read') return `To change a post, call update_post with this id, the post's id from posts, and version ${summary.version}.`
  if (group === 'outline') return locked ? LOCKED_OUTLINE_HINT : OUTLINE_HINT
  if (group === 'rewrite') return locked ? LOCKED_SAVED_HINT : REWRITE_HINT
  if (group === 'edit') return locked ? LOCKED_SAVED_HINT : quiet ? EDIT_HINT_NO_CARD : EDIT_HINT
  return locked ? LOCKED_SAVED_HINT : imageHint(rest)
}

/**
 * The state line of a draft result. `draft` is the outline or the full draft row; `postId` names the post an image
 * tool changed; `writeCard` is true when the flag mcp_write_card is every_write. Returns null for a tool that has no state line.
 */
export function stateLine(draft, tool, origin, { postId, uploadOnly = false, uploadLink = false, writeCard = false, cardOnly = false } = {}) {
  const group = GROUP[tool]
  if (!group || !draft?.id) return null
  // An outline (the write results, get_draft_outline) already has the per-post counts; a full draft row does not.
  const summary = 'over_limit_count' in draft ? draft : outline(draft)
  const posts = Array.isArray(draft.posts) ? draft.posts : []
  const count = summary.post_count ?? posts.length
  const images = plural(summary.image_count ?? 0, 'image')
  const imagePost = group === 'image' && postId !== undefined ? summary.posts.find((post) => post.id === postId) : undefined
  const locked = draft.locked === true
  // Without a card (the default), a write's hint names the next step; a locked draft and an upload link keep their hint.
  const quiet = !writeCard && NO_CARD_WRITES.includes(tool) && !locked && !uploadLink
  const hint = hintOf(group, { summary, locked, quiet, cardOnly, uploadOnly, uploadLink, imagePost, images })
  return `Draft ${draft.id}, version ${summary.version}, ${plural(count, 'post')}, ${summary.over_limit_count} over 280, ${images}. Editor: ${origin}/draft/${draft.id}. ${hint}${quiet ? NEXT_STEP : ''}`
}
