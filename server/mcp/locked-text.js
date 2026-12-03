// What the MCP tools say about a locked draft (#397, E273 task H17), in English and Hebrew in one text (an AI app relays the
// one the user speaks). Server-written words only: no title, no post text, no ciphertext. Each sentence says what works and
// what does not, and no more than the design gives (docs/architecture/private-drafts.md "What this does not promise").

/** get_draft, export_draft, list_drafts detail=full: the text cannot be read; adding a post or replacing a post's text works (sealed writes, #394). */
export const LOCKED_READ =
  "This draft is locked. Open it in the browser to read it. You can still add a post or replace a post's text. " +
  'הטיוטה הזאת נעולה. פתחו אותה בדפדפן כדי לקרוא אותה. עדיין אפשר להוסיף פוסט או להחליף את הטקסט של פוסט.'

/** A write that reached a locked draft (update_post, add_post, update_draft title, create_draft locked, add_image_from_url). */
export const LOCKED_SAVED = 'Saved to a locked draft. You cannot read it back. נשמר בטיוטה נעולה. אי אפשר לקרוא אותה בחזרה.'

const hePosts = (n) => (n === 1 ? 'פוסט אחד' : `${n} פוסטים`)

const rowEn = (count) => `Locked draft, ${count} ${count === 1 ? 'post' : 'posts'}`

/** "Locked draft, 7 posts" and the same in Hebrew: the row of a locked draft in a list (no title). */
export const lockedRow = (count) => `${rowEn(count)} / טיוטה נעולה, ${hePosts(count)}`

/** get_draft_outline: the counts and the X length of each post, no preview. */
export function lockedOutlineText(draft) {
  const posts = Array.isArray(draft.posts) ? draft.posts : []
  const lengths = posts.map((post, i) => `${post.index ?? i + 1}: ${post.chars ?? post.x_length ?? 0}`).join(', ')
  const n = draft.post_count ?? posts.length
  return (
    `${rowEn(n)}. X length of each post: ${lengths || 'none'}. You cannot read the text. ` +
    `טיוטה נעולה, ${hePosts(n)}. אורך כל פוסט ב-X: ${lengths || 'אין'}. אי אפשר לקרוא את הטקסט.`
  )
}
