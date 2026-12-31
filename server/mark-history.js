// What the history of cleared marks keeps about the place of a mark, and where that place is now (#1170 Task 1).
import { createHash } from 'node:crypto'
import { query } from './db.js'
import { canonicalId, readValues, sealerFor } from './data-keys.js'
import { seal } from './data-crypto.js'
import { wordsOf } from '../src/utils/markWords.js'

const digest = (quote) => createHash('sha256').update(quote).digest('base64url')
const where = (session, draftId, markId, field) => ({ userId: session.uid, draftId: canonicalId(draftId), postId: markId, field })

/** Keeps a check of what each cleared mark was on, never the words themselves. `kept`: `[{ id, quote }]`, the quotes opened. */
export async function keepPlaces(session, draftId, kept) {
  const sealer = await sealerFor(session)
  const rows = await Promise.all(kept.map(async ({ id, quote }) => ({ id, value: sealer ? await seal(sealer, where(session, draftId, id, 'markCheck'), digest(quote)) : digest(quote) })))
  await query(
    `update mark_history h set quote_check = r.value from jsonb_to_recordset($3::jsonb) as r(id uuid, value text)
      where h.id = r.id and h.draft_id = $1 and h.user_id = $2`,
    [draftId, session.uid, JSON.stringify(rows)]
  )
}

export async function openKept(session, draftId, rows, run = query) {
  const plain = await readValues(session, rows.flatMap((row) => [[row.note, where(session, draftId, row.id, 'markNote')], [row.quote_check ?? '', where(session, draftId, row.id, 'markCheck')]]), run)
  return rows.map((row, i) => ({ ...row, note: plain[2 * i], quote_check: plain[2 * i + 1] || null }))
}

const imagesOf = (post) => (Array.isArray(post.images) ? post.images.map((image) => (typeof image === 'string' ? image : image?.url)) : [])
const isAt = (row) => (value) => typeof value === 'string' && value !== '' && digest(value) === row.quote_check

// Every offset this near the old one is tried, so a mark that starts inside a word is found too; further away only the starts of words are.
const NEAR = 2000

function wordsPlace(text, row) {
  const length = row.end_at - row.start_at
  const first = Math.max(0, row.start_at - NEAR)
  const offsets = Array.from({ length: Math.max(0, Math.min(text.length - length, row.start_at + NEAR) - first + 1) }, (_, i) => first + i)
  const near = [...new Set([...offsets, ...wordsOf(text).map((word) => word.start)])]
    .sort((a, b) => Math.abs(a - row.start_at) - Math.abs(b - row.start_at) || a - b)
  const at = near.find((start) => start + length <= text.length && isAt(row)(text.slice(start, start + length)))
  if (at === undefined) return { place: 'stale' }
  return { place: at === row.start_at ? 'ok' : 'moved', start: at, end: at + length, quote: text.slice(at, at + length) }
}

/** Where a cleared mark would be now: `place` is ok, moved, stale (what it was on changed), gone (no such post) or unknown (not recorded). */
export function placeNow(posts, row) {
  const list = Array.isArray(posts) ? posts : []
  const index = row.post_id === null ? -1 : list.findIndex((post) => post !== null && typeof post === 'object' && post.id === row.post_id)
  if (index === -1) return { place: row.post_id === null ? 'unknown' : 'gone', post_index: null }
  const post = list[index]
  const here = { post_index: index + 1 }
  if (row.target === 'post') return { place: 'ok', ...here }
  if (row.quote_check === null) return { place: 'unknown', ...here }
  if (row.target === 'text') return { ...wordsPlace(typeof post.text === 'string' ? post.text : '', row), ...here }
  if (row.target === 'embed') return isAt(row)(post.embeddedTweet) ? { place: 'ok', embed: post.embeddedTweet, ...here } : { place: 'stale', ...here }
  const image = imagesOf(post).find(isAt(row))
  return image ? { place: 'ok', image, image_index: imagesOf(post).indexOf(image) + 1, ...here } : { place: 'stale', ...here }
}
